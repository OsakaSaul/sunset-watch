// Row 6588: the opt-in public report card of a website scan. Never a key, a masked key, the file a key sits in or a
// back-end project id on the public card; noindex until the site's own home page links the card; badge and share flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCard, shareCard, listCard, cardPage, badgeSvg, badgeHtml, forbiddenStrings } from '../src/api/report-card.js';
import { makeTestCtx } from './helpers/ctx.js';

const ORIGIN = 'https://scriptsold.com';
const MASK = 'sk_live_51Ab...9XyZ';
const SCAN = {
  domain: 'leaky.example.org',
  url: 'https://leaky.example.org/',
  findings: [
    { id: 'jquery', name: 'jQuery', version: '1.12.4', status: 'vulnerable', fixVersion: '3.5.0', vulns: { count: 4, ids: ['CVE-2020-11022'], kev: [] }, evidence: ['/js/jquery-1.12.4.min.js'], sources: [] },
    { id: 'node', name: 'Node.js', version: '20', status: 'scheduled', eolDate: '2026-04-30', evidence: ['x'], sources: [] },
    { id: 'bootstrap', name: 'Bootstrap', version: '4.6.2', status: 'behind', fixVersion: '5.3.3', evidence: ['/css/bootstrap.css'], sources: [] },
  ],
  plugins: [],
  exposure: {
    secrets: [{ id: 'stripe-live', name: 'Stripe live secret key', masked: MASK, file: '/assets/app-3f9c2e.js', file_url: 'https://leaky.example.org/assets/app-3f9c2e.js', url: 'https://docs.stripe.com/keys', where: 'the Stripe dashboard' }],
    supabase: { project: 'qwertyuiopasdfghjklz', anon_key: 'eyJhbGciOiJIUzI1NiJ9.secretpart.sig', tables: ['orders', 'profiles'], rpcs: [], buckets: [] },
    firebase: null,
    scripts_read: 4,
  },
};
const CLEAN = { domain: 'tidy.example.org', url: 'https://tidy.example.org/', findings: [{ id: 'react', name: 'React', version: '18.3.1', status: 'current', evidence: ['x'], sources: [] }], plugins: [], exposure: { secrets: [], supabase: null, firebase: null, scripts_read: 2 } };

const post = (path, url) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
const get = (path) => new Request(`${ORIGIN}${path}`);
async function seed(t, scan, at = '2026-12-22T10:00:00.000Z') {
  await t.ctx.db.prepare('INSERT INTO site_scans (domain, scanned_at, result_json, reviewed, removed) VALUES (?, ?, ?, 0, 0)').bind(scan.domain, at, JSON.stringify(scan)).run();
}

test('card: grade, top three, and an exposed key reduced to one line with no detail', () => {
  const c = buildCard(SCAN, null, { sharedAt: '2026-12-23T00:00:00Z', scannedAt: '2026-12-22T10:00:00Z' });
  assert.equal(c.grade, 'F');
  assert.equal(c.top.length, 3);
  assert.equal(c.top[0].text, '1 exposed secret, details private');
  assert.ok(c.top.some((l) => /jQuery 1\.12\.4/.test(l.text)));
  const s = JSON.stringify(c);
  for (const bad of [MASK, 'sk_live', '9XyZ', 'app-3f9c2e', '/assets/', 'qwertyuiopasdfghjklz', 'eyJhbGci', 'secretpart', 'orders', 'profiles']) assert.ok(!s.includes(bad), `card carries ${bad}`);
  assert.ok(forbiddenStrings(SCAN).includes(MASK));
  const clean = buildCard(CLEAN, null, { sharedAt: 'x', scannedAt: '2026-12-22T10:00:00Z' });
  assert.equal(clean.grade, 'A');
  assert.deepEqual(clean.top, []);
  const noKey = buildCard({ ...SCAN, exposure: null }, null, { sharedAt: 'x', scannedAt: 'y' });
  assert.equal(noKey.grade, 'D');
});

