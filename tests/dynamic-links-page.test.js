// Row 7308: scriptsold.com/firebase-dynamic-links/: the page, its files and the places that lead to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { makeTestCtx } from './helpers/ctx.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const html = read('public/firebase-dynamic-links/index.html');

test('the page says the answer first, names the day and what cannot be replaced', () => {
  assert.match(html, /<h1[^>]*>Firebase Dynamic Links stop on January 11\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/firebase-dynamic-links\/">/);
  for (const w of ['after a first installation', 'cannot be moved', 'have not compiled', 'only that address goes through our server']) assert.ok(html.includes(w), w);
  assert.doesNotMatch(html, /—|\$\s?\d|NAVBLOCK/, 'no typed price');
  const main = html.slice(html.indexOf('<main'));
  for (const [tag] of main.matchAll(/<(?:a|button|input|textarea)\b[^>]*>/g)) assert.match(tag, /title="/, tag);
  const paid = read('public/firebase-dynamic-links/whole-fix.html');
  assert.match(paid, /noindex/);
  assert.match(paid, /src="\/firebase-dynamic-links\/fix\.js"/);
});

test('every place that names the service leads to it', () => {
  assert.match(read('public/service/firebase-dynamic-links/index.html'), /https:\/\/scriptsold\.com\/firebase-dynamic-links\//);
  assert.match(read('public/calendar/firebase-dynamic-links/index.html'), /https:\/\/scriptsold\.com\/firebase-dynamic-links\//);
  assert.match(read('public/scan/scan.js'), /'\/firebase-dynamic-links\/'/);
  assert.match(read('public/pricing.html'), /href="\/firebase-dynamic-links\/"/);
  assert.match(read('public/firebase-dynamic-links/sitemap.xml'), /<loc>https:\/\/scriptsold\.com\/firebase-dynamic-links\/<\/loc>/);
  const toml = read('wrangler.toml');
  assert.match(toml, /scriptsold\.com\/firebase-dynamic-links\*/);
  for (const p of ['api', 'fix']) assert.ok(toml.includes(`"/firebase-dynamic-links/${p}/*"`));
  for (const f of ['app.js', 'fix.js', 'view.js', 'kit.js', 'patch.js', 'links.js', 'files.js', 'helpers.js']) assert.ok(existsSync(new URL(`../public/firebase-dynamic-links/${f}`, import.meta.url)), f);
});

test('the Worker answers the look-up at its address', async () => {
  const t = await makeTestCtx();
  t.ctx.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://example.com/' } });
  const r = await handle(t.ctx, new Request('https://scriptsold.com/firebase-dynamic-links/api/resolve', { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9' }, body: '{"links":["https://a.page.link/b"]}' }));
  assert.deepEqual(await r.json(), { links: [{ link: 'https://a.page.link/b', to: 'https://example.com/', state: 'known' }] });
});
