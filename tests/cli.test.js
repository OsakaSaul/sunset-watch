// Row 5906: the scriptsold CLI and the GitHub Action's files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  apiFindings, readManifests, checkJobs, dependencyFindings, failsBuild, sortFindings, sarif, markdownReport, textReport,
  fileRole, makeIgnore, moreLink, COMMENT_MARK,
} from '../cli/core.js';
import { main, parseArgs } from '../cli/scriptsold.js';
import { isCli } from '../src/api/scan-check.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(readFileSync(join(root, 'public', 'registry.json'), 'utf8'));
const PROXYCURL = 'import requests\n\ndef profile(u):\n    return requests.get("https://nubela.co/proxycurl/api/v2/linkedin", params={"url": u}).json()\n';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'scriptsold-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(dir, 'src', 'enrich.py'), PROXYCURL);
  writeFileSync(join(dir, 'node_modules', 'x', 'index.js'), 'fetch("https://nubela.co/proxycurl/api/v2/linkedin")');
  writeFileSync(join(dir, '.nvmrc'), '16\n');
  writeFileSync(join(dir, 'package.json'), '{\n  "name": "t",\n  "dependencies": {\n    "request": "2.88.2"\n  }\n}\n');
  writeFileSync(join(dir, 'README.md'), 'We used to call https://nubela.co/proxycurl/api/v2/linkedin');
  return dir;
}

test('files: code and dependency files read; vendored folders, docs and minified files left out; ignore file', () => {
  assert.equal(fileRole('src/a.py'), 'code');
  assert.equal(fileRole('.nvmrc'), 'manifest');
  assert.equal(fileRole('sub/package.json'), 'manifest');
  assert.equal(fileRole('README.md'), null);
  assert.equal(fileRole('node_modules/x/index.js'), null);
  assert.equal(fileRole('app.min.js'), null);
  const ig = makeIgnore('# fixtures\ntests/fixtures/\n*.gen.js');
  assert.ok(ig('tests/fixtures/a.js') && ig('src/x.gen.js') && !ig('src/x.js'));
});

test('API findings: the call, its file and line, the dated notice and the replacement link', () => {
  const f = apiFindings([{ path: 'src/enrich.py', text: PROXYCURL }], registry, { repo: 'acme/app' });
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].id, f[0].status, f[0].file, f[0].line], ['proxycurl', 'ended', 'src/enrich.py', 4]);
  assert.match(f[0].notice, /^https:\/\//);
  assert.equal(f[0].more, 'https://scriptsold.com/repo/acme/app');
  assert.equal(moreLink(null), 'https://scriptsold.com/scan/');
  assert.equal(moreLink('not a repo'), 'https://scriptsold.com/scan/');
});

