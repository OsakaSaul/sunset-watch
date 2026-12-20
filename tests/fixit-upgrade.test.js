// Row 6041: Fix-it upgrade pull requests (runtimes past end of life, retired runner images, one package at a time), their
// upgrade estimate, and the repair loop with its hard limit of 2 follow-up commits. GitHub, endoflife.date, the registries
// and OSV.dev are stubs: no test reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { REGISTRY } from '../src/generated/registry.js';
import { BRANCH_PREFIX as FIXIT_PREFIX } from '../src/lib/fixit.js';
import { BRANCH_PREFIX, pinsIn, findPins, planRuntimeUpgrade, planRunnerUpgrade, planPackageUpgrade, pickPackageTarget, candidates, upgradePrText, planEstimate, withoutWorkflowFiles } from '../src/lib/fixit-upgrade.js';
import { diagnose, repairStep, repoPath, failureLines, errorSignature, MAX_REPAIRS } from '../src/lib/fixit-repair.js';
import { guardWrite } from '../src/lib/fixit-github.js';
import { fixitJobFor, runFixit } from '../src/api/fixit.js';
import { upgradeLine } from '../src/lib/successor.js';
import { estimateRuntime, estimatePackage, estimateLine } from '../public/scan/estimate.js';
import { upgradePreview } from '../cli/scriptsold.js';
import { makeTestCtx } from './helpers/ctx.js';

const TODAY = '2026-12-20';
const FULL = 'OsakaSaul/eol-runtime-test';
const SHA = 'a'.repeat(40);
const BASE_SHA = 'b'.repeat(40);
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const ON = { FIXIT_ENABLED: '1', FIXIT_APP_ID: '424242', FIXIT_APP_PRIVATE_KEY: privateKey, FIXIT_APP_WEBHOOK_SECRET: 'test-not-real', FIXIT_APP_SLUG: 'scriptsold-fix-it' };

// endoflife.date's answers, cut down (the fields the code reads).
const PY_CYCLES = [
  { cycle: '3.14', releaseDate: '2025-10-07', eol: '2030-10-31', latest: '3.14.2' },
  { cycle: '3.13', releaseDate: '2024-10-07', eol: '2029-10-31', latest: '3.13.9' },
  { cycle: '3.12', releaseDate: '2023-10-02', eol: '2028-10-31', latest: '3.12.12' },
  { cycle: '3.11', releaseDate: '2022-10-24', eol: '2027-10-31', latest: '3.11.14' },
  { cycle: '3.10', releaseDate: '2021-10-04', eol: '2026-10-31', latest: '3.10.19' },
  { cycle: '3.9', releaseDate: '2020-10-05', eol: '2025-10-31', latest: '3.9.25' },
  { cycle: '3.8', releaseDate: '2019-10-14', eol: '2024-10-07', latest: '3.8.20' },
];
const NODE_CYCLES = [
  { cycle: '25', releaseDate: '2025-10-15', eol: '2026-06-01', lts: false },
  { cycle: '24', releaseDate: '2025-05-06', eol: '2028-04-30', lts: '2025-10-28' },
  { cycle: '22', releaseDate: '2024-04-24', eol: '2027-04-30', lts: '2024-10-29' },
  { cycle: '20', releaseDate: '2023-04-18', eol: '2026-04-30', lts: '2023-10-24' },
  { cycle: '16', releaseDate: '2021-04-20', eol: '2023-09-11', lts: '2021-10-26' },
];

const APP_PY = `import os
from collections import Mapping, OrderedDict
from distutils.version import LooseVersion


def ok(x):
    return isinstance(x, Mapping)
`;
const WORKFLOW = `name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-20.04
    strategy:
      matrix:
        python-version: ['3.8', '3.9']
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: \${{ matrix.python-version }}
      - run: python -m pytest
`;
const DOCKER = 'FROM python:3.8-slim-buster AS app\nCOPY . /app\n';

test('the branch prefix is the one Fix-it guards', () => assert.equal(BRANCH_PREFIX, FIXIT_PREFIX));

test('upgrade line: the LOWEST release line supported for 6+ more months, LTS where the product has LTS', () => {
  assert.equal(upgradeLine(PY_CYCLES, PY_CYCLES.find((c) => c.cycle === '3.8'), TODAY).cycle, '3.11');   // 3.10 ended 2026-10-31
  // 20 ended, 25 is not LTS; 22 ends 2027-04-30, under 180 days from 2026-12-20, so the next LTS.
  assert.equal(upgradeLine(NODE_CYCLES, NODE_CYCLES.find((c) => c.cycle === '16'), TODAY).cycle, '24');
  assert.equal(upgradeLine(NODE_CYCLES, NODE_CYCLES.find((c) => c.cycle === '16'), '2026-10-01').cycle, '22');
});

