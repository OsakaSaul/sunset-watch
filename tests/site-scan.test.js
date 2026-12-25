// Row 5886: Scriptsold website scan. Pure parts, then the handler and the shareable page on a fake web.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAddress, robotsAllows, readHtml, detectLibraries, detectWordPress, detectHeaders, summariseOsv, siteScan } from '../src/api/site-scan.js';
import { sitePage } from '../src/api/site-page.js';
import { makeTestCtx } from './helpers/ctx.js';

test('addresses: public domains only, no IPs, no odd ports, www folded into the domain', () => {
  assert.equal(checkAddress('Example.COM/path').domain, 'example.com');
  assert.equal(checkAddress('https://www.example.org').domain, 'example.org');
  for (const bad of ['', 'http://127.0.0.1', 'http://[::1]/', 'http://localhost', 'http://intranet', 'http://a.internal', 'ftp://x.com', 'http://x.com:8080', 'http://u:p@x.com', 'http://10.0.0.1']) assert.ok(checkAddress(bad).error, bad);
});

test('robots.txt: our group beats *, longest rule wins, Allow on a tie, wildcards', () => {
  const txt = 'User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.php$\n\nUser-agent: Googlebot\nDisallow: /';
  assert.equal(robotsAllows(txt, '/'), true);
  assert.equal(robotsAllows(txt, '/private/x'), false);
  assert.equal(robotsAllows(txt, '/private/ok/1'), true);
  assert.equal(robotsAllows(txt, '/a.php'), false);
  assert.equal(robotsAllows(txt, '/a.php?x'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\n\nUser-agent: ScriptsoldScan\nAllow: /', '/'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/'), false);
  assert.equal(robotsAllows('', '/anything'), true);
});

test('HTML, libraries, WordPress and headers are read with their evidence', () => {
  const html = `<html ng-version="12.2.0"><head><meta name="generator" content="WordPress 5.8.1">
<script src="/wp-includes/js/jquery/jquery.min.js?ver=3.6.0"></script>
<script src='https://cdn.jsdelivr.net/npm/bootstrap@4.6.0/dist/js/bootstrap.bundle.min.js'></script>
<link rel="stylesheet" href="/wp-content/plugins/contact-form-7/includes/css/styles.css?ver=5.4.2">
<link rel=stylesheet href=/wp-content/themes/twentytwenty/style.css?ver=1.8>
<script src="https://cdnjs.cloudflare.com/ajax/libs/moment.js/2.29.1/moment.min.js"></script></head></html>`;
  const base = new URL('https://shop.example.com/');
  const { assets, generator, ngVersion } = readHtml(html, base);
  assert.equal(generator, 'WordPress 5.8.1');
  assert.equal(ngVersion, '12.2.0');
  assert.equal(assets.length, 5);
  const libs = detectLibraries([...assets.map((url) => ({ kind: 'url', url })), { kind: 'text', url: 'https://shop.example.com/a.js', text: '/*! jQuery UI - v1.12.1 - 2016 */ x' }, { kind: 'text', url: 'https://shop.example.com/r.js', text: 'e({bundleType:0,version:"17.0.2",rendererPackageName:"react-dom"})' }]);
  const got = Object.fromEntries(libs.map((l) => [l.id, l.version]));
  assert.deepEqual(got, { jquery: '3.6.0', bootstrap: '4.6.0', moment: '2.29.1', 'jquery-ui': '1.12.1', react: '17.0.2' });
  assert.match(libs.find((l) => l.id === 'react').evidence[0], /r\.js \(version comment/);
  assert.equal(detectLibraries([{ kind: 'url', url: 'https://x.gov/wp-includes/js/jquery/ui/core.min.js?ver=1.14.2' }])[0].version, '1.14.2');
  const wp = detectWordPress(html, assets, generator);
  assert.equal(wp.core.version, '5.8.1');
  assert.deepEqual(wp.plugins.map((p) => `${p.slug}@${p.version}`), ['contact-form-7@5.4.2']);
  assert.deepEqual(wp.themes, ['twentytwenty']);
  const h = detectHeaders(new Headers({ 'x-powered-by': 'PHP/7.4.33', server: 'nginx/1.18.0', 'cf-ray': 'abc', 'x-vercel-id': 'iad1::x' }));
  assert.deepEqual(h.software.map((s) => `${s.eol}@${s.version}`), ['php@7.4.33', 'nginx@1.18.0']);
  assert.deepEqual(h.cdn.map((c) => c.name), ['Vercel'], 'row 6685: CF-Ray comes from our own fetch, so Cloudflare is never named');
});

test('OSV: the fix version is the lowest that clears every advisory for this package', () => {
  const vulns = [
    { id: 'GHSA-1', aliases: ['CVE-2020-11022'], affected: [{ package: { name: 'jquery' }, ranges: [{ events: [{ introduced: '1.2' }, { fixed: '3.5.0' }] }] }] },
    { id: 'GHSA-2', affected: [{ package: { name: 'jquery' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '3.4.0' }] }] }] },
    { id: 'GHSA-3', affected: [{ package: { name: 'other' }, ranges: [{ events: [{ fixed: '9.0.0' }] }] }] },
  ];
  const s = summariseOsv(vulns, 'jquery', '1.12.4');
  assert.equal(s.count, 3);
  assert.deepEqual(s.ids, ['CVE-2020-11022', 'GHSA-2', 'GHSA-3']);
  assert.equal(s.fixVersion, '3.5.0');
});

