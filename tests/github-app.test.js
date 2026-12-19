// Row 5949: the read-only GitHub App. GitHub is a stub here (no test reaches GitHub); the App key is a throwaway RSA key
// made inside the test, never a real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify, createHmac } from 'node:crypto';
import { handle } from '../src/worker.js';
import { appJwt, pemToPkcs8, verifySignature, githubClient } from '../src/lib/github-app.js';
import { jobFor, runCheck, LIMITS } from '../src/api/github.js';
import { makeTestCtx, ORIGIN } from './helpers/ctx.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SECRET = 'test-webhook-secret-not-real';
const ENV = { GITHUB_APP_ID: '123456', GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_APP_WEBHOOK_SECRET: SECRET, GITHUB_APP_SLUG: 'scriptsold' };
const SHA = 'a'.repeat(40);
const REPO = { full_name: 'OsakaSaul/scriptsold-action-test', private: false };

const sign = (raw) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;
function hook(event, body, { signature } = {}) {
  const raw = JSON.stringify(body);
  return new Request(`${ORIGIN}/github/webhook`, { method: 'POST', headers: { 'x-github-event': event, 'x-hub-signature-256': signature ?? sign(raw), 'content-type': 'application/json' }, body: raw });
}
const prBody = (action = 'opened') => ({ action, installation: { id: 77 }, repository: REPO, pull_request: { number: 3, head: { sha: SHA } } });

// A GitHub stand-in: the repository files, and every check-run write it receives.
function fakeGithub(t, files, { extraTree = [] } = {}) {
  const seen = { checkRuns: [], tokenBodies: [], paths: [], auth: [] };
  t.ctx.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || 'GET';
    seen.paths.push(`${method} ${u.pathname}`);
    seen.auth.push(init.headers?.authorization || '');
    const ok = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.host === 'api.github.com') {
      if (method === 'POST' && u.pathname === '/app/installations/77/access_tokens') { seen.tokenBodies.push(JSON.parse(init.body)); return ok({ token: 'ghs_test_installation_token' }, 201); }
      if (u.pathname === '/repos/OsakaSaul/scriptsold-action-test/pulls/3/files') return ok(Object.keys(files).filter((f) => !f.startsWith('unchanged/')).map((filename) => ({ filename, status: 'added' })));
      if (u.pathname.startsWith(`/repos/OsakaSaul/scriptsold-action-test/git/trees/${SHA}`)) return ok({ tree: [...Object.keys(files), ...extraTree].map((path) => ({ path, type: 'blob' })) });
      const c = /^\/repos\/OsakaSaul\/scriptsold-action-test\/contents\/(.+)$/.exec(u.pathname);
      if (c) { const p = decodeURIComponent(c[1]); return p in files ? new Response(files[p], { status: 200 }) : new Response('{}', { status: 404 }); }
      if (method === 'POST' && u.pathname === '/repos/OsakaSaul/scriptsold-action-test/check-runs') { seen.checkRuns.push({ method, body: JSON.parse(init.body) }); return ok({ id: 9001 }, 201); }
      if (method === 'PATCH' && u.pathname === '/repos/OsakaSaul/scriptsold-action-test/check-runs/9001') { seen.checkRuns.push({ method, body: JSON.parse(init.body) }); return ok({ id: 9001 }); }
      return new Response('{}', { status: 404 });
    }
    if (u.host === 'registry.npmjs.org') return ok({ name: 'x', version: '2.0.0', ...(u.pathname.includes('request') ? { deprecated: 'request has been deprecated' } : {}) });
    if (u.host === 'endoflife.date') return ok([{ cycle: '22', eol: '2027-04-30' }, { cycle: '16', eol: '2023-09-11' }]);
    throw new Error(`unexpected ${u}`);
  };
  return seen;
}

test('webhook signature: right secret yes, anything else no', async () => {
  const raw = '{"a":1}';
  assert.equal(await verifySignature(SECRET, raw, sign(raw)), true);
  assert.equal(await verifySignature(SECRET, raw, sign('{"a":2}')), false);
  assert.equal(await verifySignature(SECRET, raw, 'sha1=abc'), false);
  assert.equal(await verifySignature(SECRET, raw, null), false);
  assert.equal(await verifySignature('', raw, sign(raw)), false);
});

