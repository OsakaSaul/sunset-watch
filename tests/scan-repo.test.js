// Row 5894: the repository scan. The address parser, which files are read, and /scan/api/vulns (OSV + CISA KEV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepoUrl, pickFiles, blobUrl, treeUrl, shareUrl, projectTarget, readRepo, LIMITS, GITLAB_CODE_FILES } from '../public/scan/repo.js';
import { scanVulns, severityOf, fixedFor } from '../src/api/scan-vulns.js';
import { createLimiter } from '../src/lib/limits.js';
import { handle } from '../src/worker.js';

test('repo address: github forms read, other hosts and bad names refused', () => {
  const gh = (owner, repo, ref = null) => ({ host: 'github', owner, repo, ref });
  assert.deepEqual(parseRepoUrl('https://github.com/twitterdev/search-tweets-python'), gh('twitterdev', 'search-tweets-python'));
  assert.deepEqual(parseRepoUrl('github.com/a/b.git'), gh('a', 'b'));
  assert.deepEqual(parseRepoUrl('git@github.com:a/b.git'), gh('a', 'b'));
  assert.deepEqual(parseRepoUrl('https://github.com/a/b/tree/release/2.x'), gh('a', 'b', 'release/2.x'));
  assert.deepEqual(parseRepoUrl('a/b'), gh('a', 'b'));
  for (const bad of ['', 'https://codeberg.org/a/b', 'https://bitbucket.org/a', 'https://dev.azure.com/o/p', 'https://gitlab.example.com/a/b', 'https://gitlab.com/a', 'gitlab.com/a/..', 'a', 'https://github.com/a', 'a/..', 'a/b c']) assert.equal(parseRepoUrl(bad), null, bad);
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
  // Row 6046: gitlab.com (row 6032's reader) and dev.azure.com are allowed too; Bitbucket is read through our own Worker
  assert.match(ok.headers.get('content-security-policy'), /connect-src 'self' https:\/\/api\.github\.com https:\/\/raw\.githubusercontent\.com https:\/\/gitlab\.com https:\/\/dev\.azure\.com https:\/\/api\.foxapis\.com;/);
  assert.equal((await handle(ctx, new Request('https://scriptsold.com/repo/a'))).status, 404);
  assert.equal((await handle(ctx, new Request('https://scriptsold.com/repo/a/b/c'))).status, 404);
});

// ---- Row 6032: GitLab ----
test('gitlab address: projects, subgroups, branches and ssh form read; links point at gitlab.com', () => {
  const gl = (path, ref = null) => ({ host: 'gitlab', path, owner: path.split('/')[0], repo: path.split('/').pop(), ref });
  assert.deepEqual(parseRepoUrl('https://gitlab.com/gitlab-org/cli'), gl('gitlab-org/cli'));
  assert.deepEqual(parseRepoUrl('gitlab.com/gitlab-org/ci-cd/runner-tools/base.git'), gl('gitlab-org/ci-cd/runner-tools/base'));
  assert.deepEqual(parseRepoUrl('git@gitlab.com:group/sub/proj.git'), gl('group/sub/proj'));
  assert.deepEqual(parseRepoUrl('https://gitlab.com/group/proj/-/tree/release/2.x'), gl('group/proj', 'release/2.x'));
  assert.deepEqual(parseRepoUrl('https://gitlab.com/group/proj/-/blob/main/x.js?ref_type=heads'), gl('group/proj'));
  const r = { ...gl('g/sub/p'), sha: 'abc' };
  assert.equal(blobUrl(r, 'src/my file.js', 12), 'https://gitlab.com/g/sub/p/-/blob/abc/src/my%20file.js#L12');
  assert.equal(treeUrl(r), 'https://gitlab.com/g/sub/p/-/tree/abc');
  assert.equal(shareUrl(r), '/scan/?repo=gitlab.com%2Fg%2Fsub%2Fp');
  assert.equal(projectTarget(r), 'gitlab.com/g/sub/p');
  assert.equal(projectTarget({ host: 'github', owner: 'o', repo: 'r' }), 'o/r');
  assert.equal(shareUrl({ host: 'github', owner: 'o', repo: 'r' }), '/repo/o/r');
});