test('estimate: size and hours, files touched, breaking changes with release-notes links, upgrade now / can wait', () => {
  const e = estimateRuntime({ product: 'python', version: '3.8', latestCycle: '3.14', target: '3.11', status: 'ended', eol: '2024-10-07', files: ['.github/workflows/ci.yml', 'Dockerfile'] }, TODAY);
  assert.equal(e.verdict, 'Upgrade now');
  assert.equal(e.size, 'medium');   // three minor lines: 1-4 h
  assert.deepEqual(e.files, ['.github/workflows/ci.yml', 'Dockerfile']);
  assert.ok(e.breaking.some((b) => /collections\.abc/.test(b) && /docs\.python\.org\/3\/whatsnew\/3\.10\.html/.test(b)));
  assert.ok(e.breaking.some((b) => /base64/.test(b)));
  assert.ok(!e.breaking.some((b) => /distutils/.test(b)), 'distutils went in 3.12: not crossed going to 3.11');
  assert.ok(e.links.includes('https://docs.python.org/3/whatsnew/3.11.html'));
  const line = estimateLine(e);
  assert.match(line, /^Upgrade now\. Estimated work: (small|medium) \(/);
  assert.match(line, /Files touched: \.github\/workflows\/ci\.yml, Dockerfile\./);
  const soon = estimateRuntime({ product: 'nodejs', version: '22', latestCycle: '24', target: '24', status: 'scheduled', eol: '2027-04-30' }, TODAY);
  assert.equal(soon.verdict, 'Can wait until 2027-04-30');
  const pk = estimatePackage({ status: 'behind', version: '2.0.0', latest: '5.0.1', notes: 'https://github.com/o/r/releases', files: ['package.json'] });
  assert.equal(pk.verdict, 'Can wait');
  assert.equal(pk.effort, 'medium (1-4 h)');
  assert.match(pk.breaking[0], /3 major versions to cross; .*https:\/\/github\.com\/o\/r\/releases/);
  assert.equal(estimatePackage({ status: 'behind', version: '2.0.0', latest: '5.0.1' }).breaking, null, 'no notes page: unknown, never invented');
});

test('pins: .nvmrc, engines, workflow scalars and lists, Dockerfile FROM, pyproject; new lines quoted for YAML', () => {
  assert.equal(pinsIn({ path: '.nvmrc', text: 'v16.20.0\n' }, 'nodejs', '22')[0].text, 'v22');
  assert.equal(pinsIn({ path: '.nvmrc', text: 'lts/gallium\n' }, 'nodejs', '22').length, 0);
  const pj = pinsIn({ path: 'package.json', text: '{\n  "name": "x",\n  "engines": {\n    "node": ">=16"\n  },\n  "dependencies": { "node": "1.0.0" }\n}\n' }, 'nodejs', '22');
  assert.deepEqual(pj.map((p) => p.text), ['    "node": ">=22"']);
  const wf = pinsIn({ path: '.github/workflows/ci.yml', text: WORKFLOW }, 'python', '3.11');
  assert.deepEqual(wf.map((p) => p.text), ["        python-version: ['3.11']"]);
  assert.equal(pinsIn({ path: '.github/workflows/a.yml', text: '      node-version: 16.x\n' }, 'nodejs', '22')[0].text, '      node-version: 22.x');
  assert.equal(pinsIn({ path: '.github/workflows/a.yml', text: '      python-version: 3.8\n' }, 'python', '3.10')[0].text, "      python-version: '3.10'");
  assert.equal(pinsIn({ path: '.github/workflows/a.yml', text: '      node-version: ${{ matrix.node }}\n' }, 'nodejs', '22').length, 0);
  const d = pinsIn({ path: 'Dockerfile', text: DOCKER }, 'python', '3.11')[0];
  assert.equal(d.text, 'FROM python:3.11-slim-bookworm AS app');
  assert.equal(d.variantChanged, true);
  assert.equal(pinsIn({ path: 'pyproject.toml', text: '[project]\nrequires-python = ">=3.8"\n' }, 'python', '3.11')[0].text, 'requires-python = ">=3.11"');
  assert.deepEqual(findPins([{ path: '.python-version', text: '3.8.18\n' }], 'python'), [{ path: '.python-version', line: 1, version: '3.8.18' }]);
});

test('runtime plan: pins move, a known removal is rewritten, one with no rewrite gets a TODO, nothing else changes', () => {
  const plan = planRuntimeUpgrade(
    [{ path: '.github/workflows/ci.yml', text: WORKFLOW }, { path: 'Dockerfile', text: DOCKER }],
    [{ path: 'app.py', text: APP_PY }, { path: 'other.py', text: 'print(1)\n' }],
    { product: 'python', version: '3.8', status: 'ended', eol: '2024-10-07', source: 'https://endoflife.date/python', target: '3.13', targetEol: '2029-10-31' },
  );
  assert.equal(plan.branch, 'scriptsold/fix-runtime-python');
  assert.deepEqual(plan.changes.map((c) => c.path), ['.github/workflows/ci.yml', 'Dockerfile', 'app.py']);
  const app = plan.changes.find((c) => c.path === 'app.py').after;
  assert.match(app, /^from collections import OrderedDict\nfrom collections\.abc import Mapping$/m);
  assert.match(app, /# TODO\(scriptsold\): distutils was removed in Python 3\.12 .*\nfrom distutils\.version import LooseVersion/);
  assert.ok(app.includes('    return isinstance(x, Mapping)'), 'the rest of the file is untouched');
  assert.equal(plan.code.filter((c) => c.how === 'rewritten').length, 1);
  assert.equal(plan.code.filter((c) => c.how === 'todo').length, 1);
  // A second run over the result adds no second TODO.
  const again = planRuntimeUpgrade([{ path: '.python-version', text: '3.8\n' }], [{ path: 'app.py', text: app }], { product: 'python', version: '3.8', status: 'ended', target: '3.13' });
  assert.ok(!again.changes.some((c) => c.path === 'app.py'));
  // The workflow still asks for ubuntu-20.04: that is the runner plan's job, not this one's.
  assert.match(plan.changes[0].after, /runs-on: ubuntu-20\.04/);
});

test('runner plan: retired images move to the one GitHub names; current ones stay', () => {
  const plan = planRunnerUpgrade([{ path: '.github/workflows/ci.yml', text: WORKFLOW }, { path: '.github/workflows/b.yml', text: '    runs-on: ubuntu-latest\n    strategy:\n      matrix:\n        os: [ubuntu-20.04, windows-2022, ubuntu-22.04]\n' }], TODAY);
  assert.deepEqual(plan.changes.map((c) => c.path), ['.github/workflows/ci.yml', '.github/workflows/b.yml']);
  assert.match(plan.changes[0].after, /runs-on: ubuntu-22\.04/);
  assert.match(plan.changes[1].after, /os: \[ubuntu-22\.04, windows-2022\]/);
  assert.equal(planRunnerUpgrade([{ path: '.github/workflows/ci.yml', text: '    runs-on: ubuntu-24.04\n' }], TODAY), null);
});

test('package: lowest release of the newest major that is neither deprecated nor vulnerable; never past a lock file', () => {
  const versions = ['1.0.0', '2.0.0', '3.0.0', '3.0.1', '3.1.0', '3.2.0-beta.1', '3.2.0'];
  assert.deepEqual(pickPackageTarget(versions, { current: '1.0.0' }), { version: '3.0.0' });
  assert.deepEqual(pickPackageTarget(versions, { current: '1.0.0', vulnerable: new Set(['3.0.0']), deprecated: new Set(['3.0.1']) }), { version: '3.1.0' });
  assert.equal(pickPackageTarget(versions, { current: '3.2.0' }), null);
  assert.deepEqual(candidates(versions, '1.0.0', 2), ['3.0.0', '3.0.1']);
  const files = [{ path: 'requirements.txt', text: 'flask==1.1.4  # web\nrequests>=2\n' }];
  const plan = planPackageUpgrade(files, ['requirements.txt'], { eco: 'pypi', name: 'flask', version: '1.1.4', target: '3.0.0' });
  assert.equal(plan.changes[0].after, 'flask==3.0.0  # web\nrequests>=2\n');
  assert.match(planPackageUpgrade(files, ['requirements.txt', 'poetry.lock'], { eco: 'pypi', name: 'flask', version: '1.1.4', target: '3.0.0' }).refused, /lock file/);
  const pj = planPackageUpgrade([{ path: 'package.json', text: '{\n  "dependencies": {\n    "left-pad": "^1.1.0"\n  }\n}\n' }], ['package.json'], { eco: 'npm', name: 'left-pad', version: '1.1.0', target: '1.3.0' });
  assert.match(pj.changes[0].after, /"left-pad": "\^1\.3\.0"/);
});

test('pull request body: why (end-of-life date + source), what changed, the estimate, the repair rule, never merged', () => {
  const plan = planRuntimeUpgrade([{ path: '.github/workflows/ci.yml', text: WORKFLOW }], [{ path: 'app.py', text: APP_PY }], { product: 'python', version: '3.8', status: 'ended', eol: '2024-10-07', source: 'https://endoflife.date/python', target: '3.11', targetEol: '2027-10-31' });
  const { title, body, estimate } = upgradePrText(plan, { todayIso: TODAY });
  assert.equal(title, 'Upgrade Python 3.8 to 3.11 (past end of life)');
  assert.match(body, /Python 3\.8 reached end of life on 2024-10-07: it gets no more security fixes\. Source: https:\/\/endoflife\.date\/python/);
  assert.match(body, /lowest release line that is still supported for at least 6 more months \(until 2027-10-31\)/);
  assert.match(body, /`\.github\/workflows\/ci\.yml` line 8: 3\.8 to 3\.11/);
  assert.match(body, /## Upgrade estimate\n\*\*Upgrade now\.\*\* Estimated work: (small|medium|large) \(/);
  assert.match(body, /Files touched: \.github\/workflows\/ci\.yml, app\.py/);
  assert.match(body, /collections\.abc\) \(Python 3\.10: https:\/\/docs\.python\.org\/3\/whatsnew\/3\.10\.html\)/);
  assert.match(body, /at most 2 follow-up commits/);
  assert.match(body, /never merges and never pushes to your default branch/);
  assert.ok(!/claude|gpt|openai|anthropic|\$\d/i.test(body), 'no model names, no prices');
  assert.deepEqual(estimate.files, ['.github/workflows/ci.yml', 'app.py']);
  assert.equal(planEstimate(plan, TODAY).verdict, 'Upgrade now');
});

test('repair diagnosis: only errors with one deterministic fix; anything else is left for a person', () => {
  const tb = 'Traceback (most recent call last):\n  File "/home/runner/work/eol-runtime-test/eol-runtime-test/src/util.py", line 3, in <module>\n    from collections import Iterable\nImportError: cannot import name \'Iterable\' from \'collections\' (/opt/hostedtoolcache/Python/3.11.9/x64/lib/python3.11/collections/__init__.py)';
  const d = diagnose(tb);
  assert.equal(d.rule, 'collections-abc');
  assert.deepEqual(d.paths, ['src/util.py']);
  assert.equal(d.apply('src/util.py', 'from collections import Iterable\n'), 'from collections.abc import Iterable\n');
  // The attribute form: collections.abc is imported as well, since "import collections" alone does not load it.
  assert.equal(d.apply('src/util.py', 'import collections\n\nx = collections.Callable\n'), 'import collections\nimport collections.abc\n\nx = collections.abc.Callable\n');
  const dist = diagnose("ModuleNotFoundError: No module named 'distutils'", { paths: ['requirements.txt'] });
  assert.equal(dist.apply('requirements.txt', 'flask==3.0.0\n'), 'flask==3.0.0\nsetuptools  # Scriptsold Fix-it: provides distutils on Python 3.12+\n');
  assert.equal(dist.apply('requirements.txt', 'setuptools>=70\n'), null);
  const eng = diagnose('error some-pkg@5.0.0: The engine "node" is incompatible with this module. Expected version ">=20". Got "18.20.0"', { pinPaths: ['.nvmrc'] });
  assert.equal(eng.apply('.nvmrc', '18\n'), '20\n');
  assert.equal(diagnose('npm ERR! `npm ci` can only install packages when your package.json and package-lock.json are in sync'), null);
  assert.equal(diagnose('AssertionError: expected 2 to equal 3'), null);
  assert.equal(repoPath('/home/runner/work/r/r/a/b.py'), 'a/b.py');
  assert.match(failureLines('2026-12-20T01:02:03.000Z Error: token ghp_abcdefghijklmnopqrstuvwxyz123456 refused'), /ghp_<redacted>/);
});

// GitHub for the repair loop: check runs per commit, one job log, the files on the branch, and the writes it allows.
function fakeChecks(ctx, { head = 'failure', base = 'success', log = '', files = {} } = {}) {
  const seen = { writes: [], heads: [] };
  let commit = 0;
  const conclusionFor = (sha) => (sha === BASE_SHA ? base : typeof head === 'function' ? head(sha) : head);
  ctx.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const ok = (data, status = 200) => new Response(JSON.stringify(data), { status });
    const r = `/repos/${FULL}`;
    if (method === 'POST' && u.pathname === '/app/installations/7/access_tokens') return ok({ token: 'ghs_test', permissions: { contents: 'write', pull_requests: 'write' } }, 201);
    if (method === 'GET' && u.pathname === r) return ok({ default_branch: 'main' });
    const cr = new RegExp(`^${r}/commits/([0-9a-f]{40})/check-runs$`).exec(u.pathname);
    if (cr) return ok({ check_runs: [{ id: 555, name: 'test', status: 'completed', conclusion: conclusionFor(cr[1]), html_url: 'https://github.com/x/y/runs/555' }] });
    if (u.pathname === `${r}/actions/jobs/555/logs`) return new Response(log, { status: 200 });
    if (u.pathname.startsWith(`${r}/git/trees/`)) return ok({ tree: Object.keys(files).map((p) => ({ path: p, type: 'blob' })) });
    const c = new RegExp(`^${r}/contents/(.+)$`).exec(u.pathname);
    if (c && method === 'GET') { const p = decodeURIComponent(c[1]); return p in files ? ok({ sha: 'f'.repeat(40), content: Buffer.from(files[p]).toString('base64') }) : new Response('{}', { status: 404 }); }
    if (method !== 'GET') seen.writes.push({ method, path: u.pathname, body });
    if (c && method === 'PUT') { commit += 1; const sha = String(commit).padStart(40, '0'); seen.heads.push(sha); files[decodeURIComponent(c[1])] = Buffer.from(body.content, 'base64').toString(); return ok({ commit: { sha } }); }
    if (method === 'POST' && u.pathname === `${r}/issues/12/comments`) return ok({ id: 1 }, 201);
    return new Response('{}', { status: 404 });
  };
  return seen;
}

async function openRow(db, extra = {}) {
  const now = '2026-12-20T00:00:00.000Z';
  await db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, created_at, updated_at, fixit_enabled) VALUES (1, 'repo', ?, ?, ?, ?, 1)").bind(FULL, FULL, now, now).run();
  await db.prepare('INSERT INTO fixit_prs (repo, api_id, branch, number, state, opened_at, kind, base_sha, head_sha, repairs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(FULL.toLowerCase(), 'runtime-python', 'scriptsold/fix-runtime-python', 12, 'open', now, 'runtime', BASE_SHA, extra.head || SHA, extra.repairs || 0).run();
}
const TB = (file, name) => `Traceback (most recent call last):\n  File "/home/runner/work/x/x/${file}", line 1, in <module>\nImportError: cannot import name '${name}' from 'collections' (/usr/lib/python3.11/collections/__init__.py)`;

test('repair loop: at most 2 follow-up commits, then it stops and says what still fails; never a third', async () => {
  const t = await makeTestCtx({ registry: REGISTRY, env: ON });
  await openRow(t.db);
  // Every run fails with a fixable error in a new file, so a naive loop would go on for ever.
  const files = { 'a.py': 'from collections import Mapping\n', 'b.py': 'from collections import Sequence\n', 'c.py': 'from collections import Callable\n', 'requirements.txt': 'x==1.0.0\n' };
  let n = 0;
  const logs = [TB('a.py', 'Mapping'), TB('b.py', 'Sequence'), TB('c.py', 'Callable')];
  const seen = fakeChecks(t.ctx, { files, log: '' });
  const job = (sha) => ({ kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha });
  const step = async (sha) => {
    const f = t.ctx.fetch;
    t.ctx.fetch = async (url, init) => (String(url).endsWith('/actions/jobs/555/logs') ? new Response(logs[n], { status: 200 }) : f(url, init));
    const r = await runFixit(t.ctx, job(sha));
    t.ctx.fetch = f;
    n += 1;
    return r;
  };
  const r1 = await step(SHA);
  assert.equal(r1.state, 'repaired', JSON.stringify(r1));
  assert.equal(files['a.py'], 'from collections.abc import Mapping\n');
  // An event for an older commit of the branch is ignored.
  assert.equal((await runFixit(t.ctx, job(SHA))).state, 'none');
  const r2 = await step(seen.heads[0]);
  assert.equal(r2.state, 'repaired');
  assert.equal(r2.repairs, 2);
  const r3 = await step(seen.heads[1]);
  assert.equal(r3.state, 'stopped');
  assert.match(r3.why, /2 follow-up commits were made, the most it ever makes/);
  assert.equal(files['c.py'], 'from collections import Callable\n', 'no third fix');
  const puts = seen.writes.filter((w) => w.method === 'PUT');
  assert.equal(puts.length, MAX_REPAIRS);
  assert.ok(puts.every((w) => w.body.branch === 'scriptsold/fix-runtime-python'));
  assert.match(puts[1].body.message, /^Scriptsold Fix-it: follow-up 2 of 2: /);
  const comments = seen.writes.filter((w) => w.method === 'POST');
  assert.equal(comments.length, 1);
  assert.match(comments[0].body.body, /Still failing: "test"/);
  assert.match(comments[0].body.body, /pushes nothing more to this branch/);
  // After the last word: nothing, even for the newest commit.
  assert.equal((await runFixit(t.ctx, job(seen.heads[1]))).state, 'none');
  assert.equal(seen.writes.length, 3);
  const row = await t.db.prepare('SELECT repairs, repair_note FROM fixit_prs').first();
  assert.deepEqual({ ...row }, { repairs: 2, repair_note: 'stopped' });
});

test('repair loop: failing the same way on the default branch is not this change; failing another way there is', async () => {
  const t = await makeTestCtx({ registry: REGISTRY, env: ON });
  await openRow(t.db);
  const seen = fakeChecks(t.ctx, { base: 'failure', log: TB('a.py', 'Mapping'), files: { 'a.py': 'from collections import Mapping\n' } });
  const r = await runFixit(t.ctx, { kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha: SHA });
  assert.equal(r.state, 'base-fails');
  assert.deepEqual(seen.writes.map((w) => w.method), ['POST']);
  assert.match(seen.writes[0].body.body, /failed the same way .* not from this change/);
  // The live case (row 6041 test repository): the default branch fails because the runner no longer has Python 3.8;
  // the pull request fails on a removed import. That one is the change's, and is repaired.
  const u = await makeTestCtx({ registry: REGISTRY, env: ON });
  await openRow(u.db);
  const files = { 'a.py': 'from collections import Mapping\n' };
  const s2 = fakeChecks(u.ctx, { base: 'failure', files });
  const f = u.ctx.fetch;
  u.ctx.fetch = async (url, init) => {
    if (String(url).endsWith('/actions/jobs/555/logs')) return new Response(/check-runs/.test(String(lastRuns)) && lastBase ? BASE_LOG : TB('a.py', 'Mapping'));
    if (/check-runs/.test(String(url))) { lastRuns = url; lastBase = String(url).includes(BASE_SHA); }
    return f(url, init);
  };
  let lastRuns = '';
  let lastBase = false;
  const r2 = await runFixit(u.ctx, { kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha: SHA });
  assert.equal(r2.state, 'repaired', JSON.stringify(r2));
  assert.equal(files['a.py'], 'from collections.abc import Mapping\n');
  assert.deepEqual(s2.writes.map((w) => w.method), ['PUT']);
});
const BASE_LOG = "test\tRun actions/setup-python@v5\t2026-12-20T07:03:39.4469854Z ##[error]The version '3.8' with architecture 'x64' was not found for Ubuntu 26.04.\n";

test('error signature: the same failure on two commits matches; another failure does not', () => {
  // The job-logs API format: one timestamp, then the line.
  const a = '2026-12-20T07:04:13.18Z   File "/home/runner/work/r/r/dist/compat.py", line 5, in f\n2026-12-20T07:04:13.18Z AttributeError: module \'collections\' has no attribute \'Callable\'\n2026-12-20T07:04:13.19Z ##[error]Process completed with exit code 1.';
  assert.equal(errorSignature(a), "AttributeError: module 'collections' has no attribute 'Callable'");
  assert.equal(errorSignature(a.replace(/07:04/g, '09:00')), errorSignature(a));
  assert.notEqual(errorSignature(BASE_LOG), errorSignature(a));
});

test('repair loop: green after a follow-up says so once; an unknown error stops at once', async () => {
  const t = await makeTestCtx({ registry: REGISTRY, env: ON });
  await openRow(t.db, { repairs: 1 });
  const seen = fakeChecks(t.ctx, { head: 'success' });
  assert.equal((await runFixit(t.ctx, { kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha: SHA })).state, 'green');
  assert.match(seen.writes[0].body.body, /pass after 1 follow-up commit/);
  const u = await makeTestCtx({ registry: REGISTRY, env: ON });
  await openRow(u.db);
  const s2 = fakeChecks(u.ctx, { log: 'AssertionError: expected 2 to equal 3' });
  const r = await runFixit(u.ctx, { kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha: SHA });
  assert.equal(r.state, 'stopped');
  assert.match(r.why, /not one it knows a fix for/);
  assert.deepEqual(s2.writes.map((w) => w.method), ['POST']);
});

test('guard: a comment only on the Fix-it pull request itself; the webhook maps check_suite on Fix-it branches only', () => {
  const g = { full: FULL, branch: 'scriptsold/fix-runtime-python', base: 'main', pr: 12 };
  assert.doesNotThrow(() => guardWrite('POST', `/repos/${FULL}/issues/12/comments`, { body: 'x' }, g));
  assert.throws(() => guardWrite('POST', `/repos/${FULL}/issues/13/comments`, { body: 'x' }, g));
  assert.throws(() => guardWrite('POST', `/repos/${FULL}/issues/12/comments`, { body: 'x' }, { ...g, pr: null }));
  assert.throws(() => guardWrite('POST', `/repos/${FULL}/issues/12/comments`, { body: 'x', state: 'closed' }, g));
  assert.throws(() => guardWrite('PUT', `/repos/${FULL}/contents/a.py`, { branch: 'main' }, g));
  const ev = (branch) => ({ action: 'completed', check_suite: { head_branch: branch, head_sha: SHA }, repository: { full_name: FULL, default_branch: 'main' }, installation: { id: 7 } });
  assert.deepEqual(fixitJobFor('check_suite', ev('scriptsold/fix-runtime-python')), { kind: 'checks', full: FULL, installation: 7, branch: 'scriptsold/fix-runtime-python', sha: SHA });
  assert.equal(fixitJobFor('check_suite', ev('main')), null);
});

test('a push in a repository pinned to an ended runtime opens ONE upgrade pull request (and only writes the branch, files, PR)', async () => {
  const t = await makeTestCtx({ registry: REGISTRY, env: ON });
  const iso = new Date(t.ctx.now()).toISOString();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, created_at, updated_at, fixit_enabled) VALUES (1, 'repo', ?, ?, ?, ?, 1)").bind(FULL, FULL, iso, iso).run();
  const files = { '.github/workflows/ci.yml': WORKFLOW.replace('runs-on: ubuntu-20.04', 'runs-on: ubuntu-24.04'), 'app.py': APP_PY, 'README.md': '# x\n' };
  const writes = [];
  t.ctx.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const ok = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.host === 'endoflife.date') return ok(u.pathname.includes('python') ? PY_CYCLES : []);
    assert.equal(u.host, 'api.github.com', String(url));
    const r = `/repos/${FULL}`;
    if (method === 'POST' && u.pathname === '/app/installations/7/access_tokens') return ok({ token: 'ghs_test', permissions: { contents: 'write', pull_requests: 'write' } }, 201);
    if (method === 'GET' && u.pathname === r) return ok({ default_branch: 'main', archived: false });
    if (u.pathname.startsWith(`${r}/git/trees/`)) return ok({ tree: Object.keys(files).map((p) => ({ path: p, type: 'blob' })) });
    if (method === 'GET' && u.pathname === `${r}/pulls`) return ok([]);
    if (method === 'GET' && u.pathname === `${r}/git/ref/heads/main`) return ok({ object: { sha: BASE_SHA } });
    const c = new RegExp(`^${r}/contents/(.+)$`).exec(u.pathname);
    if (c && method === 'GET') { const p = decodeURIComponent(c[1]); if (!(p in files)) return new Response('{}', { status: 404 }); return (init.headers?.accept || '').includes('raw') ? new Response(files[p]) : ok({ sha: 'e'.repeat(40) }); }
    if (method !== 'GET') writes.push({ method, path: u.pathname, body });
    if (method === 'POST' && u.pathname === `${r}/git/refs`) return ok({}, 201);
    if (c && method === 'PUT') return ok({ commit: { sha: '9'.repeat(40) } });
    if (method === 'POST' && u.pathname === `${r}/pulls`) return ok({ number: 12, html_url: `https://github.com/${FULL}/pull/12` }, 201);
    return new Response('{}', { status: 404 });
  };
  const r = await runFixit(t.ctx, { kind: 'push', full: FULL, installation: 7, sha: SHA, files: ['README.md'] });
  assert.equal(r.opened, true, JSON.stringify(r));
  assert.equal(r.upgrade, 'runtime-python');
  // Row 6056: no write under .github/workflows/ (no Workflows permission); the PR lists that line for the owner.
  assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), [`POST /repos/${FULL}/git/refs`, `PUT /repos/${FULL}/contents/app.py`, `POST /repos/${FULL}/pulls`]);
  assert.equal(writes[0].body.ref, 'refs/heads/scriptsold/fix-runtime-python');
  assert.match(writes[2].body.title, /^Upgrade Python 3\.8 to 3\.11/);
  assert.match(writes[2].body.body, /## Upgrade estimate/);
  assert.match(writes[2].body.body, /## Before you merge: 1 line in your workflow files[\s\S]*`\.github\/workflows\/ci\.yml` line \d+: 3\.8 to 3\.11/);
  const row = await t.db.prepare('SELECT kind, base_sha, head_sha, repairs FROM fixit_prs').first();
  assert.deepEqual({ ...row }, { kind: 'runtime', base_sha: BASE_SHA, head_sha: '9'.repeat(40), repairs: 0 });
});

