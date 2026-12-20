// Row 6045: Fix-it runs on the one Scriptsold GitHub App (row 5958) instead of a second App.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHmac } from 'node:crypto';
import { handle } from '../src/worker.js';
import { fixitEnv, forgetCachedApp } from '../src/lib/github-setup.js';
import { githubAppStatus, missingForFixit } from '../src/jobs/github-app-status.js';
import { FIXIT_PERMISSIONS } from '../src/lib/fixit-github.js';
import { makeTestCtx, ORIGIN } from './helpers/ctx.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SECRET = 'test-not-real';
const APP = { GITHUB_APP_ID: '6306894', GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_APP_WEBHOOK_SECRET: SECRET, GITHUB_APP_SLUG: 'scriptsold' };
const FULL = 'OsakaSaul/scriptsold-fixit-eol-test';
const SHA = 'a'.repeat(40);
// The App as GitHub showed it on 2026-12-20 (GET /apps/scriptsold).
const TODAY_PERMS = { checks: 'write', contents: 'read', metadata: 'read', pull_requests: 'read' };

test('fixitEnv: off changes nothing; on without FIXIT_APP_* secrets uses the one App; its own secrets still win', async () => {
  forgetCachedApp();
  const off = await makeTestCtx({ env: { ...APP } });
  assert.equal(await fixitEnv(off.ctx), off.ctx.env);
  const on = await makeTestCtx({ env: { ...APP, FIXIT_ENABLED: '1' } });
  const e = await fixitEnv(on.ctx);
  assert.equal(e.FIXIT_APP_ID, '6306894');
  assert.equal(e.FIXIT_APP_SLUG, 'scriptsold');
  assert.equal(e.FIXIT_APP_WEBHOOK_SECRET, SECRET);
  assert.equal(e.FIXIT_SAME_APP, '1');
  const own = await makeTestCtx({ env: { ...APP, FIXIT_ENABLED: '1', FIXIT_APP_ID: '1', FIXIT_APP_PRIVATE_KEY: privateKey, FIXIT_APP_WEBHOOK_SECRET: 'x', FIXIT_APP_SLUG: 'scriptsold-fix-it' } });
  assert.equal((await fixitEnv(own.ctx)).FIXIT_APP_ID, '1');
  assert.equal((await fixitEnv(own.ctx)).FIXIT_SAME_APP, undefined);
});

test('one webhook: a Fix-it event (check_suite on a Fix-it branch) is taken on /github/webhook only while Fix-it is on', async () => {
  forgetCachedApp();
  const body = JSON.stringify({ action: 'completed', check_suite: { head_branch: 'scriptsold/fix-python-3.8', head_sha: SHA }, installation: { id: 7 }, repository: { full_name: FULL, default_branch: 'main' } });
  const sig = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
  const send = (ctx) => handle(ctx, new Request(`${ORIGIN}/github/webhook`, { method: 'POST', headers: { 'x-github-event': 'check_suite', 'x-hub-signature-256': sig }, body }));
  const off = await makeTestCtx({ env: { ...APP } });
  assert.deepEqual(await (await send(off.ctx)).json(), { ok: true, ignored: true });
  const on = await makeTestCtx({ env: { ...APP, FIXIT_ENABLED: '1' } });
  on.ctx.fetch = async () => new Response('{}', { status: 404 });
  const r = await send(on.ctx);
  assert.equal(r.status, 202);
  await on.flush();
});

test('what Fix-it still needs from the App as it is today: contents and pull requests write, actions read, check_suite', () => {
  assert.deepEqual(missingForFixit(TODAY_PERMS, ['pull_request', 'push']), { permissions: ['contents: write', 'pull_requests: write', 'actions: read'], events: ['check_suite'] });
  assert.deepEqual(missingForFixit({ ...TODAY_PERMS, ...FIXIT_PERMISSIONS, checks: 'write' }, ['pull_request', 'push', 'check_suite']), { permissions: [], events: [] });
});

test('status job: GET /app and the owner installation, never a key; a Fix-it token only asked for once nothing is missing', async () => {
  forgetCachedApp();
  const t = await makeTestCtx({ env: { ...APP } });
  const calls = [];
  let perms = TODAY_PERMS;
  let events = ['pull_request', 'push'];
  t.ctx.fetch = async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    const p = new URL(url).pathname;
    if (p === '/app') return new Response(JSON.stringify({ id: 6306894, slug: 'scriptsold', permissions: perms, events }));
    if (p === '/app/installations') return new Response(JSON.stringify([{ id: 99, account: { login: 'OsakaSaul' }, repository_selection: 'selected', permissions: perms, events }, { id: 5, account: { login: 'someone-else' }, permissions: perms, events }]));
    if (p === '/app/installations/99/access_tokens') return new Response(JSON.stringify({ token: 'ghs_not_real', permissions: FIXIT_PERMISSIONS }), { status: 201 });
    return new Response('{}', { status: 404 });
  };
  const s = await githubAppStatus(t.ctx);
  assert.equal(s.app.slug, 'scriptsold');
  assert.deepEqual(s.installations.map((i) => i.id), [99]);
  assert.equal(s.other_installations, 1);
  assert.deepEqual(s.fixit.app_missing.events, ['check_suite']);
  assert.equal(s.fixit.token_granted, null);
  assert.ok(!JSON.stringify(s).includes('PRIVATE') && !JSON.stringify(s).includes('ghs_'), 'no key or token in the state');
  perms = { ...TODAY_PERMS, contents: 'write', pull_requests: 'write', actions: 'read' };
  events = ['pull_request', 'push', 'check_suite'];
  const s2 = await githubAppStatus(t.ctx);
  assert.equal(s2.fixit.token_granted, true);
  assert.ok(calls.includes('POST /app/installations/99/access_tokens'));
  assert.ok(!JSON.stringify(s2).includes('ghs_'));
});
