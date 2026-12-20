// Row 5973: the Chrome extension's lookup. Names and versions in, the website scan's verdicts out; open to any origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libsCheck, readLibs, KNOWN, MAX_LIBS } from '../src/api/libs-check.js';
import { sitePage } from '../src/api/site-page.js';
import { handle } from '../src/worker.js';
import { makeTestCtx } from './helpers/ctx.js';

const PAGES = {
  'https://endoflife.date/api/jquery.json': [{ cycle: '3', eol: false, latest: '3.7.1' }, { cycle: '1', eol: '2016-01-08', latest: '1.12.4' }],
  'https://registry.npmjs.org/jquery/latest': { version: '3.7.1' },
  'https://registry.npmjs.org/lodash/latest': { version: '4.17.21' },
  'https://endoflife.date/api/bootstrap.json': [{ cycle: '5', eol: false, latest: '5.3.3' }, { cycle: '4', eol: '2023-01-01', latest: '4.6.2' }],
  'https://registry.npmjs.org/bootstrap/latest': { version: '5.3.3' },
};
function fakeWeb() {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, body: init.body || null });
    if (u === 'https://api.osv.dev/v1/query') {
      const b = JSON.parse(init.body);
      return new Response(JSON.stringify(b.package.name === 'jquery' && b.version === '1.12.4' ? { vulns: [{ id: 'GHSA-x', aliases: ['CVE-2020-11022'], affected: [{ package: { name: 'jquery' }, ranges: [{ events: [{ fixed: '3.5.0' }] }] }] }] } : {}), { status: 200 });
    }
    if (!(u in PAGES)) return new Response('no', { status: 404 });
    return new Response(JSON.stringify(PAGES[u]), { status: 200 });
  };
  return { fetch, calls };
}
function fakeCache() {
  const m = new Map();
  return { m, match: async (k) => (m.has(k) ? new Response(m.get(k)) : undefined), put: async (k, r) => { m.set(k, await r.text()); } };
}
const req = (body, type = 'application/json', origin = 'chrome-extension://abcdefghijklmnop') => new Request('https://scriptsold.com/scan/api/libs', { method: 'POST', headers: { 'content-type': type, origin }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('only known libraries with plain version numbers pass; extra fields are dropped; at most 15', () => {
  const { libs } = readLibs({ libs: [{ id: 'jQuery', version: '1.12.4', url: 'https://secret.example/page' }, { id: 'jquery', version: '1.12.4' }, { id: 'evil', version: '1' }, { id: 'react', version: '18.2.0; drop' }, { id: 'vue', version: '2.6.14' }], page: 'https://x' });
  assert.deepEqual(libs, [{ id: 'jquery', version: '1.12.4' }, { id: 'vue', version: '2.6.14' }]);
  assert.ok(readLibs({}).error);
  assert.ok(readLibs({ libs: Array.from({ length: MAX_LIBS + 1 }, () => ({ id: 'jquery', version: '1' })) }).error);
  for (const id of ['jquery', 'react', 'angularjs', 'angular', 'wordpress', 'bootstrap']) assert.ok(KNOWN[id], id);
});

test('verdicts match the website scan, with a link; the answer is open to any origin; cached a day per version', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb();
  t.ctx.fetch = web.fetch;
  const cache = fakeCache();
  const res = await libsCheck(t.ctx, req({ libs: [{ id: 'jquery', version: '1.12.4' }, { id: 'bootstrap', version: '4.6.0' }, { id: 'lodash', version: '4.17.21' }] }), { cache });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = await res.json();
  const by = Object.fromEntries(j.results.map((r) => [r.id, r]));
  assert.equal(by.jquery.status, 'ended');
  assert.equal(by.jquery.eolDate, '2016-01-08');
  assert.equal(by.jquery.vulns.count, 1);
  assert.equal(by.jquery.fixVersion, '3.5.0');
  assert.equal(by.jquery.link, 'https://endoflife.date/jquery');
  assert.equal(by.bootstrap.status, 'ended');
  assert.equal(by.lodash.status, 'current');
  assert.equal(by.lodash.link, 'https://www.npmjs.com/package/lodash');
  // nothing about a page or a person goes anywhere: only registry and advisory lookups by name
  // row 6001: plus one read of CISA's KEV list (a fixed public file) when a library has advisories
  for (const c of web.calls) assert.match(c.url, /^https:\/\/(endoflife\.date|registry\.npmjs\.org|api\.osv\.dev|www\.cisa\.gov\/sites\/default\/files\/feeds\/known_exploited_vulnerabilities\.json$)/);
  await t.flush();
  assert.equal(cache.m.size, 3);
  const before = web.calls.length;
  const again = await (await libsCheck(t.ctx, req({ libs: [{ id: 'jquery', version: '1.12.4' }] }), { cache })).json();
  assert.equal(again.results[0].status, 'ended');
  assert.equal(web.calls.length, before, 'served from the day cache');
});

test('preflight, bad bodies, and the route through the Worker', async () => {
  const t = await makeTestCtx();
  t.ctx.fetch = fakeWeb().fetch;
  const pre = await libsCheck(t.ctx, new Request('https://scriptsold.com/scan/api/libs', { method: 'OPTIONS', headers: { origin: 'chrome-extension://x', 'access-control-request-method': 'POST' } }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.equal((await libsCheck(t.ctx, req('{nope'), { cache: null })).status, 400);
  assert.equal((await libsCheck(t.ctx, req({ libs: [] }, 'application/x-www-form-urlencoded'), { cache: null })).status, 415);
  const bad = await libsCheck(t.ctx, req({ nothing: 1 }), { cache: null });
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get('access-control-allow-origin'), '*');
  const viaWorker = await handle(t.ctx, req({ libs: [{ id: 'lodash', version: '4.17.21' }] }));
  assert.equal(viaWorker.status, 200);
  assert.equal((await handle(t.ctx, new Request('https://scriptsold.com/scan/api/libs', { method: 'OPTIONS' }))).status, 204);
});

test('/site/<domain> with no scan yet offers one (the extension links there); /scan/?site= runs it', async () => {
  const t = await makeTestCtx();
  const page = await sitePage(t.ctx, new Request('https://scriptsold.com/site/ritekit.com'), 'ritekit.com');
  assert.equal(page.status, 404);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  assert.match(html, /No scan for ritekit\.com yet/);
  assert.match(html, /href="\/scan\/\?site=ritekit\.com"/);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../public/scan/scan.js', import.meta.url), 'utf8'), /get\('site'\)/);
});

test('scriptsold.com/privacy serves the privacy page with its links on watch.scriptsold.com; watch is unchanged', async () => {
  const t = await makeTestCtx();
  const page = '<html><head><link rel="stylesheet" href="/styles.css"><link rel="canonical" href="https://watch.scriptsold.com/privacy"></head><body><a href="/manage">Your list</a><a href="//cdn.example/x">x</a><h2 id="extension">The Scriptsold Chrome extension</h2></body></html>';
  const seen = [];
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (r) => { seen.push(new URL(r.url).host + new URL(r.url).pathname); return new Response(page, { status: 200, headers: { 'content-type': 'text/html', 'content-length': String(page.length) } }); } } };
  const r = await handle(t.ctx, new Request('https://scriptsold.com/privacy'));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /href="https:\/\/watch\.scriptsold\.com\/styles\.css"/);
  assert.match(html, /href="https:\/\/watch\.scriptsold\.com\/manage"/);
  assert.match(html, /href="\/\/cdn\.example\/x"/);
  assert.match(html, /id="extension"/);
  const w = await handle(t.ctx, new Request('https://watch.scriptsold.com/privacy'));
  assert.equal(await w.text(), page);
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /pattern = "scriptsold\.com\/privacy"/);
  assert.match(/run_worker_first = \[([^\]]*)\]/.exec(toml)[1], /"\/privacy"/);
});
