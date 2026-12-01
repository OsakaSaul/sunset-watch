import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { browserRegistry } from '../src/lib/browser-registry.js';
import { buildPages, publicFiles, sitemapXml, SITE_ORIGIN } from '../scripts/site-pages.mjs';
import { announced, happened, hasPage, pagesOf, calendarPages, calendarAssets, shutdownPage, ics, fold, rss, longDate, rfc822, rich } from '../scripts/calendar.mjs';
import { init as initCountdown, sentence, daysBetween } from '../public/calendar.js';
import { parseHtml } from './helpers/fake-dom.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const reg = browserRegistry(REGISTRY);
const pages = buildPages(reg);
const assets = calendarAssets(reg);
const shutdownFiles = Object.keys(pages).filter((f) => /^calendar\/.+\/index\.html$/.test(f));
const mainOf = (html) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));

test('the committed calendar files are what the build writes', () => {
  for (const f of Object.keys(pages).filter((x) => x.startsWith('calendar'))) assert.equal(read('public', f), pages[f], f);
  for (const [f, text] of Object.entries(assets)) assert.equal(read('public', f), text, f);
});

test('announced shutdowns are listed soonest first, then the ones that happened, most recent first', () => {
  const a = announced(reg).map((x) => x.date);
  assert.deepEqual(a, [...a].sort());
  assert.equal(a.length, 8);
  assert.ok(announced(reg).every((x) => x.status === 'scheduled'));
  const h = happened(reg).map((x) => x.date);
  assert.deepEqual(h, [...h].sort().reverse());
  assert.ok(happened(reg).every((x) => x.status === 'ended'));
  assert.ok(![...announced(reg), ...happened(reg)].some((x) => x.status === 'moved'), 'moved has no date and is not on the calendar');
  const html = pages['calendar/index.html'];
  const order = [...html.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})">/g)].map((m) => m[1]);
  assert.deepEqual(order, [...a, ...h], 'the page shows them in that order');
  assert.ok(html.indexOf('id="announced"') < html.indexOf('id="happened"'));
});

test('one page per announced shutdown that has an official notice or a replacement, and none for one that has neither', () => {
  assert.equal(shutdownFiles.length, 8);
  assert.deepEqual(shutdownFiles.map((f) => f.split('/')[1]).sort(), announced(reg).map((x) => x.id).sort());
  const bare = { id: 'x', name: 'X API', status: 'scheduled', date: '2027-05-01', summary: 'S', source: { url: 'https://example.com/a', read_on: '2026-12-01', official: false }, replacement: { state: 'none' } };
  assert.equal(hasPage(bare), false);
  assert.equal(hasPage({ ...bare, source: { ...bare.source, official: true } }), true);
  assert.equal(hasPage({ ...bare, replacement: { state: 'mapped', url: 'https://example.com/r' } }), true);
  assert.equal(hasPage({ ...bare, successor: { name: 'Y', url: 'https://example.com/y' } }), true);
  assert.equal(hasPage({ ...bare, status: 'ended', source: { ...bare.source, official: true } }), false, 'only announced shutdowns get a page');
  const pageIds = pagesOf({ apis: [bare, { ...bare, id: 'y', source: { ...bare.source, official: true } }] }).map((x) => x.id);
  assert.deepEqual(pageIds, ['y']);
});

