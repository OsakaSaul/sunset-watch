// Row 5894: the repository scan. The address parser, which files are read, and /scan/api/vulns (OSV + CISA KEV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepoUrl, pickFiles, blobUrl, LIMITS } from '../public/scan/repo.js';
import { scanVulns, severityOf, fixedFor } from '../src/api/scan-vulns.js';
import { createLimiter } from '../src/lib/limits.js';
import { handle } from '../src/worker.js';

test('repo address: github forms read, other hosts and bad names refused', () => {
  assert.deepEqual(parseRepoUrl('https://github.com/twitterdev/search-tweets-python'), { owner: 'twitterdev', repo: 'search-tweets-python', ref: null });
  assert.deepEqual(parseRepoUrl('github.com/a/b.git'), { owner: 'a', repo: 'b', ref: null });
  assert.deepEqual(parseRepoUrl('git@github.com:a/b.git'), { owner: 'a', repo: 'b', ref: null });
  assert.deepEqual(parseRepoUrl('https://github.com/a/b/tree/release/2.x'), { owner: 'a', repo: 'b', ref: 'release/2.x' });
  assert.deepEqual(parseRepoUrl('a/b'), { owner: 'a', repo: 'b', ref: null });
  for (const bad of ['', 'https://gitlab.com/a/b', 'a', 'https://github.com/a', 'a/..', 'a/b c']) assert.equal(parseRepoUrl(bad), null, bad);
  assert.equal(blobUrl({ owner: 'o', repo: 'r', sha: 'abc' }, 'src/my file.js', 12), 'https://github.com/o/r/blob/abc/src/my%20file.js#L12');
});

test('repo files: code and dependency files read; vendored, minified, docs and big files left out', () => {
  const tree = [
    { type: 'blob', path: 'package.json', size: 900 },
    { type: 'blob', path: 'web/requirements.txt', size: 100 },
    { type: 'blob', path: 'src/app.js', size: 2000 },
    { type: 'blob', path: 'src/app.min.js', size: 2000 },
    { type: 'blob', path: 'README.md', size: 2000 },
    { type: 'blob', path: 'node_modules/x/index.js', size: 10 },
    { type: 'blob', path: 'node_modules/x/package.json', size: 10 },
    { type: 'blob', path: 'big.py', size: LIMITS.codeBytes + 1 },
    { type: 'tree', path: 'src' },
    { type: 'blob', path: 'tools/run.py', size: 50 },
  ];
  const p = pickFiles(tree);
  assert.deepEqual(p.manifests.map((t) => t.path), ['package.json', 'web/requirements.txt']);
  assert.deepEqual(p.code.map((t) => t.path), ['src/app.js', 'tools/run.py']);
  assert.equal(p.skipped.big, 1);
  assert.equal(p.skipped.vendored, 2);
  const many = Array.from({ length: LIMITS.codeFiles + 5 }, (_, i) => ({ type: 'blob', path: `f${i}.js`, size: 1 }));
  const q = pickFiles(many);
  assert.equal(q.code.length, LIMITS.codeFiles);
  assert.equal(q.skipped.over, 5);
});

