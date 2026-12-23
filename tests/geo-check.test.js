// Row 6460: AI-search readiness. robots.txt per crawler, the checks on a fake site, the free view, the pack files, and
// the scan endpoint (needs a site scan first, kept for 24 hours).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { robotsFor, readPage, pickPages, geoCheck, geoFree, geoFiles, geoBlocks } from '../src/lib/geo-check.js';
import { buildExitPack } from '../src/lib/exit-pack.js';
import { siteScan, siteGeo } from '../src/api/site-scan.js';
import { makeTestCtx } from './helpers/ctx.js';

test('robots.txt per crawler: its own group beats *, and the blocking line is named', () => {
  const txt = 'User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: PerplexityBot\nUser-agent: OAI-SearchBot\nDisallow: /private\n';
  assert.equal(robotsFor(txt, 'GPTBot').allowed, false);
  assert.deepEqual(robotsFor(txt, 'GPTBot').rule, { text: 'Disallow: /', line: 5 });
  assert.equal(robotsFor(txt, 'OAI-SearchBot', '/').allowed, true);
  assert.equal(robotsFor(txt, 'OAI-SearchBot', '/private/x').allowed, false);
  assert.equal(robotsFor(txt, 'ClaudeBot').group, '*');
  assert.equal(robotsFor('', 'ClaudeBot').allowed, true);
});

test('readPage: what a crawler that runs no scripts sees', () => {
  const p = readPage('<html><head><title>Acme &ndash; Widgets</title><link rel="canonical" href="/w"><meta name="description" content="Acme&#x27;s widgets"></head><body><nav><a href="/a">A</a></nav><h1>Widgets</h1><p>We make widgets for small bakeries in Osaka and ship them anywhere in Japan.</p><script>var x = "lots of words here that should not count at all";</script></body></html>', 'https://acme.example/w');
  assert.equal(p.title, 'Acme – Widgets');
  assert.deepEqual(p.h1s, ['Widgets']);
  assert.equal(p.canonical, 'https://acme.example/w');
  assert.equal(p.description, "Acme's widgets");
  assert.ok(p.firstPara.startsWith('We make widgets'));
  assert.ok(!/should not count/.test(p.firstPara));
  assert.ok(p.links.includes('https://acme.example/a'));
});

test('pickPages: same site, not blocked, no files, no admin, shallowest first', () => {
  const got = pickPages(['https://a.example/blog/x/y', 'https://a.example/pricing', 'https://b.example/x', 'https://a.example/logo.png', 'https://a.example/admin/', 'https://a.example/secret/1', 'https://a.example/'], 'https://a.example/', 'User-agent: *\nDisallow: /secret', 5);
  assert.deepEqual(got, ['https://a.example/pricing', 'https://a.example/blog/x/y']);
});