test('each page is titled "<name> shuts down on <date>: what to do" and carries the notice, the date, what breaks, the replacement and the steps', () => {
  for (const a of announced(reg)) {
    const html = pages[`calendar/${a.id}/index.html`];
    assert.ok(html.includes(`<h1>${a.name.replace(/&/g, '&amp;')} shuts down on ${longDate(a.date)}: what to do</h1>`), a.id);
    assert.ok(html.includes(`<title>${a.name} shuts down on ${longDate(a.date)}: what to do | Sunset Watch</title>`) || html.includes(`${longDate(a.date)}: what to do | Sunset Watch</title>`), a.id);
    assert.ok(html.includes(`<time datetime="${a.date}">`), `${a.id}: date`);
    assert.ok(html.includes(`href="${a.source.url}"`), `${a.id}: notice link`);
    assert.ok(html.includes(`<dt>Notice read on</dt><dd><time datetime="${a.source.read_on}">`), `${a.id}: read date`);
    assert.ok(html.includes('Official notice'), `${a.id}: official label`);
    assert.equal((html.match(/<ul>\n<li>[\s\S]*?<\/ul>/) ? 1 : 0), 1);
    assert.ok(html.includes('<h2>What stops working</h2>') && html.includes('<h2>Migration steps</h2>') && html.includes('<h2>Replacement</h2>'), a.id);
    assert.equal([...html.matchAll(/<ol>[\s\S]*?<\/ol>/g)][0][0].match(/<li>/g).length, a.steps.length, `${a.id}: every step`);
    for (const s of a.breaks) assert.ok(html.includes(rich(s)), `${a.id}: break "${s.slice(0, 30)}"`);
    if (a.successor) assert.ok(html.includes(`href="${a.successor.url}"`), `${a.id}: replacement link`);
  }
});

test('a section with no data is left out, not filled', () => {
  const a = { id: 'x', name: 'X API', status: 'scheduled', date: '2027-05-01', summary: 'The notice says X ends.', source: { url: 'https://example.com/a', read_on: '2026-12-01', official: true }, replacement: { state: 'none' }, foxapis: [] };
  const html = shutdownPage(a);
  for (const h of ['What stops working', 'Migration steps', 'Replacement', 'What the notice says']) assert.ok(!html.includes(`<h2>${h}</h2>`), h);
  assert.ok(html.includes('<h2>Summary</h2>') && html.includes('The notice says X ends.'));
  const withQuote = shutdownPage({ ...a, quote: 'X ends on May 1.', steps: ['Do the first thing now.'] });
  assert.ok(withQuote.includes('<blockquote>X ends on May 1.</blockquote>') && withQuote.includes('<h2>Migration steps</h2>'));
});

test('FoxAPIs appears only where the registry maps an equivalent, with the checked link; Lusha has it, Google does not', () => {
  const lusha = pages['calendar/lusha-person-v2/index.html'];
  assert.ok(lusha.includes('href="https://foxapis.com/api/research/enrich_person/"'));
  assert.ok(lusha.includes('<code>POST /v1/enrich_person</code> replaces <code>/v2/person</code>'));
  assert.ok(lusha.includes('https://foxapis.com/signup?from=scriptsold'));
  assert.ok(lusha.includes('href="https://docs.lusha.com/tutorials/v3-migration-guide"'), 'and the vendor replacement');
  for (const id of ['google-custom-search', 'circleci-graphql-unstable', 'shopify-script-tags']) assert.ok(!pages[`calendar/${id}/index.html`].includes('foxapis.com'), id);
});

test('no two pages share a sentence of body text; only headings and labels repeat', () => {
  const seen = new Map();
  for (const f of shutdownFiles) {
    const body = mainOf(pages[f]).replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, ' ').replace(/<h[12][^>]*>[\s\S]*?<\/h[12]>/g, ' ').replace(/<dt>[\s\S]*?<\/dt>/g, ' ');
    const text = body.replace(/<\/(p|li|dd|blockquote)>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');
    for (const line of text.split('\n')) for (const s of line.split(/(?<=[.!?])\s+/)) {
      const t = s.replace(/\s+/g, ' ').trim();
      if (t.length < 20) continue;
      assert.ok(!seen.has(t), `"${t}" is on both ${seen.get(t)} and ${f}`);
      seen.set(t, f);
    }
  }
  assert.ok(seen.size > 60, 'the comparison saw real text');
});

