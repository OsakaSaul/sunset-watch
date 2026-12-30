// Checks of the generated pages and the stylesheet: structure, accessibility names, copy rules, contrast, and that the
// committed files are what the build would write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { browserRegistry } from '../scripts/build-site.mjs';
import { buildPages, STORED, STATUS_DEFINITIONS } from '../scripts/site-pages.mjs';
import { CSP } from '../src/lib/http.js';
import { DISCLAIMER } from '../src/emails/common.js';
import { parseHtml, visibleText } from './helpers/fake-dom.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const reg = browserRegistry(REGISTRY);
const pages = buildPages(reg);
const files = Object.keys(pages);

test('the committed pages and registry.json are what the build writes', async () => {
  // Row 5992: the build adds the AI model retirements (data/retirements.json): calendar pages, no service pages.
  const { browserCopy } = await import('../scripts/build-site.mjs');
  const built = browserCopy(REGISTRY, JSON.parse(read('data', 'retirements.json')));
  // Row 6136: service pages carry the replacement table's options, as the build writes them.
  const { replacementTable } = await import('../src/lib/replacements.js');
  const table = replacementTable(REGISTRY, JSON.parse(read('data', 'replacements.json')), JSON.parse(read('data', 'foxapis-links.json')));
  const fullPages = buildPages(built, table.apis);
  for (const f of Object.keys(fullPages)) assert.equal(read('public', f), fullPages[f], `${f} is out of date: run npm run build`);
  assert.equal(read('public', 'registry.json'), JSON.stringify(built, null, 1) + '\n');
  assert.equal(files.filter((f) => f.startsWith('service/')).length, REGISTRY.apis.length, 'one page per service');
});

const all = (doc, pred, out = []) => {
  const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType !== 1) continue; if (pred(c)) out.push(c); walk(c); } };
  walk(doc.documentElement);
  return out;
};
const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

