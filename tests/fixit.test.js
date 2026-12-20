// Row 5965: Fix-it pull requests. GitHub is a stub (no test reaches GitHub); the App key is a throwaway RSA key made here.
// Every request a run makes is recorded, and the tests check that the only writes are: one branch scriptsold/fix-<api>,
// files on that branch, one pull request into the default branch, and deleting that branch after the owner closes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHmac } from 'node:crypto';
import { handle } from '../src/worker.js';
import { REGISTRY } from '../src/generated/registry.js';
import { planFix, prText, branchFor, simpleDiff } from '../src/lib/fixit.js';
import { guardWrite, fixitConfigured } from '../src/lib/fixit-github.js';
import { fixitJobFor, runFixit } from '../src/api/fixit.js';
import { summary } from '../src/api/projects.js';
import { makeTestCtx, ORIGIN } from './helpers/ctx.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SECRET = 'test-fixit-secret-not-real';
const ON = { FIXIT_ENABLED: '1', FIXIT_APP_ID: '424242', FIXIT_APP_PRIVATE_KEY: privateKey, FIXIT_APP_WEBHOOK_SECRET: SECRET, FIXIT_APP_SLUG: 'scriptsold-fix-it' };
const FULL = 'OsakaSaul/scriptsold-action-test';
const SHA = 'c'.repeat(40);
const BASE_SHA = 'd'.repeat(40);

// The file in scriptsold-action-test (branch add-dead-api), as committed.
const ENRICH = `import os
import requests


def company(domain):
    return requests.get("https://example.com/api", params={"domain": domain}).json()


def profile(linkedin_url):
    return requests.get(
        "https://nubela.co/proxycurl/api/v2/linkedin",
        params={"url": linkedin_url},
        headers={"Authorization": "Bearer " + os.environ["PROXYCURL_API_KEY"]},
    ).json()
`;

test('plan: the rewrite engine replaces the dead call; the rest of the file is untouched', () => {
  const plan = planFix([{ path: 'src/enrich.py', text: ENRICH }], 'proxycurl', { registry: REGISTRY });
  assert.ok(plan);
  assert.equal(plan.branch, 'scriptsold/fix-proxycurl');
  assert.equal(plan.changes.length, 1);
  const { after } = plan.changes[0];
  assert.ok(!after.includes('nubela.co/proxycurl/api/v2/linkedin'), 'old call gone');
  assert.ok(after.includes('resurrected_person_profile('), 'new call in place');
  assert.ok(after.includes('def company(domain):\n    return requests.get("https://example.com/api", params={"domain": domain}).json()'), 'other function untouched');
  assert.ok(after.includes('os.environ["PROXYCURL_API_KEY"]') === false, 'the old call block is replaced in full');
  assert.ok(!after.includes('<redacted>'), 'the owner\'s code is never redacted in a pull request');
});

test('plan: no dead API, an unknown API id, or a call the engine cannot rewrite in full -> no plan', () => {
  assert.equal(planFix([{ path: 'a.py', text: 'print(1)\n' }], 'proxycurl', { registry: REGISTRY }), null);
  assert.equal(planFix([{ path: 'src/enrich.py', text: ENRICH }], 'no-such-api', { registry: REGISTRY }), null);
  assert.equal(planFix([{ path: 'src/enrich.py', text: ENRICH }], '../etc', { registry: REGISTRY }), null);
  // Only the library imported, no URL call: the engine does not rewrite SDK calls, so the file is left alone.
  const api = REGISTRY.apis.find((a) => (a.sdk || []).length);
  if (api) assert.equal(planFix([{ path: 'x.py', text: `import ${String(api.sdk[0]).split(/[\s/]/)[0]}\n` }], api.id, { registry: REGISTRY }), null);
});

test('pull request text: what died and when, the change, unfillable fields, test steps, effort', () => {
  const plan = planFix([{ path: 'src/enrich.py', text: ENRICH }], 'proxycurl', { registry: REGISTRY });
  const { title, body } = prText(plan, { todayIso: '2026-12-19' });
  assert.match(title, /^Replace Proxycurl \(shut down on 2025-07-04\)/);
  for (const h of ['## What died, and when', '## What this pull request changes', '## Before you merge', '## Fields the replacement cannot fill', '## How to test it', '## Effort estimate']) assert.ok(body.includes(h), h);
  assert.ok(body.includes('https://nubela.co/blog/goodbye-proxycurl/'), 'vendor notice link');
  assert.ok(body.includes('`country`'), 'a field that comes back empty');
  assert.ok(body.includes('Estimated work:'));
  assert.ok(body.includes('never merges and never pushes to your default branch'));
});

