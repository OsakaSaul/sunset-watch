// Row 5929: the "is <package> deprecated?" pilot pages and the scan-start count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageAssets, missingFacts, shortNotice, trend, packagePath } from '../scripts/package-pages.mjs';
import { scanStart, startSource } from '../src/api/scan-start.js';
import { makeTestCtx } from './helpers/ctx.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const facts = JSON.parse(readFileSync(join(root, 'data', 'package-facts.json'), 'utf8'));
const { pages } = JSON.parse(readFileSync(join(root, 'data', 'package-pages.json'), 'utf8'));

test('20 package pages, a list page, a sitemap of 21 addresses and the IndexNow key under /package/', () => {
  const files = packageAssets();
  const htmls = Object.keys(files).filter((f) => /^package\/(npm|pypi)\/.+\/index\.html$/.test(f));
  assert.equal(htmls.length, 20);
  assert.ok(files['package/index.html']);
  assert.equal((files['package/sitemap.xml'].match(/<loc>/g) || []).length, 21);
  assert.ok(Object.keys(files).some((f) => /^package\/[0-9a-f]{32}\.txt$/.test(f)));
});

test('the committed pages are what the build writes', () => {
  for (const [file, text] of Object.entries(packageAssets())) assert.equal(readFileSync(join(root, 'public', file), 'utf8'), text, `${file} is stale: run npm run build`);
});

test('each page has its own facts: the notice quoted, the dates, downloads, the canonical on scriptsold.com, a prefilled scan box', () => {
  const files = packageAssets();
  for (const e of pages) {
    const f = facts.find((x) => x.ecosystem === e.eco && x.name.toLowerCase() === e.name.toLowerCase());
    const html = files[`package/${f.ecosystem}/${f.name}/index.html`];
    assert.ok(html.includes(`<link rel="canonical" href="https://scriptsold.com${packagePath(f.ecosystem, f.name)}">`), f.name);
    assert.ok(html.includes(shortNotice(e.notice || f.deprecated).slice(0, 30).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')), `${f.name}: notice`);
    assert.ok(html.includes(f.latest), `${f.name}: latest version`);
    assert.ok(html.includes(Number(f.downloads.count).toLocaleString('en-US')), `${f.name}: downloads`);
    assert.match(html, /<textarea id="code"[^>]*>[^<]+<\/textarea>/, `${f.name}: scan box prefilled`);
    assert.ok(!/<script>(?!\s*$)/.test(html), `${f.name}: no inline script`);
    assert.equal((html.match(/application\/ld\+json/g) || []).length, 1, `${f.name}: one JSON-LD block (breadcrumbs)`);
  }
});

test('a page without its facts is refused, not padded', () => {
  const e = pages[0];
  const f = facts.find((x) => x.name === e.name);
  assert.deepEqual(missingFacts(f, e), []);
  assert.ok(missingFacts({ ...f, deprecated: null }, { ...e, notice: undefined }).includes('notice'));
  assert.ok(missingFacts({ ...f, downloads: { count: null } }, e).includes('downloads'));
  assert.ok(missingFacts({ ...f, osv: { checked: false } }, e).includes('vulnerability check'));
  assert.deepEqual(missingFacts({ error: 'registry 404' }, e), ['facts: registry 404']);
});

test('notice shortening keeps whole sentences; trend words the change', () => {
  const long = 'First sentence here. '.repeat(20);
  const s = shortNotice(long);
  assert.ok(s.length <= 240 && s.endsWith('.'));
  assert.equal(trend({ count: 150, year_ago: 100, window: '2026-12-12:2026-12-18' }).pct, 50);
  assert.match(trend({ count: 50, year_ago: 100, window: '2026-12-12:2026-12-18' }).line, /down 50%/);
  assert.match(trend({ count: 5, year_ago: null }).line, /^5 downloads last week/);
});

test('scan start: only known pages, counted per day and page, same origin only', async () => {
  assert.equal(startSource('/package/npm/request/'), '/package/npm/request/');
  assert.equal(startSource('/package/npm/@babel/polyfill/'), '/package/npm/@babel/polyfill/');
  assert.equal(startSource('/package/npm/%40babel/polyfill/'), '/package/npm/%40babel/polyfill/');
  assert.equal(startSource('/scan/'), '/scan/');
  assert.equal(startSource('/package/npm/request'), null);
  assert.equal(startSource('https://evil.example/'), null);
  assert.equal(startSource('/package/npm/<x>/'), null);
  const { ctx } = await makeTestCtx({ seed: false });
  const req = (body, origin = 'https://scriptsold.com') => new Request('https://scriptsold.com/scan/api/start', { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
  assert.equal((await scanStart(ctx, req({ from: '/package/npm/request/' }))).status, 204);
  assert.equal((await scanStart(ctx, req({ from: '/package/npm/request/' }))).status, 204);
  assert.equal((await scanStart(ctx, req({ from: '/nope/' }))).status, 400);
  assert.equal((await scanStart(ctx, req({ from: '/scan/' }, null))).status, 403);
  const rows = await ctx.db.prepare('SELECT source, n FROM scan_starts').all();
  assert.deepEqual(rows.results.map((r) => [r.source, r.n]), [['/package/npm/request/', 2]]);
});