// A fake gitlab.com API: project, commit, two keyset pages of the file list, raw files.
function fakeGitLab({ visibility = 'public', files = {}, status429 = 0 } = {}) {
  const calls = [];
  let limited = status429;
  const json = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  const paths = Object.keys(files);
  const fetch = async (url) => {
    calls.push(url);
    const u = new URL(url);
    assert.equal(u.origin, 'https://gitlab.com');
    if (limited > 0) { limited -= 1; return new Response('', { status: 429, headers: { 'retry-after': '1' } }); }
    const p = decodeURIComponent(u.pathname);
    if (p === '/api/v4/projects/g/sub/p') return json({ visibility, default_branch: 'main', archived: false, path_with_namespace: 'g/sub/p', last_activity_at: '2026-12-01T00:00:00Z' });
    if (p === '/api/v4/projects/g/sub/p/repository/commits/main') return json({ id: 'f'.repeat(40), committed_date: '2026-12-02T00:00:00Z' });
    if (p === '/api/v4/projects/g/sub/p/repository/tree') {
      const page = u.searchParams.get('page_token') ? 2 : 1;
      const half = Math.ceil(paths.length / 2);
      const list = (page === 1 ? paths.slice(0, half) : paths.slice(half)).map((path) => ({ type: 'blob', path }));
      return json(page === 1 ? [{ type: 'tree', path: 'src' }, ...list] : list, page === 1 ? { link: `<https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/tree?page_token=x&per_page=100&pagination=keyset&recursive=true>; rel="next"` } : {});
    }
    const m = /^\/api\/v4\/projects\/g\/sub\/p\/repository\/files\/(.+)\/raw$/.exec(p);
    if (m && files[m[1]] !== undefined) { assert.equal(u.searchParams.get('ref'), 'f'.repeat(40)); return new Response(files[m[1]], { status: 200 }); }
    return new Response('', { status: 404 });
  };
  return { win: { fetch, setTimeout: (f) => setTimeout(f, 0) }, calls };
}

test('gitlab read: public project read through the API, file list pages followed, big files dropped after reading', async () => {
  const { win, calls } = fakeGitLab({ files: { 'package.json': '{"dependencies":{"request":"2.88.2"}}', 'src/app.js': 'fetch("https://api.example.com")', 'src/big.js': 'x'.repeat(LIMITS.codeBytes + 1), 'README.md': '# no' } });
  const out = await readRepo(win, parseRepoUrl('https://gitlab.com/g/sub/p'));
  assert.equal(out.host, 'gitlab');
  assert.equal(out.path, 'g/sub/p');
  assert.equal(out.sha, 'f'.repeat(40));
  assert.equal(out.pushedAt, '2026-12-02');
  assert.deepEqual(out.manifests.map((f) => f.path), ['package.json']);
  assert.deepEqual(out.code.map((f) => f.path), ['src/app.js']);
  assert.equal(out.skipped.big, 1);
  assert.equal(out.failed, 0);
  assert.ok(calls.some((c) => c.includes('page_token=x')), 'the second page of the file list is read');
  assert.ok(!calls.some((c) => c.includes('README')), 'docs are not read');
});

test('gitlab read: a private project is refused; one rate limit answer is waited out', async () => {
  await assert.rejects(readRepo(fakeGitLab({ visibility: 'private' }).win, parseRepoUrl('gitlab.com/g/sub/p')), /not public/);
  const missing = fakeGitLab();
  await assert.rejects(readRepo(missing.win, parseRepoUrl('gitlab.com/g/none')), /No public project/);
  const slow = fakeGitLab({ status429: 1, files: { 'go.mod': 'module x\n\ngo 1.19\n' } });
  const out = await readRepo(slow.win, parseRepoUrl('gitlab.com/g/sub/p'));
  assert.deepEqual(out.manifests.map((f) => f.path), ['go.mod']);
  assert.ok(GITLAB_CODE_FILES < LIMITS.codeFiles);
});