test('share flow: nothing public before the button; card page, badge, noindex, no secrets in the public HTML', async () => {
  const t = await makeTestCtx();
  await seed(t, SCAN);
  const before = await cardPage(t.ctx, get('/report/leaky.example.org'), 'leaky.example.org');
  assert.equal(before.status, 404, 'a card exists before anyone shared');
  const res = await shareCard(t.ctx, post('/scan/api/report-card', 'https://www.leaky.example.org/'));
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.page, 'https://scriptsold.com/report/leaky.example.org');
  assert.equal(j.grade, 'F');
  assert.equal(j.listed, false);
  assert.equal(j.badge_html, badgeHtml('leaky.example.org', '2026-12-22'));
  assert.match(j.badge_html, /<a href="https:\/\/scriptsold\.com\/report\/leaky\.example\.org"[^>]*><img src="https:\/\/scriptsold\.com\/report\/leaky\.example\.org\/badge\.svg" alt="Checked by Scriptsold, 2026-12-22"/);

  const page = await cardPage(t.ctx, get('/report/leaky.example.org'), 'leaky.example.org');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
  const html = await page.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /Scanned <span class="mono">2026-12-22<\/span>/);
  assert.match(html, /Grade <b[^>]*>F<\/b>/);
  assert.match(html, /1 exposed secret, details private/);
  assert.match(html, /href="\/scan\/"[^>]*>Scan your site</);
  assert.match(html, /Checked by Scriptsold, 2026-12-22/);
  for (const bad of [MASK, 'sk_live', 'app-3f9c2e', 'qwertyuiopasdfghjklz', 'eyJhbGci', 'docs.stripe.com']) assert.ok(!html.includes(bad), `public card carries ${bad}`);
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.ok(!/pricing|\$\d|per month/i.test(main.replace(/<[^>]+>/g, ' ')), 'price words on the card');

  const svg = await cardPage(t.ctx, get('/report/leaky.example.org/badge.svg'), 'leaky.example.org', 'badge.svg');
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-type'), /image\/svg\+xml/);
  assert.equal(await svg.text(), badgeSvg('2026-12-22'));
});

test('wrangler: /report/* runs the Worker first and is routed on scriptsold.com (else static assets answer a 404)', async () => {
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /run_worker_first = \[[^\]]*"\/report\/\*"/);
  assert.match(toml, /pattern = "scriptsold\.com\/report\/\*"/);
});

test('share refuses without a scan, from another origin, and for a site whose owner removed it', async () => {
  const t = await makeTestCtx();
  assert.equal((await shareCard(t.ctx, post('/scan/api/report-card', 'nothing.example.org'))).status, 409);
  const other = new Request(`${ORIGIN}/scan/api/report-card`, { method: 'POST', headers: { origin: 'https://evil.example.net', 'content-type': 'application/json' }, body: JSON.stringify({ url: 'tidy.example.org' }) });
  assert.equal((await shareCard(t.ctx, other)).status, 403);
  await seed(t, CLEAN);
  await t.ctx.db.prepare('UPDATE site_scans SET removed = 1 WHERE domain = ?').bind('tidy.example.org').run();
  assert.equal((await shareCard(t.ctx, post('/scan/api/report-card', 'tidy.example.org'))).status, 410);
});

test('listing: only when the home page links the card; then the card is indexable', async () => {
  const t = await makeTestCtx();
  await seed(t, CLEAN);
  assert.equal((await listCard(t.ctx, post('/scan/api/report-card/list', 'tidy.example.org'))).status, 404, 'listed before it was shared');
  await shareCard(t.ctx, post('/scan/api/report-card', 'tidy.example.org'));
  let home = '<html><body>no badge here <a href="https://scriptsold.com/report/tidy.example.org.evil.net">x</a></body></html>';
  t.ctx.fetch = async (url) => (String(url) === 'https://tidy.example.org/' ? new Response(home, { status: 200 }) : new Response('no', { status: 404 }));
  const no = await (await listCard(t.ctx, post('/scan/api/report-card/list', 'tidy.example.org'))).json();
  assert.equal(no.listed, false);
  assert.equal((await cardPage(t.ctx, get('/report/tidy.example.org'), 'tidy.example.org')).headers.get('x-robots-tag'), 'noindex, nofollow');
  home = `<html><body><footer>${badgeHtml('tidy.example.org', '2026-12-22')}</footer></body></html>`;
  const yes = await (await listCard(t.ctx, post('/scan/api/report-card/list', 'tidy.example.org'))).json();
  assert.equal(yes.listed, true);
  const page = await cardPage(t.ctx, get('/report/tidy.example.org'), 'tidy.example.org');
  assert.equal(page.headers.get('x-robots-tag'), 'all');
  assert.match(await page.text(), /<meta name="robots" content="index, follow">/);
  // a later share keeps the listing
  const again = await (await shareCard(t.ctx, post('/scan/api/report-card', 'tidy.example.org'))).json();
  assert.equal(again.listed, true);
});
