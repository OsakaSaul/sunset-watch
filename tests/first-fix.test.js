// Row 6848: the top of a repository result: one sentence, one button, and nothing lost below it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { fixNext } from '../src/api/links.js';
import { fixedFor } from '../src/api/scan-vulns.js';
import { runCount } from '../src/api/scan-start.js';
import { behindText, firstFix, fixedVersion, upgradeCommand } from '../public/scan/first-fix.js';
import { pageItems, riskScore } from '../public/scan/score.js';
import { makeTestCtx } from './helpers/ctx.js';

const file = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NAMES = { nodejs: 'Node.js', django: 'Django' };
const read = { code: 166, packages: 85, files: 2 };
const run = ({ apis = [], packages = [], runtimes = [], vul = [], manifests = [], ...rest }) => firstFix({ risk: riskScore(pageItems({ apis, dep: { packages, runtimes }, vul, manifests, names: NAMES })), apis, runtimes, vul, manifests, names: NAMES, github: true, read, ...rest });

test('nothing to fix: the clean sentence with what was read, also when packages are only behind', () => {
  const behind = { eco: 'npm', name: 'a', version: '1.0.0', behindMajor: true };
  assert.deepEqual(run({ packages: [behind] }), { state: 'clean', text: 'Nothing here is dead or dying. We read 166 code files and 85 packages.' });
  assert.match(run({ gaps: true, read: { ...read, packages: 300, checked: 160 } }).text, /^Nothing dead or dying in what we could check\. We read 166 code files and checked 160 of 300 packages\.$/);
  assert.match(run({ read: { code: 0, files: 0 } }).text, /^There was nothing here to check/);
  assert.match(run({ read: { code: 1, files: 0 } }).text, /We read 1 code file\. There was no dependency file to check\.$/);
});

test('a dead API: Fix-it only on GitHub and only with a drop-in for every call; otherwise copy, or show', () => {
  const api = { id: 'x', name: 'Old', status: 'ended', dateText: 'shut down on 2024-12-04', dropIn: true, code: 'await fetch()', model: null };
  const f = run({ apis: [api] });
  assert.equal(f.text, 'Fix this first: Old API, shut down on 2024-12-04.');
  assert.equal(f.button, 'fixit');
  assert.deepEqual([run({ apis: [api], github: false }).button, run({ apis: [api], github: false }).copy], ['copy', 'await fetch()']);
  assert.equal(run({ apis: [{ ...api, dropIn: false, code: null }] }).button, 'show');
  assert.equal(run({ apis: [{ ...api, dropIn: false, code: null, model: 'new-model' }] }).copy, 'new-model');
  assert.equal(run({ apis: [{ ...api, status: 'deprecated', dropIn: false, code: null }] }).state, 'fix');
});

test('a runtime: the pull request only for an ended Node.js or Python line in a file Fix-it changes', () => {
  const r = { product: 'nodejs', version: '18', status: 'ended', eol: '2025-04-30', upgrade: { cycle: '22' } };
  const at = (f) => [{ file: f, packages: [], runtimes: [{ product: 'nodejs', version: '18' }] }];
  const f = run({ runtimes: [r], manifests: at('.nvmrc') });
  assert.equal(f.text, 'Fix this first: Node.js 18, past its end of life, 2025-04-30.');
  assert.equal(f.button, 'fixit');
  assert.equal(run({ runtimes: [r], manifests: at('.github/workflows/ci.yml') }).button, 'show');
  assert.equal(run({ runtimes: [{ ...r, status: 'scheduled' }], manifests: at('.nvmrc') }).button, 'show');
  assert.equal(run({ runtimes: [{ ...r, product: 'django' }], manifests: [] }).button, 'show');
});

