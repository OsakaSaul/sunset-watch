// Row 7315: a buyer who closed the window right after paying finds his fix on the Projects page. Nothing here reaches Stripe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { LINKS_A_DAY } from '../src/api/whole-fix.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const req = (path, { method = 'POST', body, cookie, origin = SITE } = {}) => new Request(`${SITE}${path}`, { method, headers: { 'cf-connecting-ip': '203.0.113.9', ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
async function signUp(t, email) {
  await handle(t.ctx, req('/projects/api/signin', { body: { email } }));
  await t.flush();
  const c = await handle(t.ctx, req('/projects/api/confirm', { body: { token: tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=') } }));
  return c.headers.get('set-cookie').split(';')[0];
}
const add = (t, id, email, paid) => t.db.prepare('INSERT INTO fix_purchases (session_id, api_id, target, way, token_hash, email, paid_at, pro_until, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, 'google-custom-search', 'dwmkerr/google-it', 'brave', `hash-${id}`, email, paid, '2099-01-01T00:00:00.000Z', '2026-12-29T00:00:00.000Z').run();
const open = (t, id, cookie, origin) => handle(t.ctx, req('/projects/api/billing/fix', { body: { id }, cookie, origin }));

test('the paying address opens its paid fix again; nobody else does', async () => {
  const t = await makeTestCtx();
  const buyer = await signUp(t, 'buyer@example.com');
  const other = await signUp(t, 'other@example.com');
  await add(t, 'cs_paid', 'buyer@example.com', '2026-12-29T00:00:00.000Z');
  await add(t, 'cs_open', 'buyer@example.com', null);
  const mine = await (await handle(t.ctx, req('/projects/api/billing', { method: 'GET', cookie: buyer }))).json();
  assert.equal(mine.fixes.length, 1, 'only what is paid');
  assert.equal(mine.fixes[0].target, 'dwmkerr/google-it');
  assert.deepEqual((await (await handle(t.ctx, req('/projects/api/billing', { method: 'GET', cookie: other }))).json()).fixes, []);
  const id = mine.fixes[0].id;
  assert.equal((await open(t, id)).status, 401);
  assert.equal((await open(t, id, other)).status, 404);
  assert.equal((await open(t, 'x', buyer)).status, 404);
  assert.equal((await open(t, id, buyer, 'https://evil.example')).status, 403);
  const r = await open(t, id, buyer);
  assert.equal(r.status, 200);
  const token = (await r.json()).url.split('/').pop();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!JSON.stringify(t.db.rows('SELECT * FROM fix_links')).includes(token), 'only the hash is kept');
  const d = await (await handle(t.ctx, req('/google-custom-search/api/purchase', { body: { token } }))).json();
  assert.equal(d.paid, true);
  assert.equal(d.target, 'dwmkerr/google-it');
  for (let i = 1; i < LINKS_A_DAY; i += 1) assert.equal((await open(t, id, buyer)).status, 200);
  assert.equal((await open(t, id, buyer)).status, 429);
});

test('the payment pages name Scriptsold and say where the fix is when the window closes', () => {
  const fix = readFileSync(new URL('../src/api/whole-fix.js', import.meta.url), 'utf8');
  const billing = readFileSync(new URL('../src/api/billing.js', import.meta.url), 'utf8');
  assert.match(fix, /after_submit: \{ message: LOST \}/);
  assert.equal((fix.match(/display_name: 'Scriptsold'/g) || []).length, 1);
  assert.equal((billing.match(/display_name: 'Scriptsold'/g) || []).length, 2);
});
