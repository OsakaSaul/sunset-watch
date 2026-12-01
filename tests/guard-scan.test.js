import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanText, scanStaged, report, shouldSkip } from '../guard/lib/scan.js';
import { installHook, hookText, MARKER } from '../guard/lib/hook.js';
import { loadData } from '../guard/lib/lookup.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const CLI = join(root, 'guard', 'cli.js').replace(/\\/g, '/');
const data = loadData();
const TODAY = '2026-12-02';
const DEAD_PY = 'import requests\n\ndef enrich(url):\n    return requests.get("https://nubela.co/proxycurl/api/v2/linkedin", params={"url": url})\n';

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'dag-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  return { dir, git, write: (f, t) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); } };
}
const run = (cwd, ...args) => spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });

test('scanText finds a dead call with file, line, service, notice and fix', () => {
  const f = scanText('src/enrich.py', DEAD_PY, data, TODAY);
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].file, f[0].line, f[0].id, f[0].status, f[0].shutdown_date], ['src/enrich.py', 4, 'proxycurl', 'dead', '2025-07-04']);
  assert.match(f[0].notice, /Official notice: https:\/\/nubela\.co\/blog\/goodbye-proxycurl\//);
  assert.ok(f[0].fix.some((l) => l.includes('FoxAPIs POST /v1/enrich_person  https://foxapis.com/api/research/enrich_person/')));
});

test('dependency files report the line of the package; a clean file reports nothing', () => {
  const pj = scanText('package.json', '{\n  "name": "a",\n  "dependencies": {\n    "proxycurl": "^1.0.0",\n    "express": "4"\n  }\n}\n', data, TODAY);
  assert.deepEqual(pj.map((f) => [f.line, f.id]), [[4, 'proxycurl']]);
  const rq = scanText('requirements.txt', 'flask\n# c\nclearbit==0.1\n', data, TODAY);
  assert.deepEqual(rq.map((f) => [f.line, f.id, f.status]), [[3, 'clearbit-enrichment', 'deprecated']]);
  assert.deepEqual(scanText('app.js', 'console.log("hello");\nfetch("https://api.github.com/user");\n', data, TODAY), []);
});

test('a line with the ignore mark is skipped; the next line is not', () => {
  const text = 'a = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")  # dead-api-guard-ignore\nb = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")\n';
  assert.deepEqual(scanText('x.py', text, data, TODAY).map((f) => f.line), [2]);
});

test('names found in notices are caught line by line (a scheduled shutdown is "deprecated")', () => {
  const f = scanText('shop.js', 'const a = 1;\nawait gql(`mutation { scriptTagCreate(input: {}) { id } }`);\n', data, TODAY);
  assert.deepEqual(f.map((x) => [x.line, x.id, x.status]), [[2, 'shopify-script-tags', 'deprecated']]);
});

test('skipped: lock files, minified files, binaries, big files, node_modules, and the registry itself', () => {
  for (const p of ['package-lock.json', 'node_modules/x/index.js', 'dist/app.min.js', 'logo.png', 'data/registry.json', 'public/registry.json', 'src/generated/registry.js']) assert.ok(shouldSkip(p), p);
  assert.ok(!shouldSkip('src/app.js'));
  assert.deepEqual(scanText('a.bin', `\u0000${DEAD_PY}`, data, TODAY), []);
  assert.deepEqual(scanText('big.py', `${DEAD_PY}${'#'.repeat(1100000)}`, data, TODAY), []);
});

test('the report names what it found and the mode; warn-only says the commit goes ahead, strict says it is blocked', () => {
  const found = { findings: scanText('src/enrich.py', DEAD_PY, data, TODAY), scanned: 1 };
  const warn = report(found);
  assert.match(warn, /^dead-api-guard: 1 call to dead or deprecated APIs in 1 file/);
  assert.match(warn, /src\/enrich\.py:4  Proxycurl: DEAD \(ended 2025-07-04\)/);
  assert.match(warn, /Warning only; the commit goes ahead/);
  assert.match(report(found, { strict: true }), /Commit blocked \(--strict\)/);
  assert.match(report({ findings: [], scanned: 3 }), /no calls to dead or deprecated APIs in 3 files/);
});

test('scanStaged reads the STAGED content: a fixed working file with a dead staged version is found, and an unstaged dead file is not', () => {
  const r = repo();
  r.write('src/enrich.py', DEAD_PY);
  r.write('src/clean.py', 'print("ok")\n');
  r.git('add', 'src/enrich.py', 'src/clean.py');
  r.write('src/enrich.py', 'print("fixed in the working tree only")\n'); // not staged
  r.write('src/unstaged.py', DEAD_PY); // never added
  const out = scanStaged({ cwd: r.dir, data, today: TODAY });
  assert.equal(out.staged, 2);
  assert.deepEqual(out.findings.map((f) => `${f.file}:${f.line}:${f.id}`), ['src/enrich.py:4:proxycurl']);
});

test('CLI scan --staged on a repository with one dead call: prints it, warn-only exits 0, --strict exits 1', () => {
  const r = repo();
  r.write('src/enrich.py', DEAD_PY);
  r.git('add', '.');
  const warn = run(r.dir, 'scan', '--staged');
  assert.equal(warn.status, 0);
  assert.equal(warn.stdout, '', 'the report goes to stderr');
  assert.match(warn.stderr, /src\/enrich\.py:4  Proxycurl: DEAD/);
  assert.match(warn.stderr, /Warning only/);
  const strict = run(r.dir, 'scan', '--staged', '--strict');
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /Commit blocked/);
  const clean = repo();
  clean.write('a.js', 'let x = 1;\n');
  clean.git('add', '.');
  const ok = run(clean.dir, 'scan', '--staged', '--strict');
  assert.equal(ok.status, 0);
  assert.match(ok.stderr, /no calls to dead or deprecated APIs in 1 file\./);
});