test('what goes to the server: names and versions only, 8 at a time, no file names and no code', () => {
  const m = readManifests([{ path: '.nvmrc', text: '16\n' }, { path: 'package.json', text: '{"dependencies":{"request":"2.88.2","left-pad":"1.3.0"}}' }]);
  const jobs = checkJobs(m);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0], { packages: [{ eco: 'npm', name: 'request', version: '2.88.2', exact: true }, { eco: 'npm', name: 'left-pad', version: '1.3.0', exact: true }], runtimes: [{ product: 'nodejs', version: '16' }] });
  assert.ok(!JSON.stringify(jobs).includes('package.json'));
  const many = readManifests([{ path: 'package.json', text: JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}`, '1.0.0'])) }) }]);
  assert.deepEqual(checkJobs(many).map((j) => j.packages.length), [8, 8, 4]);
});

test('dependency findings from the answers, placed on their line; supported and current ones left out', () => {
  const text = '{\n  "dependencies": {\n    "request": "2.88.2",\n    "lodash": "4.17.21"\n  }\n}\n';
  const m = readManifests([{ path: '.nvmrc', text: '16\n' }, { path: 'package.json', text }]);
  const answers = { checked_on: '2026-12-19', runtimes: [{ product: 'nodejs', version: '16', status: 'ended', eol: '2023-09-11', url: 'https://endoflife.date/nodejs' }], packages: [{ eco: 'npm', name: 'request', version: '2.88.2', deprecated: { message: 'request has been deprecated', source: 'https://www.npmjs.com/package/request' } }, { eco: 'npm', name: 'lodash', version: '4.17.21', deprecated: null }] };
  const f = dependencyFindings(m, answers);
  assert.deepEqual(f.map((x) => [x.kind, x.status, x.file, x.line]), [['runtime', 'ended', '.nvmrc', 1], ['package', 'deprecated', 'package.json', 3]]);
});

test('what fails the build: ended always; scheduled within the days; deprecated only when asked', () => {
  const today = '2026-12-19';
  const ended = { status: 'ended' };
  const soon = { status: 'scheduled', date: '2027-01-01' };
  const later = { status: 'scheduled', date: '2027-08-31' };
  const dep = { status: 'deprecated' };
  assert.deepEqual([ended, soon, later, dep].map((f) => failsBuild(f, 'ended', 90, today)), [true, false, false, false]);
  assert.deepEqual([ended, soon, later, dep].map((f) => failsBuild(f, 'scheduled', 90, today)), [true, true, false, false]);
  assert.deepEqual([ended, soon, later, dep].map((f) => failsBuild(f, 'deprecated', 90, today)), [true, true, false, true]);
  assert.equal(failsBuild(later, 'scheduled', 365, today), true);
});

test('SARIF 2.1.0: one rule per API, one result per place, error when it fails the build', () => {
  const f = sortFindings(apiFindings([{ path: 'src/enrich.py', text: PROXYCURL }], registry));
  const s = sarif(f, { failing: new Set(f), todayIso: '2026-12-19' });
  assert.equal(s.version, '2.1.0');
  const run = s.runs[0];
  assert.equal(run.tool.driver.name, 'Scriptsold');
  assert.equal(run.tool.driver.rules[0].id, 'scriptsold/api/proxycurl');
  assert.deepEqual(run.results[0].locations[0].physicalLocation, { artifactLocation: { uri: 'src/enrich.py' }, region: { startLine: 4 } });
  assert.equal(run.results[0].level, 'error');
});

test('PR comment / summary: the hidden mark (one comment, updated), file links, source and replacement', () => {
  const f = apiFindings([{ path: 'src/enrich.py', text: PROXYCURL }], registry, { repo: 'acme/app' });
  const md = markdownReport(f, { failing: new Set(f), todayIso: '2026-12-19', scanned: { code: 1, manifests: 0 }, fileLink: (p, l) => `https://github.com/acme/app/blob/abc/${p}#L${l}`, failOn: 'scheduled', days: 90 });
  assert.ok(md.startsWith(COMMENT_MARK));
  assert.match(md, /\[src\/enrich\.py:4\]\(https:\/\/github\.com\/acme\/app\/blob\/abc\/src\/enrich\.py#L4\)/);
  assert.match(md, /\[options\]\(https:\/\/scriptsold\.com\/repo\/acme\/app\)/);
  assert.match(md, /\[notice, read \d{4}-\d{2}-\d{2}\]\(https:/);
  assert.match(textReport([], { failing: new Set(), todayIso: '2026-12-19', scanned: { code: 3, manifests: 1 } }), /No dead or dying APIs/);
});

test('the command: a folder with a dead API fails (exit 1), JSON and SARIF written, vendored code and docs skipped', async () => {
  const dir = fixture();
  const out = [];
  const sarifFile = join(dir, 'out.sarif');
  const code = await main(['scan', dir, '--offline', '--json', '--sarif', sarifFile, '--repo', 'acme/app'], (s) => out.push(s));
  assert.equal(code, 1);
  const d = JSON.parse(out.join('\n'));
  assert.deepEqual(d.findings.map((f) => `${f.id} ${f.file}:${f.line}`), ['proxycurl src/enrich.py:4']);
  assert.ok(existsSync(sarifFile));
  const clean = mkdtempSync(join(tmpdir(), 'scriptsold-clean-'));
  writeFileSync(join(clean, 'a.js'), 'console.log(1)\n');
  assert.equal(await main(['scan', clean, '--offline'], () => {}), 0);
  assert.equal(await main(['scan', join(clean, 'nope'), '--offline'], () => {}), 2);
  assert.equal(await main(['frobnicate'], () => {}), 2);
  assert.throws(() => parseArgs(['scan', '--fail-on', 'everything']));
});

test('the dependency check answers the command (no Origin, its own user agent) and still refuses other sites', () => {
  const req = (h) => new Request('https://scriptsold.com/scan/api/check', { method: 'POST', headers: h });
  assert.equal(isCli(req({ 'user-agent': 'scriptsold-cli/0.1.0 (+https://scriptsold.com/scan/)' })), true);
  assert.equal(isCli(req({ 'user-agent': 'scriptsold-cli/0.1.0', origin: 'https://evil.example' })), false);
  assert.equal(isCli(req({ 'user-agent': 'curl/8' })), false);
  assert.equal(isCli(req({ 'user-agent': 'scriptsold-vscode/0.1.0 (+https://scriptsold.com/ci/)' })), true);
  assert.equal(isCli(req({ 'user-agent': 'scriptsold-vscode/0.1.0', origin: 'vscode-file://vscode-app' })), false);
  assert.equal(isCli(req({ 'user-agent': 'scriptsold-vs/1' })), false);
});

test('the exported Action repository runs on its own', () => {
  const dest = mkdtempSync(join(tmpdir(), 'scriptsold-action-'));
  const ex = spawnSync(process.execPath, [join(root, 'scripts', 'export-action.mjs'), dest], { encoding: 'utf8' });
  assert.equal(ex.status, 0, ex.stderr);
  for (const f of ['action.yml', 'README.md', 'LICENSE', 'package.json', 'cli/bin.js', 'cli/core.js', 'cli/comment.mjs', 'cli/registry.json', '.github/workflows/release.yml', 'public/scan/engine/detect.js', 'public/scan/manifests.js', 'public/scan/score.js']) assert.ok(existsSync(join(dest, f)), f);
  const action = readFileSync(join(dest, 'action.yml'), 'utf8');
  assert.match(action, /branding:/);
  assert.match(action, /upload-sarif@v3/);
  // GitHub refuses the whole action when a plain YAML value holds ": " (row 5906 first run): every description is quoted.
  for (const l of action.split('\n').filter((x) => /^\s*description: /.test(x))) assert.match(l, /description: "/, l);
  const dir = fixture();
  const run = spawnSync(process.execPath, [join(dest, 'cli', 'bin.js'), 'scan', dir, '--offline'], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /FAIL\s+Ended\s+Proxycurl/);
  assert.equal(JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).bin.scriptsold, 'cli/bin.js');
});