test('CLI --fix: the same upgrade edits as a preview, with the estimate', () => {
  const ups = upgradePreview({ runtimes: [{ product: 'python', version: '3.8', status: 'ended', eol: '2024-10-07', url: 'https://endoflife.date/python', upgrade: { cycle: '3.11', eol: '2027-10-31' } }] }, [{ path: '.github/workflows/ci.yml', text: WORKFLOW }], [{ path: 'app.py', text: APP_PY }], TODAY);
  assert.equal(ups.length, 2);   // the runtime, and the retired runner image
  assert.equal(ups[0].title, 'Python 3.8 to 3.11');
  assert.match(ups[0].estimate, /^Upgrade now\. Estimated work:/);
  assert.ok(ups[0].diffs.some((d) => d.file === 'app.py' && /\+from collections\.abc import Mapping/.test(d.diff)));
  assert.equal(ups[0].todo, 0);   // distutils is not crossed going to 3.11
  assert.equal(ups[1].title, 'retired GitHub runner images');
});

// Row 6056: an App without the Workflows permission cannot write .github/workflows/; those edits go to the owner.
test('withoutWorkflowFiles: workflow edits leave the commits and are listed for the owner', () => {
  const pinFiles = [
    { path: '.python-version', text: '3.8\n' },
    { path: '.github/workflows/ci.yml', text: "jobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-python@v5\n        with:\n          python-version: '3.8'\n" },
  ];
  const plan = planRuntimeUpgrade(pinFiles, [], { product: 'python', version: '3.8', status: 'ended', eol: '2024-10-07', source: 'https://endoflife.date/python', target: '3.11', targetEol: '2027-10-31' });
  assert.ok(plan.changes.some((c) => c.path === '.github/workflows/ci.yml'));
  const p = withoutWorkflowFiles(plan);
  assert.deepEqual(p.changes.map((c) => c.path), ['.python-version']);
  assert.ok(p.pins.every((x) => !x.path.startsWith('.github/workflows/')));
  assert.deepEqual(p.ownerEdits, [{ path: '.github/workflows/ci.yml', line: 7, from: '3.8', to: '3.11' }]);
  const { body } = upgradePrText(p, { todayIso: '2026-12-20' });
  assert.match(body, /## Before you merge: 1 line in your workflow files/);
  assert.match(body, /`\.github\/workflows\/ci\.yml` line 7: 3\.8 to 3\.11/);
  assert.match(body, /`\.python-version` line 1: 3\.8 to 3\.11/);
  // Nothing else to change: no pull request. A plan without workflow files is returned as it is.
  assert.equal(withoutWorkflowFiles({ ...plan, changes: plan.changes.filter((c) => c.path.startsWith('.github/')) }), null);
  assert.equal(withoutWorkflowFiles({ kind: 'runner', changes: [{ path: '.github/workflows/a.yml', lines: [3] }] }), null);
  const plain = { kind: 'package', changes: [{ path: 'package.json', lines: [4] }] };
  assert.equal(withoutWorkflowFiles(plain), plain);
});