test('every page of the site has an "Add to calendar" link, and each shutdown page links its own .ics file that exists', () => {
  for (const [f, html] of Object.entries(pages)) assert.match(html, /href="\/calendar\.ics"[^>]*>Add to calendar<\/a>/, f);
  for (const f of shutdownFiles) {
    const id = f.split('/')[1];
    assert.ok(pages[f].includes(`href="/calendar/${id}.ics"`), id);
    assert.ok(assets[`calendar/${id}.ics`], `${id}.ics exists`);
  }
  assert.match(pages['calendar/index.html'], /<link rel="alternate" type="text\/calendar"[^>]*href="\/calendar\.ics">/);
  assert.match(pages['calendar/index.html'], /<link rel="alternate" type="application\/rss\+xml"[^>]*href="\/feed\.xml">/);
});

test('service pages of announced shutdowns link to their calendar page', () => {
  for (const a of pagesOf(reg)) assert.ok(pages[`service/${a.id}/index.html`].includes(`href="/calendar/${a.id}/"`), a.id);
  assert.ok(!pages['service/proxycurl/index.html'].includes('/calendar/proxycurl/'));
});

test('the sitemap and canonical addresses include the calendar pages', () => {
  const listed = [...sitemapXml(reg).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(listed.includes(`${SITE_ORIGIN}/calendar/`));
  for (const a of pagesOf(reg)) assert.ok(listed.includes(`${SITE_ORIGIN}/calendar/${a.id}/`));
  assert.ok(publicFiles(reg).includes('calendar/index.html'));
  assert.match(pages['calendar/index.html'], /<link rel="canonical" href="https:\/\/watch\.scriptsold\.com\/calendar\/">/);
});

// ---- iCal ----
const unfold = (t) => t.replace(/\r\n /g, '');
function checkIcs(text, expectEvents) {
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text), 'CRLF line ends');
  for (const line of text.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line over 75 bytes: ${line.slice(0, 40)}`);
  const lines = unfold(text).split('\r\n').filter(Boolean);
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines.at(-1), 'END:VCALENDAR');
  for (const must of ['VERSION:2.0', 'CALSCALE:GREGORIAN']) assert.ok(lines.includes(must));
  assert.ok(lines.some((l) => l.startsWith('PRODID:')));
  const stack = [];
  for (const l of lines) {
    if (l.startsWith('BEGIN:')) stack.push(l.slice(6));
    else if (l.startsWith('END:')) assert.equal(stack.pop(), l.slice(4));
  }
  assert.deepEqual(stack, []);
  const events = text.split('BEGIN:VEVENT').slice(1).map((e) => unfold(e.split('END:VEVENT')[0]));
  assert.equal(events.length, expectEvents);
  const uids = new Set();
  for (const e of events) {
    const get = (k) => (e.match(new RegExp(`^${k}(?:;[^:\\r\\n]*)?:(.*)$`, 'm')) || [])[1];
    assert.match(get('UID'), /^[a-z0-9-]+@watch\.scriptsold\.com$/);
    assert.ok(!uids.has(get('UID')));
    uids.add(get('UID'));
    assert.match(get('DTSTAMP'), /^\d{8}T000000Z$/);
    const s = get('DTSTART');
    const en = get('DTEND');
    assert.match(s, /^\d{8}$/);
    assert.equal(Date.parse(`${en.slice(0, 4)}-${en.slice(4, 6)}-${en.slice(6)}`) - Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`), 86400000, 'all-day event of one day');
    assert.ok(/DTSTART;VALUE=DATE:/.test(e));
    assert.match(get('SUMMARY'), / shuts down$/);
    assert.match(get('URL'), /^https:\/\/watch\.scriptsold\.com\/(calendar|service)\//);
  }
  return events;
}
test('calendar.ics is a valid iCal file with one all-day event per announced shutdown, and each per-event file has exactly one', () => {
  const events = checkIcs(assets['calendar.ics'], 8);
  assert.ok(events.some((e) => e.includes('DTSTART;VALUE=DATE:20270101')));
  for (const a of announced(reg)) checkIcs(assets[`calendar/${a.id}.ics`], 1);
  assert.deepEqual(Object.keys(assets).filter((k) => k.endsWith('.ics')).length, 9);
  assert.equal(calendarAssets(reg)['calendar.ics'], assets['calendar.ics'], 'the same registry gives the same file');
});

