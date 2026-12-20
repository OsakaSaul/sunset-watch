// Row 5958: one-click creation of the GitHub App (GitHub's App manifest flow). GitHub is a stub here: no test reaches
// GitHub. The App key is a throwaway RSA key made inside the test, never a real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHmac } from 'node:crypto';
import { handle } from '../src/worker.js';
import { forgetCachedApp, githubEnv, manifest, seal, unseal } from '../src/lib/github-setup.js';
import { makeTestCtx, ORIGIN } from './helpers/ctx.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const HOOK_SECRET = 'whsec-test-not-real-0123456789';
const CLIENT_SECRET = 'client-secret-test-not-real-0123';
const CODE = 'a1b2c3d4e5f6a7b8c9d0';
const conversion = (login = 'OsakaSaul') => ({ id: 424242, slug: 'scriptsold', name: 'Scriptsold', owner: { login }, pem: privateKey, webhook_secret: HOOK_SECRET, client_id: 'Iv1.testclient', client_secret: CLIENT_SECRET });

async function setup(t, { answer = conversion(), status = 201 } = {}) {
  forgetCachedApp();
  const s = await makeTestCtx({ seed: false });
  const calls = [];
  s.ctx.fetch = async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${new URL(String(url)).pathname}`);
    return new Response(JSON.stringify(answer), { status });
  };
  return { ...s, calls };
}
const get = (ctx, path) => handle(ctx, new Request(`${ORIGIN}${path}`, { method: 'GET' }));
const noSecrets = (text) => !text.includes(HOOK_SECRET) && !text.includes(CLIENT_SECRET) && !text.includes('PRIVATE KEY') && !text.includes(CODE);

test('the setup page posts the manifest to GitHub, with the check and Fix-it permissions of the one App (row 6045)', async (t) => {
  const { ctx } = await setup(t);
  const res = await get(ctx, '/github/setup');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<form method="post" action="https:\/\/github\.com\/settings\/apps\/new">/);
  assert.match(res.headers.get('content-security-policy'), /form-action https:\/\/github\.com/);
  assert.match(res.headers.get('content-security-policy'), /script-src 'none'/);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  const m = /name="manifest" value="([^"]+)"/.exec(html);
  const sent = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.deepEqual(sent, manifest());
  assert.deepEqual(sent.default_permissions, { contents: 'write', metadata: 'read', pull_requests: 'write', checks: 'write', actions: 'read' });
  assert.deepEqual(sent.default_events, ['push', 'pull_request', 'check_suite']);
  assert.equal(sent.hook_attributes.url, 'https://scriptsold.com/github/webhook');
  assert.equal(sent.redirect_url, 'https://scriptsold.com/github/setup/done');
  assert.equal(sent.url, 'https://scriptsold.com');
  assert.equal(sent.public, true);
});

test('the exchange stores the App sealed, then the Connect page and the webhook use it; it works once', async (t) => {
  const { ctx, db, calls } = await setup(t);
  const res = await get(ctx, `/github/setup/done?code=${CODE}&state=x`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/github/?created=1');
  assert.deepEqual(calls, [`POST /app-manifests/${CODE}/conversions`]);
  const row = await db.prepare('SELECT app_id, slug, owner, sealed FROM github_app').first();
  assert.equal(row.app_id, '424242');
  assert.equal(row.slug, 'scriptsold');
  assert.equal(row.owner, 'OsakaSaul');
  assert.ok(noSecrets(JSON.stringify(row)), 'nothing readable in the table');
  const opened = await unseal(ctx.env.APP_SECRET, row.sealed);
  assert.equal(opened.pem, privateKey);
  assert.equal(opened.webhook_secret, HOOK_SECRET);
  assert.equal(opened.client_secret, undefined, 'the unused client secret is not kept');

  const connect = await (await get(ctx, '/github/?created=1')).text();
  assert.match(connect, /href="https:\/\/github\.com\/apps\/scriptsold\/installations\/new"/);
  assert.match(connect, /keys are stored/);

  const raw = JSON.stringify({ zen: 'hi', hook_id: 1 });
  const sig = `sha256=${createHmac('sha256', HOOK_SECRET).update(raw).digest('hex')}`;
  const ping = await handle(ctx, new Request(`${ORIGIN}/github/webhook`, { method: 'POST', headers: { 'x-github-event': 'ping', 'x-hub-signature-256': sig }, body: raw }));
  assert.equal(ping.status, 200);
  const wrong = await handle(ctx, new Request(`${ORIGIN}/github/webhook`, { method: 'POST', headers: { 'x-github-event': 'ping', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` }, body: raw }));
  assert.equal(wrong.status, 401);

  // A second code, a second App: refused without asking GitHub; the setup page is off.
  const again = await get(ctx, `/github/setup/done?code=${CODE}`);
  assert.equal(again.status, 409);
  assert.equal(calls.length, 1);
  const off = await (await get(ctx, '/github/setup')).text();
  assert.doesNotMatch(off, /<form/);
  assert.match(off, /turned off/);
  forgetCachedApp();
  const env = await githubEnv(ctx);
  assert.equal(env.GITHUB_APP_ID, '424242');
});

test('an App owned by anyone else is refused and nothing is stored', async (t) => {
  const { ctx, db } = await setup(t, { answer: conversion('someone-else') });
  const res = await get(ctx, `/github/setup/done?code=${CODE}`);
  assert.equal(res.status, 403);
  const html = await res.text();
  assert.ok(noSecrets(html));
  assert.equal((await db.prepare('SELECT count(*) AS n FROM github_app').first()).n, 0);
  assert.match(await (await get(ctx, '/github/setup')).text(), /<form/);
});

test('GitHub refusing the code, a missing key, or a bad code stores nothing; a bad code never reaches GitHub', async (t) => {
  for (const [answer, status, want] of [[{ message: 'Not Found' }, 404, 502], [{ ...conversion(), pem: '' }, 201, 502], [{ ...conversion(), webhook_secret: null }, 201, 502]]) {
    const { ctx, db } = await setup(t, { answer, status });
    const res = await get(ctx, `/github/setup/done?code=${CODE}`);
    assert.equal(res.status, want);
    assert.ok(noSecrets(await res.text()));
    assert.equal((await db.prepare('SELECT count(*) AS n FROM github_app').first()).n, 0);
  }
  const { ctx, calls } = await setup(t);
  assert.equal((await get(ctx, '/github/setup/done?code=../../x')).status, 400);
  assert.equal((await get(ctx, '/github/setup/done')).status, 400);
  assert.deepEqual(calls, []);
});

test('Worker secrets, when set, win and switch the setup off', async (t) => {
  const { ctx, calls } = await setup(t);
  ctx.env = { ...ctx.env, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_APP_WEBHOOK_SECRET: 'x', GITHUB_APP_SLUG: 'scriptsold' };
  assert.equal((await get(ctx, `/github/setup/done?code=${CODE}`)).status, 409);
  assert.deepEqual(calls, []);
});

test('the seal opens only with the same APP_SECRET', async () => {
  const s = await seal('secret-one-not-real', { pem: 'p', webhook_secret: 'w' });
  assert.deepEqual(await unseal('secret-one-not-real', s), { pem: 'p', webhook_secret: 'w' });
  await assert.rejects(unseal('secret-two-not-real', s));
});

test('both setup paths reach the Worker before the static 404 page', async () => {
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const first = /run_worker_first = \[([^\]]*)\]/.exec(toml)[1];
  for (const p of ['/github', '/github/', '/github/webhook', '/github/setup', '/github/setup/done']) assert.ok(first.includes(`"${p}"`), p);
});