test('App JWT: a PKCS#1 key from GitHub signs an RS256 token the public key accepts', async () => {
  const jwt = await appJwt('123456', privateKey, 1_800_000_000);
  const [h, p, s] = jwt.split('.');
  const v = createVerify('RSA-SHA256');
  v.update(`${h}.${p}`);
  assert.equal(v.verify(publicKey, Buffer.from(s, 'base64url')), true);
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  assert.deepEqual(claims, { iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: '123456' });
  // An escaped one-line secret ("\n" written out) reads the same.
  assert.deepEqual(pemToPkcs8(privateKey.replace(/\n/g, '\\n')), pemToPkcs8(privateKey));
});

test('events: PR opened/synchronize and branch pushes become jobs; the rest is ignored', () => {
  assert.equal(jobFor('pull_request', prBody()).kind, 'pr');
  assert.equal(jobFor('pull_request', prBody('closed')), null);
  assert.equal(jobFor('issues', prBody()), null);
  const push = { ref: 'refs/heads/main', before: 'b'.repeat(40), after: SHA, installation: { id: 77 }, repository: REPO, commits: [{ added: ['a.js'], modified: ['b.py'], removed: [] }, { added: [], modified: [], removed: ['b.py'] }] };
  assert.deepEqual(jobFor('push', push).files, ['a.js']);
  assert.equal(jobFor('push', { ...push, ref: 'refs/tags/v1' }), null);
  assert.equal(jobFor('push', { ...push, deleted: true }), null);
  assert.equal(jobFor('push', { ...push, after: '0'.repeat(40) }), null);
  assert.equal(jobFor('push', { ...push, repository: { full_name: 'bad name/x' } }), null);
});

test('webhook: 503 until set up, 401 on a bad signature, pong on ping, 202 on a PR', async () => {
  const bare = await makeTestCtx();
  assert.equal((await handle(bare.ctx, hook('pull_request', prBody()))).status, 503);
  const t = await makeTestCtx({ env: ENV });
  fakeGithub(t, {});
  assert.equal((await handle(t.ctx, hook('pull_request', prBody(), { signature: 'sha256=00' }))).status, 401);
  assert.equal((await handle(t.ctx, hook('ping', { zen: 'x' }))).status, 200);
  assert.equal((await handle(t.ctx, new Request(`${ORIGIN}/github/webhook`, { method: 'GET' }))).status, 405);
  const r = await handle(t.ctx, hook('pull_request', prBody()));
  assert.equal(r.status, 202);
  await t.flush();
});

test('VERIFY shape: a PR adding a Proxycurl call fails the check with an annotation on that line', async () => {
  const t = await makeTestCtx({ env: ENV });
  const files = {
    'src/enrich.js': "// look up a profile\nconst r = await fetch('https://nubela.co/proxycurl/api/v2/linkedin?url=' + u);\n",
    'package.json': JSON.stringify({ name: 'x', engines: { node: '16' }, dependencies: { request: '2.88.2' } }, null, 1),
    'unchanged/old.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin')\n",
    'README.md': 'nothing',
  };
  const seen = fakeGithub(t, files);
  const res = await handle(t.ctx, hook('pull_request', prBody()));
  assert.equal(res.status, 202);
  await t.flush();
  // Token cut down to read-only code access plus checks.
  assert.deepEqual(seen.tokenBodies, [{ permissions: { contents: 'read', metadata: 'read', pull_requests: 'read', checks: 'write' } }]);
  // Only changed files and dependency files were read: never unchanged/old.js.
  assert.ok(!seen.paths.some((p) => p.includes('unchanged')));
  const [start, done] = seen.checkRuns;
  assert.deepEqual([start.method, start.body.status, start.body.head_sha, start.body.name], ['POST', 'in_progress', SHA, 'Scriptsold']);
  assert.equal(done.method, 'PATCH');
  assert.equal(done.body.conclusion, 'failure');
  const a = done.body.output.annotations.find((x) => x.path === 'src/enrich.js');
  assert.ok(a, JSON.stringify(done.body.output.annotations));
  assert.deepEqual([a.start_line, a.annotation_level], [2, 'failure']);
  assert.match(a.title, /Ended: Proxycurl/i);
  assert.match(a.message, /Source: https:\/\/nubela\.co\/blog\/goodbye-proxycurl\/ \(read 2026-11-23\)/);
  assert.match(a.message, /Replacement options: https:\/\/scriptsold\.com\/repo\/OsakaSaul\/scriptsold-action-test/);
  // The dependency engine ran too: Node 16 past end of life, "request" deprecated.
  assert.ok(done.body.output.annotations.some((x) => x.path === 'package.json' && /Node\.js 16/.test(x.title)));
  assert.ok(done.body.output.annotations.some((x) => x.path === 'package.json' && /request/.test(x.title)));
  assert.match(done.body.output.summary, /not stored/);
  // GitHub calls carry the installation token (never the App JWT) once the token exists.
  assert.ok(seen.auth.filter((h, i) => seen.paths[i].includes('/repos/')).every((h) => h === 'Bearer ghs_test_installation_token'));
});