test('guard: merging, the default branch, other branches, force and reopening are all refused', () => {
  const o = { full: FULL, branch: 'scriptsold/fix-proxycurl', base: 'main' };
  const r = `/repos/${FULL}`;
  assert.doesNotThrow(() => guardWrite('POST', `${r}/git/refs`, { ref: 'refs/heads/scriptsold/fix-proxycurl', sha: BASE_SHA }, o));
  assert.doesNotThrow(() => guardWrite('PUT', `${r}/contents/src/enrich.py`, { branch: 'scriptsold/fix-proxycurl' }, o));
  assert.doesNotThrow(() => guardWrite('POST', `${r}/pulls`, { head: 'scriptsold/fix-proxycurl', base: 'main', title: 't' }, o));
  assert.doesNotThrow(() => guardWrite('DELETE', `${r}/git/refs/heads/scriptsold/fix-proxycurl`, null, o));
  assert.throws(() => guardWrite('PUT', `${r}/pulls/5/merge`, {}, o));
  assert.throws(() => guardWrite('POST', `${r}/merges`, { base: 'main' }, o));
  assert.throws(() => guardWrite('PUT', `${r}/contents/src/enrich.py`, { branch: 'main' }, o));
  assert.throws(() => guardWrite('PUT', `${r}/contents/src/enrich.py`, {}, o));
  assert.throws(() => guardWrite('PATCH', `${r}/git/refs/heads/main`, { sha: BASE_SHA, force: true }, o));
  assert.throws(() => guardWrite('POST', `${r}/git/refs`, { ref: 'refs/heads/main', sha: BASE_SHA }, o));
  assert.throws(() => guardWrite('PATCH', `${r}/pulls/5`, { state: 'open' }, o));
  assert.throws(() => guardWrite('DELETE', `${r}/git/refs/heads/main`, null, o));
  assert.throws(() => guardWrite('POST', `${r}/git/refs`, { ref: 'refs/heads/main', sha: BASE_SHA }, { ...o, branch: 'main' }));
});

test('off by default: no flag means 503 on the webhook, no run, no button', async () => {
  const { ctx } = await makeTestCtx({ registry: REGISTRY });
  assert.equal(fixitConfigured(ctx.env), false);
  const r = await handle(ctx, new Request(`${ORIGIN}/github/fixit/webhook`, { method: 'POST', body: '{}' }));
  assert.equal(r.status, 503);
  assert.deepEqual(await runFixit(ctx, { kind: 'push', full: FULL, installation: 7, sha: SHA, files: ['src/enrich.py'] }), { ok: false, why: 'off' });
  assert.equal(summary({ id: 1, kind: 'repo', name: FULL, target: FULL, result_json: null, fixit_enabled: 1 }).fixit, undefined);
  // The same switch with everything set but FIXIT_ENABLED is still off.
  assert.equal(fixitConfigured({ ...ON, FIXIT_ENABLED: '' }), false);
});

// A GitHub stand-in for one repository.
function fakeGithub(ctx, { openPrs = [], closedPrs = [], grant = { contents: 'write', pull_requests: 'write', metadata: 'read' }, files = { 'src/enrich.py': ENRICH } } = {}) {
  const seen = { calls: [], writes: [], tokenBodies: [] };
  ctx.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    seen.calls.push(`${method} ${u.pathname}${u.search}`);
    if (method !== 'GET' && !u.pathname.endsWith('/access_tokens')) seen.writes.push({ method, path: u.pathname, body });
    const ok = (data, status = 200) => new Response(JSON.stringify(data), { status });
    assert.equal(u.host, 'api.github.com');
    const r = `/repos/${FULL}`;
    if (method === 'POST' && u.pathname === '/app/installations/7/access_tokens') { seen.tokenBodies.push(body); return ok({ token: 'ghs_test_fixit_token', permissions: grant }, 201); }
    if (method === 'GET' && u.pathname === r) return ok({ default_branch: 'main', archived: false });
    if (method === 'GET' && u.pathname === `${r}/pulls`) return ok(u.searchParams.get('state') === 'open' ? openPrs : closedPrs);
    if (method === 'GET' && u.pathname === `${r}/git/ref/heads/main`) return ok({ object: { sha: BASE_SHA } });
    if (method === 'POST' && u.pathname === `${r}/git/refs`) return ok({ ref: body.ref }, 201);
    const c = new RegExp(`^${r}/contents/(.+)$`).exec(u.pathname);
    if (c && method === 'GET') {
      const p = decodeURIComponent(c[1]);
      if (!(p in files)) return new Response('{}', { status: 404 });
      return (init.headers?.accept || '').includes('raw') ? new Response(files[p], { status: 200 }) : ok({ sha: 'e'.repeat(40), path: p });
    }
    if (c && method === 'PUT') return ok({ content: { path: decodeURIComponent(c[1]) } }, 200);
    if (method === 'POST' && u.pathname === `${r}/pulls`) return ok({ number: 12, html_url: `https://github.com/${FULL}/pull/12` }, 201);
    if (method === 'DELETE' && u.pathname.startsWith(`${r}/git/refs/heads/`)) return new Response(null, { status: 204 });
    return new Response('{}', { status: 404 });
  };
  return seen;
}