test('outside a git repository the scan says so, does not crash, and --strict does not pretend all is well', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dag-nogit-'));
  const warn = run(dir, 'scan', '--staged');
  assert.equal(warn.status, 0);
  assert.match(warn.stderr, /could not read the staged files/);
  assert.equal(run(dir, 'scan', '--staged', '--strict').status, 1);
});

test('init installs a hook that runs on commit: warn-only lets the commit through, --strict blocks it', () => {
  for (const strict of [false, true]) {
    const r = repo();
    r.write('src/enrich.py', DEAD_PY);
    const res = run(r.dir, 'init', ...(strict ? ['--strict'] : []), '--command', `node ${CLI}`);
    assert.equal(res.status, 0, res.stderr);
    const hook = join(r.dir, '.git', 'hooks', 'pre-commit');
    assert.ok(existsSync(hook));
    assert.match(readFileSync(hook, 'utf8'), new RegExp(`${MARKER}[\\s\\S]*scan --staged${strict ? ' --strict\\n' : ' \\|\\| true\\n'}`));
    r.git('add', '.');
    const commit = spawnSync('git', ['commit', '-m', 'add enrich'], { cwd: r.dir, encoding: 'utf8' });
    assert.match(commit.stderr, /Proxycurl: DEAD/, 'the hook printed the finding');
    if (strict) {
      assert.notEqual(commit.status, 0, 'strict blocks the commit');
      assert.notEqual(spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: r.dir }).status, 0, 'nothing was committed');
    } else {
      assert.equal(commit.status, 0, 'warn-only lets the commit through');
      assert.match(r.git('log', '--oneline'), /add enrich/);
    }
  }
});

test('init never overwrites a hook it did not write, replaces its own, and honours core.hooksPath', () => {
  const r = repo();
  mkdirSync(join(r.dir, '.git', 'hooks'), { recursive: true });
  const mine = join(r.dir, '.git', 'hooks', 'pre-commit');
  writeFileSync(mine, '#!/bin/sh\necho "someone else"\n');
  const refused = installHook({ cwd: r.dir });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /was not written by dead-api-guard, so it was left alone/);
  assert.match(refused.message, /npx --yes github:OsakaSaul\/sunset-watch scan --staged \|\| true/);
  assert.equal(readFileSync(mine, 'utf8'), '#!/bin/sh\necho "someone else"\n');
  const other = repo();
  assert.equal(installHook({ cwd: other.dir }).ok, true);
  assert.equal(installHook({ cwd: other.dir, strict: true }).ok, true, 'its own hook is replaced');
  assert.match(readFileSync(join(other.dir, '.git', 'hooks', 'pre-commit'), 'utf8'), /--strict/);
  const hp = repo();
  hp.git('config', 'core.hooksPath', '.githooks');
  const res = installHook({ cwd: hp.dir });
  assert.ok(existsSync(join(hp.dir, '.githooks', 'pre-commit')), res.message);
  assert.equal(installHook({ cwd: mkdtempSync(join(tmpdir(), 'dag-none-')) }).ok, false);
  assert.match(hookText({ strict: true }), /^#!\/bin\/sh\n# dead-api-guard hook/);
});

test('the default hook command installs from GitHub, warn-only never blocks (|| true), strict blocks on the scan', () => {
  const warn = hookText();
  assert.match(warn, /\nnpx --yes github:OsakaSaul\/sunset-watch scan --staged \|\| true\n$/);
  const strict = hookText({ strict: true });
  assert.match(strict, /\nnpx --yes github:OsakaSaul\/sunset-watch scan --staged --strict\n$/);
  assert.ok(!strict.includes('|| true'));
});

test('the root package exposes the guard as its bin, so npx github:OsakaSaul/sunset-watch runs it', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.bin, { 'dead-api-guard': 'guard/cli.js' });
  assert.match(readFileSync(join(root, 'guard', 'cli.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.scripts && (pkg.scripts.install || pkg.scripts.preinstall || pkg.scripts.postinstall || pkg.scripts.prepare), undefined, 'nothing runs when it is installed');
});

test('.deadapiguardignore: folders, files, * and ** patterns, comments; the staged scan and a file scan skip what it lists', async () => {
  const { makeIgnore } = await import('../guard/lib/scan-core.js');
  const ig = makeIgnore('# comment\n\ntests/fixtures/\ndocs\n*.md\n/only-root.txt\nsrc/**/legacy/\n');
  for (const p of ['tests/fixtures/a.py', 'tests/fixtures/deep/b.py', 'docs/x.html', 'README.md', 'a/b/NOTES.md', 'only-root.txt', 'src/a/b/legacy/c.js']) assert.ok(ig(p), p);
  for (const p of ['tests/real.py', 'src/app.js', 'sub/only-root.txt', 'docsx/a.js', 'src/legacy-not/c.js', 'fixtures/a.py']) assert.ok(!ig(p), p);
  assert.equal(makeIgnore('')('anything'), false);
  const r = repo();
  r.write('tests/fixtures/old.py', DEAD_PY);
  r.write('src/new.py', DEAD_PY);
  r.write('.deadapiguardignore', 'tests/fixtures/\n');
  r.git('add', '.');
  const out = scanStaged({ cwd: r.dir, data, today: TODAY });
  assert.deepEqual(out.findings.map((f) => f.file), ['src/new.py']);
  const noIgnore = repo();
  noIgnore.write('tests/fixtures/old.py', DEAD_PY);
  noIgnore.git('add', '.');
  assert.equal(scanStaged({ cwd: noIgnore.dir, data, today: TODAY }).findings.length, 1);
});