for (const f of files) {
  test(`${f}: language, title, viewport, skip link first, one main, one h1, disclaimer, no inline script or style`, () => {
    const html = pages[f];
    const doc = parseHtml(html);
    assert.match(html, /<html lang="en">/);
    assert.ok(doc.title.trim().length > 3, 'title');
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.equal([...html.matchAll(/<main\b/g)].length, 1, 'one main');
    assert.equal([...html.matchAll(/<h1\b/g)].length, 1, 'one h1');
    const skip = /<a class="skip" href="#([^"]+)"/.exec(html);
    assert.ok(skip && html.includes(`id="${skip[1]}"`), 'skip link and its target');
    const body = html.slice(html.indexOf('<body>'));
    assert.ok(body.slice(body.search(/<(a|button|input|select|textarea)\b/)).startsWith('<a class="skip"'), 'skip link is the first focusable thing');
    assert.ok(html.includes(`<p class="disclaimer">${DISCLAIMER}</p>`), 'disclaimer in the footer');
    // JSON-LD (row 5895) is a data block browsers never run, so it is the one allowed inline <script>
    const code = html.replace(/<script type="application\/ld\+json">[^<]*<\/script>/g, '');
    for (const m of code.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="\/[a-z.-]+"/, 'every script is an external same-origin file');
    assert.ok(!/<script\b[^>]*>[^<]+<\/script>/.test(code), 'no inline script');
    assert.ok(!/\sstyle=/.test(html), 'no style attribute');
    assert.ok(!/\son[a-z]+=/i.test(html.replace(/\ssrc=/g, '')), 'no inline event handler');
    assert.ok(!/tabindex="[1-9]/.test(html), 'no positive tabindex');
    assert.ok(!/type="password"/.test(html), 'no password field');
    assert.ok(!/<(img|iframe|link rel="preload")[^>]+(src|href)="https?:/.test(html), 'nothing loaded from another site');
    assert.ok(!/<form[^>]+action="https?:/.test(html));
  });
  test(`${f}: every link and control has a title and an aria-label that contains its visible text`, () => {
    const doc = parseHtml(pages[f]);
    const controls = all(doc, (n) => ['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(n.tagName) && n.getAttribute('type') !== 'hidden');
    assert.ok(controls.length > 0);
    for (const c of controls) {
      const what = `${c.tagName} ${c.getAttribute('id') || c.getAttribute('href') || ''}`;
      const title = c.getAttribute('title');
      const aria = c.getAttribute('aria-label');
      assert.ok(title && title.trim(), `${what}: no title`);
      assert.ok(aria && aria.trim(), `${what}: no aria-label`);
      let visible = '';
      if (c.tagName === 'A' || c.tagName === 'BUTTON') visible = norm(c.textContent);
      else if (c.getAttribute('id')) {
        const label = all(doc, (n) => n.tagName === 'LABEL' && n.getAttribute('for') === c.getAttribute('id'))[0];
        if (label) visible = norm(label.textContent);
      }
      if (visible) assert.ok(norm(aria).includes(visible), `${what}: aria-label "${aria}" does not contain "${visible}"`);
    }
  });
  test(`${f}: every form field has a label and form errors are announced`, () => {
    const doc = parseHtml(pages[f]);
    for (const c of all(doc, (n) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(n.tagName))) {
      assert.ok(all(doc, (n) => n.tagName === 'LABEL' && n.getAttribute('for') === c.getAttribute('id')).length === 1, `${c.getAttribute('id')}: needs exactly one label`);
    }
    for (const e of all(doc, (n) => n.getAttribute('class') && n.getAttribute('class').split(' ').includes('error'))) assert.equal(e.getAttribute('role'), 'alert');
  });
}

test('copy: no performance figures, vendor names, numbers of users, prices or underscores outside code, on any page', () => {
  const bad = [/\b\d+(\.\d+)?\s?(ms|milliseconds|seconds|req\/s|rps|x faster)\b/i, /\b(fast|faster|fastest|blazing|lightning|instant)\b/i, /\b(openai|anthropic|claude|gpt|gemini|copilot|chatgpt|llm)\b/i, /\b(similarweb|semrush|ahrefs|apollo|zoominfo)\b/i, /\$\s?\d|\bper month\b|\bpricing\b/i, /\b\d[\d,]*\s+(users|people|developers|customers|subscribers)\b/i];
  // service pages and graveyard entry pages repeat the vendor's own notice summary word for word
  for (const f of files.filter((x) => !x.startsWith('service/') && !/^graveyard\/[^/]+\/index\.html$/.test(x))) {
    const doc = parseHtml(pages[f]);
    const text = visibleText(doc).replace(/SunsetWatch\/1\.0[^\n]*/g, '');
    for (const re of bad) assert.ok(!re.test(text), `${f}: ${re}`);
    const outside = pages[f].replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ');
    assert.ok(!outside.includes('_'), `${f}: underscore in text`);
    // the home page and the list page name every watched service, LinkedIn's old APIs among them
    // field names inside <code> (an old API's linkedin_url field, row 5895) are identifiers, not a named source
    if (!['index.html', 'manage.html'].includes(f)) assert.ok(!/linkedin/i.test(outside), `${f}: names a data source`);
  }
});

test('copy: statuses are described as defined, and a moved service is never called shut down', () => {
  assert.deepEqual(STATUS_DEFINITIONS.map((d) => d[0]), ['Ended', 'Scheduled', 'Moved']);
  for (const a of reg.apis.filter((x) => x.status === 'moved')) {
    const html = pages[`service/${a.id}/index.html`];
    // the page body only: the menu and footer talk about shutdown dates in general
    const text = visibleText(parseHtml(`<html><body>${html.slice(html.indexOf('<main'), html.indexOf('</main>'))}</body></html>`));
    assert.ok(!/shut down|shutdown|has ended|ended on/i.test(text.split('What the source says')[0]), `${a.id}: a moved service must not be called shut down`);
  }
  for (const a of reg.apis.filter((x) => x.status === 'scheduled')) assert.match(pages[`service/${a.id}/index.html`], /Still live/);
});

test('home page: one line, the counts from the data, the search-or-paste field, then one table row per service', () => {
  const html = pages['index.html'];
  const c = reg.counts;
  assert.match(html, /<h1>Know before an API you use shuts down\.<\/h1>/);
  assert.ok(html.includes(`${c.total} APIs from official notices: ${c.ended} ended, ${c.scheduled} scheduled, ${c.moved} moved.`));
  assert.ok(html.indexOf('id="q"') < html.indexOf('<table class="svc"'), 'the field comes before the table');
  assert.match(html, /<textarea id="q" rows="1"/);
  for (const a of reg.apis) {
    assert.equal([...html.matchAll(new RegExp(`data-service="${a.id}"`, 'g'))].length, 1, a.id);
    assert.equal([...html.matchAll(new RegExp(`data-more="${a.id}"`, 'g'))].length, 1, `${a.id}: one More button`);
    const row = html.slice(html.indexOf(`<tr data-id="${a.id}"`), html.indexOf('</tr>', html.indexOf(`<tr data-id="${a.id}"`)));
    assert.equal(row.match(/<td/g).length, 4, `${a.id}: checkbox, name, status, More`);
    assert.ok(row.includes(`<span class="dot ${a.status}" aria-hidden="true"></span>`), `${a.id}: status dot`);
    if (a.date) assert.ok(row.includes(`<time class="d" datetime="${a.date}">${a.date}</time>`), `${a.id}: date`);
    assert.ok(!row.includes('<a '), `${a.id}: no per-row links (Details and Source are in More)`);
  }
  const withPkg = reg.apis.filter((a) => a.packages).map((a) => a.name);
  assert.equal(withPkg.length, 22); // row 6022: 11 more SDK packages from vendor notices
  assert.ok(html.includes(`recorded for 22 services only: ${withPkg.join(', ')}.`.replace(/&/g, '&amp;')));
  assert.match(html, /<p id="q-result" class="q-result" aria-live="polite" tabindex="-1">/);
  for (const gone of ['Where should the alerts go?', 'Already watching?', 'How it works', 'What is watched']) assert.ok(!html.includes(gone), `removed: ${gone}`);
});
test('every page: Sign in and a filled Sign up in the header, both dialogs, the signed-in block, and no password field', () => {
  for (const [f, html] of Object.entries(pages)) {
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.match(header, /<a href="\/signin" id="open-signin" class="btn-quiet"[^>]*>Sign in<\/a> <a href="\/signin" id="open-signup" class="btn"[^>]*>Sign up<\/a>/, f);
    assert.match(header, /<span id="acct-in" hidden>/, f);
    assert.match(header, /id="sign-out"[^>]*>Sign out<\/button>/, f);
    assert.ok(html.includes('<dialog id="dlg-signup"') && html.includes('<dialog id="dlg-signin"'), `${f}: both dialogs`);
    assert.ok(!/type="password"/.test(html), f);
    assert.equal([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]).filter((id, i, all) => all.indexOf(id) !== i).length, 0, `${f}: no id is used twice`);
  }
});
test('service pages: status, date, summary, dated source, re-check line and replacement block', () => {
  for (const a of reg.apis) {
    const html = pages[`service/${a.id}/index.html`];
    assert.ok(html.includes(a.summary.replace(/&/g, '&amp;').replace(/"/g, '&quot;')) || html.includes(a.summary.replace(/&/g, '&amp;')), `${a.id}: summary`);
    assert.ok(html.includes(`read on <time class="d" datetime="${a.source.read_on}">${a.source.read_on}</time>`), `${a.id}: read date`);
    assert.match(html, /id="recheck"/);
    if (a.date) assert.ok(html.includes(a.date));
    const r = a.replacement;
    if (r.state === 'none') assert.ok(html.includes('No FoxAPIs equivalent is known.') && !html.includes('foxapis.com/signup'), `${a.id}: none`);
    if (r.state === 'mapped' && r.hasPage) assert.ok(html.includes('https://foxapis.com/signup?from=scriptsold'));
    if (r.state === 'mapped' && !r.hasPage) assert.ok(html.includes(r.url.replace(/&/g, '&amp;')), `${a.id}: recorded replacement`);
    if (r.state === 'unverified') { assert.ok(html.includes('not confirmed') && !/matching endpoint/.test(html), `${a.id}: unverified`); }
  }
});

// ---- the privacy page states exactly what the database stores ----
test('privacy: every table of the schema is described, and nothing else is claimed', () => {
  const dir = join(root, 'migrations');
  const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const tables = [...sql.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(STORED.map((s) => s[0]).sort(), tables, 'the privacy page and the migrations must list the same tables');
  const html = pages['privacy.html'];
  for (const [name, text] of STORED) assert.ok(html.includes(`<code>${name}</code>`) && html.includes(text.replace(/"/g, '&quot;')), name);
  for (const must of ['IP addresses', 'The code or files you paste', 'Passwords', 'No page asks another site for anything'.replace('No page', 'no page'), 'after 24 hours', 'after 7 days', '30 days']) assert.ok(html.includes(must) || html.includes(must.toLowerCase()), must);
  // columns that hold something about a person are each covered by a sentence
  for (const phrase of ['email address', 'services you chose to watch', 'when you confirmed', 'one-way hash', 'record shown as']) assert.ok(html.includes(phrase), phrase);
  // no column for an address of a network or a browser exists
  assert.ok(!/\b(ip|user_agent|ua)\b/i.test(sql), 'the schema has no column for an IP address or a user agent');
  assert.ok(html.includes('10-31 Handa Kita-cho, 16-410, Sakai City, Osaka 599-8262, JAPAN'));
});

test('_headers: the policy is the Worker policy, links that carry tokens are never cached', () => {
  const h = read('public', '_headers');
  assert.ok(h.includes(`Content-Security-Policy: ${CSP}`));
  assert.match(h, /Referrer-Policy: no-referrer/);
  for (const p of ['/confirm', '/signin', '/manage']) assert.match(h, new RegExp(`\\n${p}\\n  Cache-Control: no-store`));
});

test('public scripts: no inline handlers; fetch is called in one file; only paste.js reads the paste box', () => {
  const dir = join(root, 'public');
  const js = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== 'engine' && n !== 'service') walk(p); } else if (n.endsWith('.js')) js.push(p); } };
  walk(dir);
  assert.ok(js.length >= 8);
  for (const p of js) {
    const text = readFileSync(p, 'utf8');
    const name = relative(dir, p).replace(/\\/g, '/');
    // Row 7292: helpers.js is the text of the files a visitor copies into a project, patch.js the patterns that find calls. Neither asks anything.
    if (/^(google-custom-search|openai-tts-whisper|firebase-dynamic-links|gemini-flash-vertex)\/(helpers|patch)\.js$/.test(name)) { assert.ok(!/^import .*api\.js/m.test(text)); continue; }
    if (name !== 'lib/api.js') assert.ok(!/\bfetch\s*\(/.test(text.replace(/win\.fetch/g, '')), `${name}: calls fetch directly`);
    if (name !== 'paste.js') assert.ok(!/getElementById\(\s*['"]q['"]\s*\)|FIELD_ID|\$\('q'\)/.test(text), `${name}: touches the search-or-paste field`);
    // Row 6131: scan/ph.js reads and sets one opt-out key (mf_clarity_optout), nothing else.
    if (name === 'scan/ph.js') assert.deepEqual([...new Set(text.match(/localStorage\.\w+\('[^']*'/g))].sort(), ["localStorage.getItem('mf_clarity_optout'", "localStorage.removeItem('mf_clarity_optout'", "localStorage.setItem('mf_clarity_optout'"]);
    // Row 6847: scan/lib/kept-watch.js keeps one wish (ss_watch) through sign-in, for 24 hours; the privacy page says so.
    if (name === 'scan/lib/kept-watch.js') { assert.deepEqual([...new Set(text.match(/localStorage\.\w+\([^,)]*/g))].sort(), ['localStorage.getItem(KEY', 'localStorage.removeItem(KEY', 'localStorage.setItem(KEY']); assert.match(text, /export const KEY = 'ss_watch';/); assert.match(readFileSync(join(dir, 'privacy.html'), 'utf8'), /your own browser keeps the address you scanned/); }
    assert.ok(!/\b(XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|document\.cookie|eval\(|new Function|innerHTML|insertAdjacentHTML)\b/.test(name === 'scan/ph.js' || name === 'scan/lib/kept-watch.js' ? text.replace(/localStorage/g, '') : text), `${name}: forbidden API`);
    // Row 5894: the repository scan reads public code from GitHub in the browser (repo.js, those hosts only), and its results
    // link to the line on GitHub, the advisory (osv.dev, cisa.gov) and the share address. Row 5896: card-extra.js runs the
    // replacement once on api.foxapis.com. Row 6032: repo.js also reads public GitLab projects (gitlab.com, its API) and the
    // Projects page links to them. Row 6041: breaking.js builds links to each runtime's own release notes (never fetched). Row 6046: repo.js reads public Azure DevOps
    // repositories (dev.azure.com, its API) and links to Bitbucket and Azure DevOps lines; Bitbucket itself is read by our Worker.
    // No other file names another site.
    // Row 6117: scan/ph.js (launch-week funnel) names the two PostHog hosts and nothing else.
    // Row 6225: announce/announce.js builds the badge and widget snippets, which point at scriptsold.com only.
    // Row 6568: scan/report-model.js links (never fetches) the Supabase and Firebase docs on row level security and rules.
    // Row 6847: scan/lib/kept-watch.js puts https:// before an address typed without it (never fetched), and names no site.
    // Row 7306: view.js holds that example now; openai-tts-whisper/kit.js links OpenAI's notice and shows the new requests as text.
    // Row 7292: google-custom-search/app.js holds the example a visitor can run (never fetched); kit.js links Google's notice, writes its search box and shows the new request as text.
    // Row 7307: gpt-4o/kit.js links OpenAI's notice and shows the new request as text.
    // Row 7310: openai-gpt-image-2/kit.js links OpenAI's notice and shows the new request as text.
    // Row 7308: firebase-dynamic-links: links.js and files.js put https:// before a host, view.js holds the example, kit.js links Google's notice and shows an example address.
    // Row 7309: gemini-flash-vertex: view.js links Google's list for API keys, kit.js Google Cloud's list, and shows the new request as text.
    const allowed = { 'gpt-4o/kit.js': /^https:\/\/(developers\.openai\.com\/api\/docs\/deprecations|api\.openai\.com\/v1\/chat\/completions)/, 'openai-gpt-image-2/kit.js': /^https:\/\/(developers\.openai\.com\/api\/docs\/deprecations|api\.openai\.com\/v1\/images\/generations)/, 'gemini-flash-vertex/view.js': /^https:\/\/aistudio\.google\.com\/docs\/deprecations/, 'gemini-flash-vertex/kit.js': /^https:\/\/(docs\.cloud\.google\.com\/gemini\/platform\/models\/model-versions|aiplatform\.googleapis\.com\/v1\/projects\/YOUR_PROJECT)/, 'firebase-dynamic-links/links.js': /^https?:\/\/(\$\{|$)/, 'firebase-dynamic-links/files.js': /^https?:\/\/(\$\{|$)/, 'firebase-dynamic-links/view.js': /^https?:\/\/((shop|www)\.example\.com|exampleshop\.page\.link|$)/, 'firebase-dynamic-links/kit.js': /^https:\/\/(firebase\.google\.com\/support\/dynamic-links-faq|example\.com\/invite|firebasedynamiclinks\.googleapis\.com\/v1\/shortLinks)/, 'openai-tts-whisper/kit.js': /^https?:\/\/(developers\.openai\.com\/api\/docs\/deprecations|api\.openai\.com\/v1\/(chat\/completions|audio\/transcriptions)|api\.elevenlabs\.io\/v1\/text-to-speech\/ELEVENLABS_VOICE_ID|api\.groq\.com\/openai\/v1\/audio\/transcriptions|localhost:8000\/v1)/, 'google-custom-search/view.js': /^https:\/\/www\.googleapis\.com\/customsearch\/v1$/, 'google-custom-search/kit.js': /^https:\/\/(developers\.google\.com\/custom-search\/v1\/overview|cse\.google\.com\/cse\.js\?cx=|discoveryengine\.googleapis\.com\/v1\/|api\.search\.brave\.com\/res\/v1\/web\/search|serpapi\.com\/search\.json)/, 'scan/lib/kept-watch.js': /^https:\/\/\$\{b\.target\}?$/, 'announce/announce.js': /^https:\/\/scriptsold\.com\//, 'scan/ph.js': /^https:\/\/(us\.i\.posthog\.com|us-assets\.i\.posthog\.com)\b/, 'scan/repo.js': /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com|github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com)\b/, 'scan/vulns-ui.js': /^https:\/\/(www\.cisa\.gov)\b/, 'scan/scan.js': /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com|scriptsold\.com)\b/, 'scan/card-extra.js': /^https:\/\/api\.foxapis\.com\b/, 'projects/projects.js': /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com)\//, 'scan/report-model.js': /^https:\/\/(supabase\.com\/docs|firebase\.google\.com\/docs)\//, 'scan/breaking.js': /^https:\/\/(nodejs\.org|docs\.python\.org|go\.dev|www\.php\.net|docs\.djangoproject\.com)\// }[name];
    const urls = text.replace(/\/\/ .*/g, '').match(/https?:\/\/[^\s'"`)]*/g) || [];
    assert.ok(urls.every((u) => allowed && allowed.test(u)), `${name}: names another site`);
  }
  assert.ok(!/\bfetch\b/.test(readFileSync(join(dir, 'paste.js'), 'utf8')), 'paste.js never fetches');
});

// ---- contrast of every pair, both themes ----
const css = read('public', 'styles.css');
const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
const light = vars(css.match(/:root\s*\{([^}]*)\}/)[1]);
const darkBlock = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/);
const dark = { ...light, ...vars(darkBlock[1]) };
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// text: body, muted, the three status words, the filled button, text on a hovered row and on code
const TEXT = [['fg', 'bg'], ['muted', 'bg'], ['fg', 'hover'], ['muted', 'hover'], ['fg', 'code-bg'], ['red', 'bg'], ['amber', 'bg'], ['blue', 'bg'], ['red', 'hover'], ['amber', 'hover'], ['blue', 'hover'], ['btn-fg', 'btn-bg'], ['ok', 'bg']];
// non-text: the focus outline and the status dots against the page (WCAG 1.4.11, 3:1)
const UI = [['focus', 'bg'], ['red', 'bg'], ['amber', 'bg'], ['blue', 'bg']];
for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test(`${name} theme: every text pair is 4.5:1 or better, the focus outline and status dots 3:1`, () => {
    for (const [f, b] of TEXT) { assert.ok(theme[f] && theme[b], `${f}/${b}`); assert.ok(ratio(theme[f], theme[b]) >= 4.5, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`); }
    for (const [f, b] of UI) assert.ok(ratio(theme[f], theme[b]) >= 3, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`);
  });
}
test('stylesheet: one for every page, neutral, one sans and one mono face, colour only for status, no ornament', () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /color-scheme:\s*light dark/);
  assert.notEqual(dark.bg, light.bg);
  assert.match(css, /--sans:\s*system-ui/);
  assert.match(css, /--mono:\s*ui-monospace/);
  assert.deepEqual([...new Set([...rules.matchAll(/font(?:-family)?:[^;]*?var\(--(sans|mono)\)/g)].map((m) => m[1]))].sort(), ['mono', 'sans'], 'only the two faces');
  assert.ok(!/@font-face|@import|url\(/.test(rules), 'no web font, no remote or image resource');
  assert.ok(!/gradient|box-shadow|text-shadow|animation|transition|filter:|backdrop-filter/.test(rules), 'no gradient, shadow, glow or motion');
  // colour: apart from the neutral greys, only the status colours (and green for "saved") are used
  for (const v of ['red', 'amber', 'blue']) assert.ok(new RegExp(`\\.(dot|st)\\.(ended|scheduled|moved) \\{ [a-z-]+: var\\(--${v}\\)`).test(rules), v);
  assert.ok(!/var\(--(red|amber|blue)\)/.test(rules.replace(/\.(dot|st)\.(ended|scheduled|moved) \{[^}]*\}/g, '').replace(/\.error \{[^}]*\}/g, '')), 'status colours are used for status (and red for errors) only');
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*html\s*\{\s*scroll-behavior:\s*smooth/);
  assert.match(css, /@media \(max-width: 600px\)/);
  for (const [f, html] of Object.entries(pages)) {
    assert.ok(html.includes('<link rel="stylesheet" href="/styles.css">'), `${f}: the one stylesheet`);
    assert.ok(!/<(img|svg|picture|canvas|video|iframe|i)\b/i.test(html), `${f}: no image or icon element`);
    assert.ok(!/\p{Extended_Pictographic}/u.test(html.replace(/·/g, '')), `${f}: no emoji`);
  }
});
test('T3484: every page meant to be found names its own address and is in the sitemap; the others are in neither', async () => {
  const { buildPages, publicFiles, addressOf, sitemapXml, SITE_ORIGIN, INDEXNOW_KEY } = await import('../scripts/site-pages.mjs');
  const reg = JSON.parse(read('public', 'registry.json'));
  const pages = buildPages(reg);
  const listed = [...sitemapXml(reg).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(listed.length, publicFiles(reg).length);
  for (const [file, html] of Object.entries(pages)) {
    const canon = [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((m) => m[1]);
    if (publicFiles(reg).includes(file)) {
      assert.deepEqual(canon, [SITE_ORIGIN + addressOf(file)], file);
      assert.ok(listed.includes(canon[0]), file);
    } else assert.deepEqual(canon, [], file);
  }
  for (const hidden of ['/confirm', '/signin', '/manage', '/404']) assert.ok(!listed.includes(SITE_ORIGIN + hidden), hidden);
  assert.equal(read('public', 'sitemap.xml'), sitemapXml(reg));
  assert.equal(read('public', `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);
  assert.match(read('public', 'robots.txt'), /^Sitemap: https:\/\/watch\.scriptsold\.com\/sitemap\.xml$/m);
});
