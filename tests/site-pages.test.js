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

test('the committed pages and registry.json are what the build writes', () => {
  for (const f of files) assert.equal(read('public', f), pages[f], `${f} is out of date: run npm run build`);
  assert.equal(read('public', 'registry.json'), JSON.stringify(reg, null, 1) + '\n');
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
    for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="\/[a-z.-]+"/, 'every script is an external same-origin file');
    assert.ok(!/<script\b[^>]*>[^<]+<\/script>/.test(html), 'no inline script');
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
  for (const f of files.filter((x) => !x.startsWith('service/'))) {
    const doc = parseHtml(pages[f]);
    const text = visibleText(doc).replace(/SunsetWatch\/1\.0[^\n]*/g, '');
    for (const re of bad) assert.ok(!re.test(text), `${f}: ${re}`);
    const outside = pages[f].replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ');
    assert.ok(!outside.includes('_'), `${f}: underscore in text`);
    if (f !== 'index.html') assert.ok(!/linkedin/i.test(text), `${f}: names a data source`);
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

test('home page: counts come from the data, every service is listed once with a source link, ended ones say so', () => {
  const html = pages['index.html'];
  const c = reg.counts;
  assert.ok(html.includes(`${c.total} services are watched: ${c.ended} ended, ${c.scheduled} scheduled and ${c.moved} moved.`));
  assert.ok(html.includes('Only listed services are watched.'));
  for (const a of reg.apis) {
    assert.equal([...html.matchAll(new RegExp(`data-service="${a.id}"`, 'g'))].length, 1, a.id);
    assert.ok(html.includes(`href="${a.source.url.replace(/&/g, '&amp;')}"`), `${a.id}: source link`);
    if (a.status === 'ended') assert.ok(html.includes(`Already ended ${a.date}`), `${a.id}: already ended`);
  }
  assert.match(html, /recorded for 2 services only: Proxycurl, Clearbit Enrichment\./);
  assert.match(html, /<div id="paste-result" aria-live="polite" tabindex="-1">/);
  assert.match(html, /<div id="result" aria-live="polite" tabindex="-1">/);
});

test('service pages: status, date, summary, dated source, re-check line and replacement block', () => {
  for (const a of reg.apis) {
    const html = pages[`service/${a.id}/index.html`];
    assert.ok(html.includes(a.summary.replace(/&/g, '&amp;').replace(/"/g, '&quot;')) || html.includes(a.summary.replace(/&/g, '&amp;')), `${a.id}: summary`);
    assert.ok(html.includes(`read on ${a.source.read_on}`));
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
  assert.ok(html.includes('Naka-ku Hatta Kita-cho 10-31-16-410, Sakai City, Osaka 599-8262, JAPAN'));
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
    if (name !== 'lib/api.js') assert.ok(!/\bfetch\s*\(/.test(text.replace(/win\.fetch/g, '')), `${name}: calls fetch directly`);
    if (name !== 'paste.js') assert.ok(!text.includes('paste-text'), `${name}: touches the paste box`);
    assert.ok(!/\b(XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|document\.cookie|eval\(|new Function|innerHTML|insertAdjacentHTML)\b/.test(text), `${name}: forbidden API`);
    assert.ok(!/https?:\/\//.test(text.replace(/\/\/ .*/g, '')), `${name}: names another site`);
  }
  assert.ok(!/\bfetch\b/.test(readFileSync(join(dir, 'paste.js'), 'utf8')), 'paste.js never fetches');
});

// ---- contrast of every text pair, both themes ----
const css = read('public', 'styles.css');
const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
const dark = vars(css.match(/:root\s*\{([^}]*)\}/)[1]);
const lightBlock = css.match(/@media \(prefers-color-scheme: light\)\s*\{\s*:root\s*\{([^}]*)\}/);
const light = { ...dark, ...vars(lightBlock[1]) };
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const TEXT = [
  ['fg', 'bg'], ['fg', 'panel'], ['fg', 'code-bg'], ['muted', 'bg'], ['muted', 'panel'],
  ['orange', 'bg'], ['orange', 'panel'], ['purple', 'bg'], ['purple', 'panel'], ['purple', 'code-bg'], ['green', 'bg'],
  ['stone', 'code-bg'], ['warn', 'code-bg'], ['danger', 'bg'], ['danger', 'panel'], ['orange-fg', 'orange'], ['orange-fg', 'orange-hover'],
];
const UI = [['ctl', 'code-bg'], ['ctl', 'bg'], ['warn', 'bg'], ['warn', 'panel'], ['line', 'bg']];
for (const [name, theme] of [['dark', dark], ['light', light]]) {
  test(`${name} theme: every text pair is 4.5:1 or better, controls and focus outline 3:1`, () => {
    for (const [f, b] of TEXT) { assert.ok(theme[f] && theme[b], `${f}/${b}`); assert.ok(ratio(theme[f], theme[b]) >= 4.5, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`); }
    for (const [f, b] of UI.filter(([x]) => x !== 'line')) assert.ok(ratio(theme[f], theme[b]) >= 3, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`);
  });
}

test('stylesheet: light theme by system setting, visible focus, reduced motion, narrow-screen rules', () => {
  assert.match(css, /color-scheme:\s*dark light/);
  assert.notEqual(dark.bg, light.bg);
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*3px solid/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*html\s*\{\s*scroll-behavior:\s*smooth/);
  assert.ok(!/animation|transition/.test(css), 'no motion at all');
  assert.match(css, /textarea[^{]*\{[^}]*width:\s*100%/);
  assert.match(css, /@media \(max-width: 480px\)/);
  assert.ok(!/url\(\s*['"]?https?:/.test(css), 'no remote resource in the stylesheet');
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