async function enabledCtx({ enabled = true } = {}) {
  const t = await makeTestCtx({ registry: REGISTRY, env: ON });
  const iso = new Date(t.ctx.now()).toISOString();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, created_at, updated_at, fixit_enabled) VALUES (1, 'repo', ?, ?, ?, ?, ?)").bind(FULL, FULL, iso, iso, enabled ? 1 : 0).run();
  return t;
}
const pushJob = { kind: 'push', full: FULL, installation: 7, sha: SHA, files: ['src/enrich.py', 'README.md'] };

test('a push with a dead call opens ONE pull request; the only writes are the branch, the file on it, and the PR', async () => {
  const { ctx, db } = await enabledCtx();
  const seen = fakeGithub(ctx);
  const r = await runFixit(ctx, pushJob);
  assert.equal(r.opened, true, JSON.stringify(r));
  assert.equal(r.number, 12);
  assert.deepEqual(seen.tokenBodies[0].permissions, { contents: 'write', pull_requests: 'write', metadata: 'read', checks: 'read', actions: 'read' });
  assert.deepEqual(seen.writes.map((w) => `${w.method} ${w.path}`), [
    `POST /repos/${FULL}/git/refs`,
    `PUT /repos/${FULL}/contents/src/enrich.py`,
    `POST /repos/${FULL}/pulls`,
  ]);
  assert.equal(seen.writes[0].body.ref, 'refs/heads/scriptsold/fix-proxycurl');
  assert.equal(seen.writes[0].body.sha, BASE_SHA);
  assert.equal(seen.writes[1].body.branch, 'scriptsold/fix-proxycurl');
  const written = Buffer.from(seen.writes[1].body.content, 'base64').toString('utf8');
  assert.ok(written.includes('resurrected_person_profile('));
  assert.equal(seen.writes[2].body.head, 'scriptsold/fix-proxycurl');
  assert.equal(seen.writes[2].body.base, 'main');
  assert.ok(!seen.calls.some((c) => /merge/.test(c)), 'no merge call of any kind');
  const row = await db.prepare('SELECT * FROM fixit_prs').first();
  assert.equal(row.state, 'open');
  assert.equal(row.repo, FULL.toLowerCase());
});

test('one open Scriptsold PR per repository: a second dead call waits', async () => {
  const { ctx } = await enabledCtx();
  const seen = fakeGithub(ctx, { openPrs: [{ number: 12, head: { ref: 'scriptsold/fix-clearbit-logo' }, user: { login: 'scriptsold-fix-it[bot]' } }] });
  const r = await runFixit(ctx, pushJob);
  assert.equal(r.opened, false);
  assert.equal(r.why, 'a Scriptsold pull request is already open');
  assert.deepEqual(seen.writes, []);
});

test('owner closes the PR: the branch is deleted, and the same fix is never opened again', async () => {
  const { ctx, db } = await enabledCtx();
  let seen = fakeGithub(ctx);
  await runFixit(ctx, pushJob);
  seen = fakeGithub(ctx);
  const closed = { number: 12, merged: false, merged_at: null, head: { ref: 'scriptsold/fix-proxycurl' }, base: { ref: 'main' }, user: { login: 'scriptsold-fix-it[bot]' } };
  const c = await runFixit(ctx, { kind: 'closed', full: FULL, installation: 7, pr: closed });
  assert.equal(c.ours, true);
  assert.deepEqual(seen.writes.map((w) => `${w.method} ${w.path}`), [`DELETE /repos/${FULL}/git/refs/heads/scriptsold/fix-proxycurl`]);
  assert.equal((await db.prepare('SELECT state FROM fixit_prs').first()).state, 'closed');
  seen = fakeGithub(ctx);
  const again = await runFixit(ctx, pushJob);
  assert.equal(again.opened, false);
  assert.match(again.why, /closed before/);
  assert.deepEqual(seen.writes, []);
  // A pull request that is not ours is never touched.
  seen = fakeGithub(ctx);
  const other = await runFixit(ctx, { kind: 'closed', full: FULL, installation: 7, pr: { ...closed, head: { ref: 'feature/x' }, user: { login: 'someone' } } });
  assert.equal(other.ours, false);
  assert.deepEqual(seen.writes, []);
});

test('a PR closed earlier that only GitHub knows about also blocks it', async () => {
  const { ctx } = await enabledCtx();
  const seen = fakeGithub(ctx, { closedPrs: [{ number: 3, head: { ref: 'scriptsold/fix-proxycurl' }, user: { login: 'scriptsold-fix-it[bot]' }, merged_at: null }] });
  const r = await runFixit(ctx, pushJob);
  assert.equal(r.opened, false);
  assert.deepEqual(seen.writes, []);
});