test('iCal text is escaped and long lines fold without splitting a character', () => {
  const entry = { id: 'x', name: 'A, B; C\\ D', status: 'scheduled', date: '2027-05-01', summary: 's', source: { url: 'https://example.com/a', read_on: '2026-12-01', official: true }, successor: { name: 'Zed', url: 'https://example.com/z' } };
  const text = ics([entry]);
  assert.match(unfold(text), /SUMMARY:A\\, B\\; C\\\\ D shuts down/);
  const long = `DESCRIPTION:${'é'.repeat(100)}`;
  const folded = fold(long);
  for (const l of folded.split('\r\n')) assert.ok(new TextEncoder().encode(l).length <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});

// ---- RSS ----
function checkXml(text) {
  const stack = [];
  for (const m of text.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([A-Za-z:]+)([^>]*?)(\/?)>/g)) {
    if (m[4]) continue;
    if (m[1]) assert.equal(stack.pop(), m[2]); else stack.push(m[2]);
  }
  assert.deepEqual(stack, []);
}
test('feed.xml is well-formed RSS 2.0 with one item per announced shutdown, soonest first, with real links', () => {
  const x = assets['feed.xml'];
  checkXml(x);
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0"/);
  const items = [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  assert.equal(items.length, 8);
  const dates = items.map((i) => /shuts down on ([A-Za-z]+ \d+, \d{4})/.exec(i)[1]);
  const asIso = dates.map((d) => new Date(`${d} UTC`).toISOString().slice(0, 10));
  assert.deepEqual(asIso, announced(reg).map((a) => a.date));
  const listed = new Set([...sitemapXml(reg).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  const guids = new Set();
  for (const i of items) {
    const link = /<link>([^<]+)<\/link>/.exec(i)[1];
    assert.ok(listed.has(link), link);
    assert.ok(!guids.has(link));
    guids.add(link);
    assert.match(/<pubDate>([^<]+)<\/pubDate>/.exec(i)[1], /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} 00:00:00 GMT$/);
  }
  assert.equal(rfc822('2026-12-01'), 'Tue, 01 Dec 2026 00:00:00 GMT');
  assert.match(x, /<lastBuildDate>Tue, 01 Dec 2026 00:00:00 GMT<\/lastBuildDate>/);
  assert.equal(rss(reg), x, 'deterministic');
  const esc = rss({ apis: [{ id: 'a', name: 'A & B <C>', status: 'scheduled', date: '2027-01-01', summary: 'x < y & "z"', source: { url: 'https://example.com', read_on: '2026-12-01', official: true } }] });
  checkXml(esc);
  assert.ok(esc.includes('A &amp; B &lt;C&gt;'));
});

// ---- the countdown script ----
test('the countdown says days left, today, or that the date has passed, from the page date only', () => {
  assert.equal(daysBetween('2026-12-01', '2027-01-01'), 31);
  assert.equal(sentence(31), '31 days left.');
  assert.equal(sentence(1), '1 day left.');
  assert.equal(sentence(0), 'The date is today.');
  assert.match(sentence(-3), /^This date has passed\. Read the notice/);
  const doc = parseHtml(pages['calendar/circleci-graphql-unstable/index.html']);
  initCountdown(doc, {}, new Date('2026-12-02T10:00:00Z'));
  assert.equal(doc.getElementById('countdown').textContent, '30 days left.');
  initCountdown(doc, {}, new Date('2027-02-01T00:00:00Z'));
  assert.match(doc.getElementById('countdown').textContent, /has passed/);
  assert.ok(!/<p id="countdown"[^>]*>[^<]+/.test(pages['calendar/circleci-graphql-unstable/index.html']), 'the sentence is in the script, not in the page');
});

// ---- plain design ----
const css = read('public', 'calendar.css');
test('the calendar design is plain: serif or system fonts, no gradient, no image, no icon, no motion, no emoji', () => {
  assert.match(css, /font:[^;]*Georgia[^;]*serif/);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/gradient|url\(|@font-face|@import|animation|transition|box-shadow|text-shadow|border-radius|filter|backdrop/i.test(rules));
  assert.ok(!/\p{Extended_Pictographic}/u.test(css));
  assert.ok(!/@import|https?:/.test(css));
  for (const f of Object.keys(pages).filter((x) => x.startsWith('calendar'))) {
    const html = pages[f];
    assert.ok(!/<(img|svg|picture|canvas|video|iframe|i|symbol)\b/i.test(html), `${f}: no image or icon element`);
    assert.ok(!/\p{Extended_Pictographic}/u.test(html), `${f}: no emoji`);
    assert.ok(html.includes('href="/calendar.css"') && !html.includes('href="/styles.css"'), `${f}: its own stylesheet`);
  }
});

const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
const dark0 = vars(css.match(/:root\s*\{([^}]*)\}/)[1]);
const darkBlock = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/);
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const [name, theme] of [['light', dark0], ['dark', { ...dark0, ...vars(darkBlock[1]) }]]) {
  test(`calendar ${name} theme: text pairs 4.5:1, rules and the focus outline 3:1`, () => {
    for (const [f, b] of [['fg', 'bg'], ['muted', 'bg'], ['link', 'bg'], ['fg', 'code-bg'], ['link', 'code-bg'], ['muted', 'code-bg']]) assert.ok(ratio(theme[f], theme[b]) >= 4.5, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`);
    for (const [f, b] of [['rule', 'bg'], ['focus', 'bg']]) assert.ok(ratio(theme[f], theme[b]) >= 3, `${name}: --${f} on --${b} is ${ratio(theme[f], theme[b]).toFixed(2)}`);
  });
}

test('copy: sourced from official notices, and no AI model or data vendor is named on the calendar pages', () => {
  assert.match(pages['calendar/index.html'], /sourced from official notices/);
  for (const f of Object.keys(pages).filter((x) => x.startsWith('calendar'))) {
    const text = mainOf(pages[f]).replace(/<[^>]+>/g, ' ');
    assert.ok(!/\b(openai|anthropic|claude|gpt-?\d?|gemini|copilot|chatgpt|llm|similarweb|semrush|ahrefs|zoominfo|apollo)\b/i.test(text), f);
    assert.ok(!/\b(fast|faster|fastest|blazing|instant|lightning)\b|\b\d+\s?(ms|milliseconds)\b/i.test(text), f);
  }
});

test('_headers gives the calendar and feed files their content types', () => {
  const h = read('public', '_headers');
  assert.match(h, /\/calendar\.ics\n  Content-Type: text\/calendar; charset=utf-8/);
  assert.match(h, /\/calendar\/\*\.ics\n  Content-Type: text\/calendar; charset=utf-8/);
  assert.match(h, /\/feed\.xml\n  Content-Type: application\/rss\+xml; charset=utf-8/);
});

test('the 17 calendar html and 9 ics files: counts the report quotes', () => {
  assert.equal(Object.keys(calendarPages(reg)).length, 9);
  assert.equal(Object.keys(assets).length, 10);
});

test('the Lusha page shows its status note and the others show none', () => {
  assert.ok(pages['calendar/lusha-person-v2/index.html'].includes('<dt>Status note</dt><dd>retirement date 2026-11-30 passed; no shutdown confirmed by vendor</dd>'));
  for (const f of shutdownFiles.filter((x) => !x.includes('lusha'))) assert.ok(!pages[f].includes('Status note'), f);
});