const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const SITE = {
  'https://shop.example/robots.txt': 'User-agent: *\nAllow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://shop.example/sitemap.xml',
  'https://shop.example/sitemap.xml': '<urlset><url><loc>https://shop.example/about</loc><lastmod>2020-01-01</lastmod></url><url><loc>https://shop.example/gone</loc></url><url><loc>https://shop.example/blog/post</loc></url></urlset>',
  'https://shop.example/': `<html><head><title>Shop</title><meta property="og:site_name" content="Shop Co"><meta name="description" content="Shop Co sells tea."></head><body><h1>Tea</h1><h1>More tea</h1><p>${words(120)}</p><a href="https://twitter.com/shopco">x</a></body></html>`,
  'https://shop.example/about': `<html><head><title>Shop</title><link rel="canonical" href="https://other.example/about"></head><body><h1>About</h1><div>${words(150)}</div></body></html>`,
  'https://shop.example/blog/post': `<html><head><title>A post</title><meta property="og:type" content="article"><script type="application/ld+json">{"@type": "BlogPosting", "headline": "x",}</script></head><body><h1>Post</h1><p>${words(320)}</p></body></html>`,
};
function fakeWeb(site, { refuse = [] } = {}) {
  const calls = [];
  return { calls, fetch: async (url, init = {}) => {
    const u = String(url);
    const ua = init.headers?.['user-agent'] || '';
    calls.push(`${u} ${ua.slice(0, 40)}`);
    if (refuse.some((name) => ua.includes(name))) return new Response('<title>Just a moment</title>', { status: 403 });
    const body = site[u];
    if (body === undefined) return new Response('no', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(body, { status: 200, headers: { 'content-type': u.endsWith('.txt') ? 'text/plain' : u.endsWith('.xml') ? 'application/xml' : 'text/html' } });
  } };
}

test('geoCheck on a fake shop: blocked search crawler, firewall, H1, canonical, dead sitemap entry, broken JSON-LD; training block is a choice', async () => {
  const web = fakeWeb(SITE, { refuse: ['PerplexityBot'] });
  const g = await geoCheck({ fetch: web.fetch, now: () => Date.parse('2026-12-23T00:00:00Z') }, 'https://shop.example/');
  const ids = g.findings.map((f) => f.id);
  assert.ok(ids.includes('robots-oai-searchbot'), ids.join());
  assert.ok(!ids.includes('robots-gptbot'), 'a training crawler block is not a failure');
  assert.ok(ids.includes('firewall-perplexitybot'));
  assert.ok(ids.includes('h1'));
  assert.ok(ids.includes('canonical-off'));
  assert.ok(ids.includes('sitemap-dead'));
  assert.ok(ids.includes('sd-broken'));
  assert.ok(ids.includes('identity'));
  assert.ok(ids.includes('titles-dup'));
  assert.equal(g.findings[0].effect, 3, 'most effect first');
  const blocked = g.findings.find((f) => f.id === 'robots-oai-searchbot');
  assert.match(blocked.line, /line 5: Disallow: \//);
  assert.equal(blocked.paste, 'User-agent: OAI-SearchBot\nAllow: /');
  const org = g.findings.find((f) => f.id === 'identity');
  assert.equal(org.suggestion, true);
  assert.match(org.paste, /"name": "Shop Co"/);
  assert.match(org.paste, /twitter\.com\/shopco/);
  assert.ok(g.checks.find((c) => c.id === 'llms').passed, 'llms.txt is optional, never a failure');
  assert.ok(g.checks.find((c) => c.id === 'crawlers-training'));
  assert.ok(!web.calls.some((c) => c.startsWith('https://shop.example/admin')));
  // free view: the count and the top three only
  const free = geoFree(g);
  assert.equal(free.count, g.findings.length);
  assert.equal(free.top.length, 3);
  assert.ok(!('paste' in free.top[0]));
  // pack files and PDF blocks
  const files = geoFiles(g).map((f) => f.name);
  assert.deepEqual(files, ['ai-search-findings.txt', 'ai-search-robots.txt', 'ai-search-organization.html', 'ai-search-first-lines.txt']);
  assert.match(geoFiles(g)[0].data, /No check can make an assistant name your site/);
  assert.ok(geoBlocks(g).some((b) => b.text === 'AI search readiness'));
});

test('robots.txt that refuses our reader: nothing is read', async () => {
  const web = fakeWeb({ 'https://no.example/robots.txt': 'User-agent: *\nDisallow: /' });
  const g = await geoCheck({ fetch: web.fetch, now: () => 0 }, 'https://no.example/');
  assert.equal(g.refused, 'robots');
  assert.equal(web.calls.length, 1);
});

test('the company pack carries the AI-search files, in the manifest and the README', async () => {
  const g = await geoCheck({ fetch: fakeWeb(SITE).fetch, now: () => Date.parse('2026-12-23T00:00:00Z') }, 'https://shop.example/');
  const pack = await buildExitPack({ kind: 'vendor', name: 'Shop', target: 'shop.example' }, { checked_at: '2026-12-23T00:00:00Z', items: [] }, { generatedAt: '2026-12-23T00:00:00Z', audit: { domain: 'shop.example', checked_at: '2026-12-23T00:00:00Z', neglect: [], tools: [], unread: [] }, domain: 'shop.example', geo: g });
  const names = pack.files.map((f) => f.name);
  assert.ok(names.includes('ai-search-findings.txt'));
  assert.ok(pack.manifest.files.some((f) => f.name === 'ai-search-robots.txt'));
  assert.match(pack.files.find((f) => f.name === 'README.txt').data, /ai-search-findings\.txt/);
  const without = await buildExitPack({ kind: 'vendor', name: 'Shop', target: 'shop.example' }, { checked_at: '2026-12-23T00:00:00Z', items: [] }, { generatedAt: '2026-12-23T00:00:00Z', audit: { domain: 'shop.example', checked_at: '2026-12-23T00:00:00Z', neglect: [], tools: [], unread: [] }, domain: 'shop.example' });
  assert.ok(!without.files.some((f) => f.name.startsWith('ai-search')));
});

test('scan endpoint: needs a site scan first, then answers the free view and keeps it a day', async () => {
  const t = await makeTestCtx();
  // the scan refuses reserved names such as .example, so the same fake site under a public-looking name
  const site = Object.fromEntries(Object.entries(SITE).map(([k, v]) => [k.replace('shop.example', 'shoptest.com'), v.split('shop.example').join('shoptest.com')]));
  const web = fakeWeb(site);
  t.ctx.fetch = web.fetch;
  const post = (path, url) => new Request(`https://scriptsold.com${path}`, { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ url }) });
  assert.equal((await siteGeo(t.ctx, post('/scan/api/geo', 'shoptest.com'))).status, 409);
  assert.equal((await siteScan(t.ctx, post('/scan/api/site', 'shoptest.com'))).status, 200);
  const r = await siteGeo(t.ctx, post('/scan/api/geo', 'shoptest.com'));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.pack, '/doomsday/shoptest.com');
  assert.equal(j.geo.top.length, 3);
  const n = web.calls.length;
  const again = await (await siteGeo(t.ctx, post('/scan/api/geo', 'https://www.shoptest.com/'))).json();
  assert.equal(again.cached, true);
  assert.equal(web.calls.length, n, 'a kept result reads nothing again');
});