test('no Enable Fix-it press, or no write grant: nothing is read or written', async () => {
  let t = await enabledCtx({ enabled: false });
  let seen = fakeGithub(t.ctx);
  assert.equal((await runFixit(t.ctx, pushJob)).why, 'not enabled for this repository');
  assert.deepEqual(seen.calls, []);
  t = await enabledCtx();
  seen = fakeGithub(t.ctx, { grant: { contents: 'read', pull_requests: 'write', metadata: 'read' } });
  assert.equal((await runFixit(t.ctx, pushJob)).why, 'no write token');
  assert.deepEqual(seen.writes, []);
});

test('events: only pushes to the default branch and closed pull requests become jobs', () => {
  const base = { installation: { id: 7 }, repository: { full_name: FULL, default_branch: 'main' } };
  const push = { ...base, ref: 'refs/heads/main', after: SHA, commits: [{ added: ['a.py'], modified: ['src/enrich.py'], removed: [] }] };
  assert.deepEqual(fixitJobFor('push', push).files, ['a.py', 'src/enrich.py']);
  assert.equal(fixitJobFor('push', { ...push, ref: 'refs/heads/feature' }), null);
  assert.equal(fixitJobFor('push', { ...push, ref: 'refs/heads/scriptsold/fix-proxycurl' }), null);
  assert.equal(fixitJobFor('pull_request', { ...base, action: 'closed', pull_request: { number: 1 } }).kind, 'closed');
  assert.equal(fixitJobFor('pull_request', { ...base, action: 'reopened', pull_request: { number: 1 } }), null);
});

test('signed webhook with the flag on queues the run; a wrong signature is refused', async () => {
  const { ctx } = await enabledCtx();
  fakeGithub(ctx);
  const raw = JSON.stringify({ ref: 'refs/heads/main', after: SHA, installation: { id: 7 }, repository: { full_name: FULL, default_branch: 'main' }, commits: [] });
  const sig = `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  const ok = await handle(ctx, new Request(`${ORIGIN}/github/fixit/webhook`, { method: 'POST', headers: { 'x-github-event': 'push', 'x-hub-signature-256': sig }, body: raw }));
  assert.equal(ok.status, 202);
  const bad = await handle(ctx, new Request(`${ORIGIN}/github/fixit/webhook`, { method: 'POST', headers: { 'x-github-event': 'push', 'x-hub-signature-256': 'sha256=00' }, body: raw }));
  assert.equal(bad.status, 401);
});

test('diff helper shows the replaced lines', () => {
  const plan = planFix([{ path: 'src/enrich.py', text: ENRICH }], 'proxycurl', { registry: REGISTRY });
  const d = simpleDiff('src/enrich.py', plan.changes[0].before, plan.changes[0].after);
  assert.match(d, /^--- a\/src\/enrich.py/);
  assert.ok(d.includes('-        "https://nubela.co/proxycurl/api/v2/linkedin",'));
  assert.equal(branchFor('Clearbit Logo'), 'scriptsold/fix-clearbit-logo');
});

test('a `return <call>.json()` keeps returning the same thing; other shapes are left alone', () => {
  const plan = planFix([{ path: 'src/enrich.py', text: ENRICH }], 'proxycurl', { registry: REGISTRY });
  const after = plan.changes[0].after;
  const i = after.indexOf('def profile(linkedin_url):');
  assert.match(after.slice(i), /response = ResurrectedResponse\([^\n]+\n    return response\.json\(\)\n/);
  // JavaScript without await: the new call needs an async function, so no change and no plan.
  const js = `function p(u) {\n  return fetch("https://nubela.co/proxycurl/api/v2/linkedin?url=" + u).then((r) => r.json());\n}\n`;
  assert.equal(planFix([{ path: 'p.js', text: js }], 'proxycurl', { registry: REGISTRY }), null);
  // JavaScript with await, assigned: rewritten.
  const js2 = `async function p(u) {\n  const res = await fetch(\`https://nubela.co/proxycurl/api/v2/linkedin?url=\${u}\`);\n  return res.json();\n}\n`;
  const p2 = planFix([{ path: 'p.js', text: js2 }], 'proxycurl', { registry: REGISTRY });
  assert.ok(p2, 'awaited JS call is rewritten');
  assert.ok(p2.changes[0].after.includes('return res.json();'), 'the owner\'s own return line stays');
});

test('wrangler: the Fix-it webhook reaches the Worker before the static files', async () => {
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(/run_worker_first = \[([^\]]*)\]/.exec(toml)[1], /"\/github\/fixit\/webhook"/);
});