test('a clean PR is a success; a private repository links to the Scan page, not a public repo page', async () => {
  const t = await makeTestCtx({ env: ENV });
  const seen = fakeGithub(t, { 'src/ok.js': "fetch('https://api.example.com/v1')\n" });
  await runCheck(t.ctx, { kind: 'pr', installation: 77, full: 'OsakaSaul/scriptsold-action-test', private: true, sha: SHA, number: 3 });
  assert.equal(seen.checkRuns.at(-1).body.conclusion, 'success');
  const t2 = await makeTestCtx({ env: ENV });
  const seen2 = fakeGithub(t2, { 'src/enrich.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin')\n" });
  await runCheck(t2.ctx, { kind: 'pr', installation: 77, full: 'OsakaSaul/scriptsold-action-test', private: true, sha: SHA, number: 3 });
  assert.match(seen2.checkRuns.at(-1).body.output.annotations[0].message, /Replacement options: https:\/\/scriptsold\.com\/scan\//);
});

test('.scriptsoldignore is honoured; the request budget stays under the free plan and says what it skipped', async () => {
  const t = await makeTestCtx({ env: ENV });
  const files = { '.scriptsoldignore': 'fixtures/\n', 'fixtures/dead.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin')\n" };
  for (let i = 0; i < LIMITS.code + 5; i += 1) files[`src/f${i}.js`] = `export const x${i} = ${i};\n`;
  const seen = fakeGithub(t, files);
  const r = await runCheck(t.ctx, { kind: 'pr', installation: 77, full: 'OsakaSaul/scriptsold-action-test', private: false, sha: SHA, number: 3 });
  assert.ok(!seen.paths.some((p) => p.includes('fixtures/dead.js')));
  assert.equal(seen.checkRuns.at(-1).body.conclusion, 'success');
  assert.match(seen.checkRuns.at(-1).body.output.summary, /Not checked this run \(limit per run\): 5 changed code files/);
  assert.ok(r.requests <= 45, `requests ${r.requests}`);
});

test('budgeted client refuses past its limit', async () => {
  let calls = 0;
  const gh = githubClient({ fetch: async () => { calls += 1; return new Response('{}'); } }, { max: 2 });
  await gh.call('GET', '/a'); await gh.call('GET', '/b');
  assert.equal((await gh.call('GET', '/c')).over, true);
  await assert.rejects(gh.fetch('https://x.test'));
  assert.equal(calls, 2);
});

test('Connect page: coming soon until set up; the install link once it is', async () => {
  const bare = await makeTestCtx();
  const off = await (await handle(bare.ctx, new Request(`${ORIGIN}/github/`))).text();
  assert.match(off, /coming soon/);
  assert.doesNotMatch(off, /installations\/new/);
  const t = await makeTestCtx({ env: ENV });
  const res = await handle(t.ctx, new Request(`${ORIGIN}/github/?installation_id=5&setup_action=install`));
  const on = await res.text();
  assert.match(on, /https:\/\/github\.com\/apps\/scriptsold\/installations\/new/);
  assert.match(on, /Connected\./);
  assert.match(on, /not stored or logged/);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  // Every link and button has a tooltip.
  for (const tag of on.match(/<(a|button)\b[^>]*>/g) || []) if (!/rel="stylesheet"/.test(tag)) assert.match(tag, /title="/, tag);
});