const ORIGIN = 'https://scriptsold.com';
const post = (body, origin = ORIGIN) => new Request(`${ORIGIN}/scan/api/vulns`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
function ctxWith(osv, kev) {
  const calls = [];
  return {
    calls,
    now: () => Date.parse('2026-12-19T00:00:00Z'),
    vulnLimiter: createLimiter({ max: 100, windowMs: 1000 }),
    fetch: async (url, init = {}) => {
      calls.push({ url, body: init.body });
      if (url === 'https://api.osv.dev/v1/querybatch') return new Response(JSON.stringify(osv.batch(JSON.parse(init.body))), { status: 200 });
      const m = /\/v1\/vulns\/(.+)$/.exec(url);
      if (m && osv.vulns[decodeURIComponent(m[1])]) return new Response(JSON.stringify(osv.vulns[decodeURIComponent(m[1])]), { status: 200 });
      if (url.includes('known_exploited_vulnerabilities')) return kev ? new Response(JSON.stringify(kev), { status: 200 }) : new Response('x', { status: 500 });
      return new Response('nope', { status: 404 });
    },
  };
}

test('vulns: OSV ids per package, CVE alias, severity, fixed version and the KEV flag; only names and versions sent', async () => {
  const osv = {
    batch: (q) => ({ results: q.queries.map((x) => (x.package.name === 'lodash' ? { vulns: [{ id: 'GHSA-p6mc-m468-83gw' }] } : x.package.name === 'org.apache.logging.log4j:log4j-core' ? { vulns: [{ id: 'GHSA-jfh8-c2jp-5v3q' }] } : {})) }),
    vulns: {
      'GHSA-p6mc-m468-83gw': { id: 'GHSA-p6mc-m468-83gw', aliases: ['CVE-2020-8203'], summary: 'Prototype pollution in lodash', published: '2020-07-15T19:15:00Z', database_specific: { severity: 'HIGH' }, affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ events: [{ introduced: '3.7.0' }, { fixed: '4.17.19' }] }] }] },
      'GHSA-jfh8-c2jp-5v3q': { id: 'GHSA-jfh8-c2jp-5v3q', aliases: ['CVE-2021-44228'], summary: 'Remote code injection in Log4j', database_specific: { severity: 'CRITICAL' }, affected: [{ package: { ecosystem: 'Maven', name: 'org.apache.logging.log4j:log4j-core' }, ranges: [{ events: [{ introduced: '2.0' }, { fixed: '2.15.0' }] }] }] },
    },
  };
  const ctx = ctxWith(osv, { vulnerabilities: [{ cveID: 'CVE-2021-44228', dateAdded: '2021-12-10' }] });
  const res = await scanVulns(ctx, post({ packages: [{ eco: 'npm', name: 'lodash', version: '4.17.15' }, { eco: 'maven', name: 'org.apache.logging.log4j:log4j-core', version: '2.14.1' }, { eco: 'pypi', name: 'requests', version: '2.31.0' }] }));
  assert.equal(res.status, 200);
  const j = await res.json();
  const [lo, l4, rq] = j.packages;
  assert.deepEqual({ cve: lo.vulns[0].cve, sev: lo.vulns[0].severity, fixed: lo.vulns[0].fixed, kev: lo.vulns[0].kev, published: lo.vulns[0].published }, { cve: 'CVE-2020-8203', sev: 'high', fixed: '4.17.19', kev: null, published: '2020-07-15' });
  assert.deepEqual(l4.vulns[0].kev, { cve: 'CVE-2021-44228', added: '2021-12-10' });
  assert.equal(l4.vulns[0].fixed, '2.15.0');
  assert.deepEqual(rq.vulns, []);
  const sent = JSON.parse(ctx.calls[0].body);
  assert.deepEqual(Object.keys(sent.queries[0]).sort(), ['package', 'version']);
  assert.equal(sent.queries[1].package.ecosystem, 'Maven');
});

test('vulns: other origin 403, too many 400, bad name 400, OSV down 502, empty list answers without a lookup', async () => {
  const ctx = ctxWith({ batch: () => null, vulns: {} }, null);
  assert.equal((await scanVulns(ctx, post({ packages: [] }, 'https://evil.example'))).status, 403);
  assert.equal((await scanVulns(ctx, post({ packages: Array.from({ length: 101 }, () => ({ eco: 'npm', name: 'a', version: '1' })) }))).status, 400);
  assert.equal((await scanVulns(ctx, post({ packages: [{ eco: 'npm', name: '../x', version: '1' }] }))).status, 400);
  assert.equal((await scanVulns(ctx, post({ packages: [{ eco: 'npm', name: 'a', version: '' }] }))).status, 400);
  assert.equal((await scanVulns(ctx, post({ packages: [{ eco: 'npm', name: 'a', version: '1.0.0' }] }))).status, 502);
  const n = ctx.calls.length;
  assert.equal((await (await scanVulns(ctx, post({ packages: [] }))).json()).packages.length, 0);
  assert.equal(ctx.calls.length, n);
});

test('severity and fixed helpers', () => {
  assert.equal(severityOf({ database_specific: { severity: 'MODERATE' } }), 'medium');
  assert.equal(severityOf({}), null);
  assert.equal(fixedFor({ affected: [{ package: { ecosystem: 'npm', name: 'x' }, ranges: [{ events: [{ fixed: '1.10.0' }, { fixed: '1.9.2' }] }] }] }, 'npm', 'X'), '1.9.2');
});

test('share page /repo/<owner>/<repo>: the Scan page, not indexed, GitHub allowed for reading; other /repo paths 404', async () => {
  const env = { ASSETS: { fetch: async (req) => (new URL(req.url).pathname === '/scan/' ? new Response('<html>scan</html>', { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('nf', { status: 404 })) } };
  const ctx = { env, db: null, now: () => 0, fetch, waitUntil: () => {} };
  const ok = await handle(ctx, new Request('https://scriptsold.com/repo/twitterdev/search-tweets-python'));
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '<html>scan</html>');
  assert.equal(ok.headers.get('x-robots-tag'), 'noindex');
  assert.match(ok.headers.get('content-security-policy'), /connect-src 'self' https:\/\/api\.github\.com https:\/\/raw\.githubusercontent\.com https:\/\/api\.foxapis\.com;/);
  assert.equal((await handle(ctx, new Request('https://scriptsold.com/repo/a'))).status, 404);
  assert.equal((await handle(ctx, new Request('https://scriptsold.com/repo/a/b/c'))).status, 404);
});