const ORIGIN = 'https://scriptsold.com';
function fakeWeb(pages) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push(String(url));
    const u = String(url);
    if (u === 'https://api.osv.dev/v1/query') {
      const b = JSON.parse(init.body);
      return new Response(JSON.stringify(b.package.name === 'jquery' && b.version === '1.12.4' ? { vulns: [{ id: 'GHSA-x', affected: [{ package: { name: 'jquery' }, ranges: [{ events: [{ fixed: '3.5.0' }] }] }] }] } : {}), { status: 200 });
    }
    const p = pages[u];
    if (!p) return new Response('no', { status: 404 });
    return new Response(typeof p.body === 'string' ? p.body : JSON.stringify(p.body), { status: p.status || 200, headers: p.headers || {} });
  };
  return { fetch, calls };
}
const post = (url, ip = '1.2.3.4') => new Request(`${ORIGIN}/scan/api/site`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ url }) });
const PAGES = {
  'https://old.example.com/robots.txt': { body: 'User-agent: *\nDisallow: /admin/\n' },
  'https://old.example.com/': { body: '<script src="/js/jquery-1.12.4.min.js"></script><script src="/admin/x.js"></script>', headers: { 'x-powered-by': 'PHP/5.6.40' } },
  'https://old.example.com/js/jquery-1.12.4.min.js': { body: '/*! jQuery v1.12.4 */' },
  'https://endoflife.date/api/jquery.json': { body: [{ cycle: '3', eol: false, latest: '3.7.1' }, { cycle: '1', eol: '2016-01-08', latest: '1.12.4' }] },
  'https://endoflife.date/api/php.json': { body: [{ cycle: '8.4', eol: '2028-12-31', latest: '8.4.1' }, { cycle: '5.6', eol: '2018-12-31', latest: '5.6.40' }] },
  'https://registry.npmjs.org/jquery/latest': { body: { version: '3.7.1' } },
  'https://blocked.example.com/robots.txt': { body: 'User-agent: *\nDisallow: /' },
};

test('scan: reads the page and its own scripts (not robots-blocked ones), labels with sources, stores, limits, serves the page', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb(PAGES);
  t.ctx.fetch = web.fetch;
  const res = await siteScan(t.ctx, post('old.example.com'));
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.page, '/site/old.example.com');
  assert.ok(!web.calls.includes('https://old.example.com/admin/x.js'), 'a robots-blocked script was read');
  const jq = j.result.findings.find((f) => f.id === 'jquery');
  assert.equal(jq.status, 'ended');
  assert.equal(jq.eolDate, '2016-01-08');
  assert.equal(jq.vulns.count, 1);
  assert.equal(jq.fixVersion, '3.5.0');
  assert.ok(jq.sources.some(([u]) => u === 'https://endoflife.date/jquery'));
  assert.equal(j.result.findings.find((f) => f.id === 'php').status, 'ended');

  // the same domain within 24 hours comes from the store and does not count
  const again = await (await siteScan(t.ctx, post('https://www.old.example.com/'))).json();
  assert.equal(again.cached, true);
  // a second new domain from the same network the same day is refused
  const second = await siteScan(t.ctx, post('blocked.example.com'));
  assert.equal(second.status, 429);
  // another network: robots.txt says no
  const robots = await siteScan(t.ctx, post('blocked.example.com', '5.6.7.8'));
  assert.equal(robots.status, 422);
  assert.match((await robots.json()).error, /robots\.txt/);
  // nothing that looks like an address is stored
  const q = await t.ctx.db.prepare('SELECT who FROM scan_quota').all();
  assert.ok(q.results.every((r) => /^[0-9a-f]{64}$/.test(r.who) && !r.who.includes('1.2.3.4')));

  const page = await sitePage(t.ctx, new Request(`${ORIGIN}/site/old.example.com`), 'old.example.com');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
  const html = await page.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /Known vulnerable|Ended/);
  assert.match(html, /Ask us to remove this page/);
  assert.equal((await sitePage(t.ctx, new Request(`${ORIGIN}/site/nope.example`), 'nope.example')).status, 404);
  // removed by the owner: no page, no new scan
  await t.ctx.db.prepare('UPDATE site_scans SET removed = 1 WHERE domain = ?').bind('old.example.com').run();
  assert.equal((await sitePage(t.ctx, new Request(`${ORIGIN}/site/old.example.com`), 'old.example.com')).status, 404);
  assert.equal((await siteScan(t.ctx, post('old.example.com', '9.9.9.9'))).status, 410);
});

test('scan: refuses other origins and private addresses before any fetch', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb({});
  t.ctx.fetch = web.fetch;
  const bad = new Request(`${ORIGIN}/scan/api/site`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"url":"example.com"}' });
  assert.equal((await siteScan(t.ctx, bad)).status, 403);
  assert.equal((await siteScan(t.ctx, post('http://169.254.169.254/latest'))).status, 400);
  assert.equal(web.calls.length, 0);
});