test('a vulnerable package: the command for the tool in use and the version that fixes all of it', () => {
  const v = (severity, fixed, id) => ({ id, cve: id, severity, fixed, kev: null });
  const vul = [{ eco: 'npm', name: 'next', version: '14.1.0', vulns: [v('critical', '14.2.25', 'CVE-1'), v('high', '14.2.30', 'CVE-2')] }];
  const manifests = [{ file: 'web/package.json', packages: [], runtimes: [] }, { file: 'web/pnpm-lock.yaml', packages: [{ eco: 'npm', name: 'next', version: '14.1.0', direct: true }], runtimes: [] }];
  const f = run({ vul, manifests });
  assert.equal(f.text, 'Fix this first: next 14.1.0, a known vulnerability of critical severity (CVE-1), one of 2 known vulnerabilities in it.');
  assert.deepEqual([f.button, f.copy], ['copy', 'pnpm add next@14.2.30']);
  // a workspace: the lock file sits above the package.json, and pnpm's is known by its name only
  const inside = [{ file: 'apps/web/package.json', packages: [{ eco: 'npm', name: 'next', version: '14.1.0' }], runtimes: [] }];
  assert.equal(run({ vul, manifests: inside, locks: ['pnpm-lock.yaml', 'other/yarn.lock'] }).copy, 'pnpm add next@14.2.30');
  assert.equal(run({ vul, manifests: inside, locks: ['other/yarn.lock'] }).copy, 'npm install next@14.2.30');
  assert.equal(run({ vul: [{ ...vul[0], vulns: [v('critical', null, 'CVE-1')] }], manifests }).button, 'show');
  assert.equal(fixedVersion([{ fixed: '12.3.5' }], '14.1.0'), null);   // never a step down
  assert.equal(upgradeCommand({ eco: 'npm', name: 'a', direct: false }, '1.2.3', ['yarn.lock']), null);
  assert.equal(upgradeCommand({ eco: 'npm', name: 'a; rm', direct: true }, '1.2.3', []), null);
  assert.equal(upgradeCommand({ eco: 'pypi', name: 'flask', direct: true }, '2.3.2', ['requirements.txt']), 'flask==2.3.2');
});

test('the fixed version of an advisory is the first one above the version in use', () => {
  const adv = { affected: [{ package: { ecosystem: 'npm', name: 'next' }, ranges: [{ events: [{ fixed: '15.2.3' }, { fixed: '12.3.5' }, { fixed: '14.2.25' }] }] }] };
  assert.equal(fixedFor(adv, 'npm', 'next', '14.1.0'), '14.2.25');
  assert.equal(fixedFor(adv, 'npm', 'next', '16.0.0'), null);
  assert.equal(fixedFor(adv, 'npm', 'next'), '12.3.5');
});

test('the folded line counts what it holds, and the behind rows are drawn inside it', () => {
  assert.equal(behindText(22, 22), '22 packages are behind but still work. Show them.');
  assert.equal(behindText(1, 1), '1 package is behind but still works. Show it.');
  assert.equal(behindText(22, 25), '22 packages are behind but still work (named in 25 places). Show them.');
  const s = file('public/scan/deps-ui.js');
  assert.match(s, /tables\(section, findings\.filter\(\(f\) => f\.rank < RANK\.behind\)\)/);
  assert.match(s, /findings\.filter\(\(f\) => f\.rank === RANK\.behind\)/);
});

test('the repository is carried to the fix page and through the sign-in email, GitHub names only', async () => {
  assert.equal(fixNext('fix:expressjs/cors'), 'fix:expressjs/cors');
  for (const bad of ['fix:gitlab.com/a/b', 'fix:a', 'fix:a/b?x=1', 'fix:<b>/c']) assert.equal(fixNext(bad), null, bad);
  const t = await makeTestCtx();
  const r = await handle(t.ctx, new Request('https://scriptsold.com/projects/api/signin', { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify({ email: 'a@example.com', next: 'fix:expressjs/cors' }) }));
  assert.equal(r.status, 202);
  await t.flush();
  assert.match(t.ses.last().body.Content.Simple.Body.Text.Data, /\/projects\/\?fix_repo=expressjs%2Fcors#confirm=/);
  assert.deepEqual(runCount({ kind: 'repository', step: 'fix' }), { kind: 'repository', step: 'fix', seconds: 0 });
  assert.equal(runCount({ kind: 'website', step: 'fix' }), null);
});
