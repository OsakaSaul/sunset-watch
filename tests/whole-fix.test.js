// Row 7292: the paid step of scriptsold.com/google-custom-search. Stripe is stubbed: no test reaches Stripe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { fixesOf, fixLink, yearOn } from '../src/api/whole-fix.js';
import { hmacHex } from '../src/lib/crypto.js';
import { FIXES, PAID_SQL, PRICE_IDS, planOf } from '../src/lib/plan.js';
import { WAY_NAMES } from '../public/google-custom-search/kit.js';
import { WAYS } from '../public/openai-tts-whisper/patch.js';
import { WAYS as GEMINI_WAYS } from '../public/gemini-flash-vertex/patch.js';
import { makeTestCtx } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const WHSEC = 'whsec_test_not_real';
const G = '/google-custom-search';

function stub(t, price = { active: true, type: 'one_time', currency: 'usd', unit_amount: 1900 }) {
  const calls = [];
  const sessions = new Map();
  t.ctx.env = { ...t.ctx.env, STRIPE_SECRET_KEY: 'sk_test_not_real', STRIPE_WEBHOOK_SECRET: WHSEC };
  t.ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    assert.ok(u.startsWith('https://api.stripe.com/'), u);
    const body = new URLSearchParams(init.body || '');
    calls.push({ method: init.method, path: u.slice('https://api.stripe.com/v1'.length), body });
    if (/\/prices\//.test(u)) return price ? Response.json(price) : Response.json({ error: {} }, { status: 404 });
    if (init.method === 'POST') {
      const id = `cs_test_${calls.length}`;
      const metadata = Object.fromEntries([...body].map(([k, v]) => [/^metadata\[(\w+)\]$/.exec(k)?.[1], v]).filter(([k]) => k));
      sessions.set(id, { id, url: `https://checkout.stripe.com/c/pay/${id}`, mode: 'payment', payment_status: 'unpaid', metadata });
      return Response.json(sessions.get(id));
    }
    const m = /\/checkout\/sessions\/(\w+)$/.exec(u);
    return m && sessions.has(m[1]) ? Response.json(sessions.get(m[1])) : Response.json({ error: {} }, { status: 404 });
  };
  return { calls, sessions };
}
const req = (path, { method = 'POST', body, origin = SITE, ip = '203.0.113.9' } = {}) => new Request(`${SITE}${path}`, { method, headers: { 'cf-connecting-ip': ip, ...(origin ? { origin } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const buy = async (t, s, body = { way: 'brave', target: 'https://github.com/dwmkerr/google-it' }) => {
  const r = await handle(t.ctx, req(`${G}/api/checkout`, { body }));
  const call = s.calls.at(-1);
  return { r, call, token: call?.body.get('success_url')?.split('/').pop() };
};
async function webhook(t, session, id = 'evt_1') {
  const raw = JSON.stringify({ id, type: 'checkout.session.completed', data: { object: session } });
  const ts = Math.floor(t.ctx.now() / 1000);
  return handle(t.ctx, new Request(`${SITE}/projects/api/billing/stripe-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${ts},v1=${await hmacHex(WHSEC, `${ts}.${raw}`)}` }, body: raw }));
}

test('the price comes from the payment service; the ways are the ones of the page', async () => {
  const t = await makeTestCtx();
  const s = stub(t);
  assert.deepEqual(await (await handle(t.ctx, req(`${G}/api/price`, { method: 'GET' }))).json(), { price: '$19' });
  assert.equal(s.calls[0].path, `/prices/${PRICE_IDS.whole_fix}`);
  await handle(t.ctx, req(`${G}/api/price`, { method: 'GET' }));
  assert.equal(s.calls.length, 1, 'kept for ten minutes');
  const t2 = await makeTestCtx();
  stub(t2, { active: false, type: 'one_time', currency: 'usd', unit_amount: 1900 });
  t2.ctx.env.PRICE_WHOLE_FIX = 'price_off';
  assert.deepEqual(await (await handle(t2.ctx, req(`${G}/api/price`, { method: 'GET' }))).json(), { price: null }, 'an inactive price is not on sale');
  assert.deepEqual([...FIXES['google-custom-search'].ways].sort(), Object.keys(WAY_NAMES).sort());
  assert.deepEqual([...FIXES['openai-tts-whisper'].ways].sort(), [...WAYS].sort());
  assert.deepEqual(FIXES['firebase-dynamic-links'].ways, ['own']);
  assert.deepEqual(FIXES['gemini-flash-vertex'].ways, GEMINI_WAYS);
});

test('checkout without an account: one payment, terms named, only a hash of the address kept', async () => {
  const t = await makeTestCtx();
  const s = stub(t);
  const { r, call, token } = await buy(t, s);
  assert.equal(r.status, 200);
  assert.match((await r.json()).url, /^https:\/\/checkout\.stripe\.com\//);
  assert.equal(call.body.get('mode'), 'payment');
  assert.equal(call.body.get('line_items[0][price]'), PRICE_IDS.whole_fix);
  assert.equal(call.body.get('metadata[target]'), 'dwmkerr/google-it');
  assert.match(call.body.get('custom_text[submit][message]'), /no renewal.*scriptsold\.com\/terms.*No refunds/);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const row = t.db.row('SELECT * FROM fix_purchases');
  assert.equal(row.token_hash.length, 64);
  assert.ok(!JSON.stringify(row).includes(token));
  assert.equal((await handle(t.ctx, req(`${G}/api/checkout`, { body: { way: 'brave' }, origin: 'https://evil.example' }))).status, 403);
  assert.equal((await handle(t.ctx, req(`${G}/api/checkout`, { body: { way: 'other' } }))).status, 400);
  assert.equal((await handle(t.ctx, req(`${G}/api/checkout`, { body: { way: 'brave', target: 'not a repository' } }))).status, 400);
  assert.equal((await buy(t, s, { way: 'agent' })).r.status, 200, 'without a repository: a private project');
});

test('the paid page opens once paid, by the webhook or by asking, and the year of Pro belongs to the paying address', async () => {
  const t = await makeTestCtx();
  const s = stub(t);
  const { token } = await buy(t, s);
  const ask = (tok) => handle(t.ctx, req(`${G}/api/purchase`, { body: { token: tok } }));
  assert.equal((await ask(token)).status, 402);
  assert.equal((await ask('x'.repeat(43))).status, 404);
  assert.equal((await ask("' OR 1=1")).status, 404);
  const session = [...s.sessions.values()][0];
  Object.assign(session, { payment_status: 'paid', customer_details: { email: 'Buyer@Example.com' } });
  const d = await (await ask(token)).json();
  assert.equal(d.paid, true);
  assert.equal(d.target, 'dwmkerr/google-it');
  assert.equal(d.email, 'B...@example.com'.toLowerCase());
  const first = t.db.row('SELECT * FROM fix_purchases');
  assert.equal(first.pro_until, yearOn(first.paid_at));
  assert.equal((await webhook(t, session)).status, 200);
  assert.deepEqual(t.db.row('SELECT * FROM fix_purchases'), first, 'the webhook after it changes nothing');

  assert.equal(await planOf(t.ctx, { email: 'buyer@example.com', plan: 'free' }), 'pro');
  assert.equal(await planOf(t.ctx, { email: 'other@example.com', plan: 'free' }), 'free');
  assert.equal(await planOf(t.ctx, { email: 'buyer@example.com', plan: 'team' }), 'team');
  await t.db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES ('buyer@example.com', 'confirmed', '2026-12-29T00:00:00Z'), ('other@example.com', 'confirmed', '2026-12-29T00:00:00Z')").run();
  await t.db.prepare("UPDATE fix_purchases SET pro_until = '2099-01-01T00:00:00.000Z'").run();
  assert.deepEqual(t.db.rows(`SELECT s.email FROM subscribers s WHERE ${PAID_SQL}`).map((x) => x.email), ['buyer@example.com']);
  await t.db.prepare("UPDATE fix_purchases SET pro_until = '2020-01-01T00:00:00.000Z'").run();
  assert.equal(await planOf(t.ctx, { email: 'buyer@example.com', plan: 'free' }), 'free', 'the year ends by itself');
  assert.equal(t.db.rows(`SELECT s.email FROM subscribers s WHERE ${PAID_SQL}`).length, 0);
});

test('the webhook alone marks it paid; an unpaid or foreign session does not', async () => {
  const t = await makeTestCtx();
  const s = stub(t);
  await buy(t, s);
  const session = { ...[...s.sessions.values()][0], customer_details: { email: 'a@b.co' } };
  await webhook(t, session, 'evt_a');
  assert.equal(t.db.row('SELECT paid_at FROM fix_purchases').paid_at, null, 'not paid');
  await webhook(t, { ...session, payment_status: 'paid', metadata: { ...session.metadata, app: 'other' } }, 'evt_b');
  assert.equal(t.db.row('SELECT paid_at FROM fix_purchases').paid_at, null, 'another product');
  await webhook(t, { ...session, payment_status: 'paid' }, 'evt_c');
  assert.ok(t.db.row('SELECT paid_at FROM fix_purchases').paid_at);
  assert.equal(t.db.row('SELECT email FROM fix_purchases').email, 'a@b.co');
});

test('the paid page is never kept, not indexed, sends no address on and counts nothing', async () => {
  const t = await makeTestCtx();
  const html = readFileSync(new URL('../public/google-custom-search/whole-fix.html', import.meta.url), 'utf8');
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (r) => (new URL(r.url).pathname === `${G}/whole-fix` ? new Response(html, { headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 })) } };
  const r = await handle(t.ctx, req(`${G}/fix/${'a'.repeat(43)}`, { method: 'GET' }));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.doesNotMatch(html, /ph\.js|posthog|\$\d/);
  for (const m of html.slice(html.indexOf('<main')).matchAll(/<(a|button|input)\b[^>]*>/g)) assert.match(m[0], / title="/, m[0]);
  assert.equal((await handle(t.ctx, req(`${G}/fix/short`, { method: 'GET' }))).status, 404);
  assert.equal(yearOn('2028-02-29T10:00:00.000Z'), '2029-03-01T10:00:00.000Z');
});

test('row 7306: the same step for the OpenAI speech page: its own ways, its own addresses, the same price', async () => {
  const O = '/openai-tts-whisper';
  const t = await makeTestCtx();
  const s = stub(t);
  assert.deepEqual(await (await handle(t.ctx, req(`${O}/api/price`, { method: 'GET' }))).json(), { price: '$19' });
  assert.equal((await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'brave' } }))).status, 400, 'a way of the other page');
  assert.equal((await handle(t.ctx, req(`${G}/api/checkout`, { body: { way: 'chat.openai' } }))).status, 400);
  const r = await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'chat.groq', target: 'https://github.com/a/b' } }));
  assert.equal(r.status, 200);
  const { body } = s.calls.at(-1);
  assert.equal(body.get('line_items[0][price]'), PRICE_IDS.whole_fix);
  assert.equal(body.get('metadata[api]'), 'openai-tts-whisper');
  assert.match(body.get('success_url'), /^https:\/\/scriptsold\.com\/openai-tts-whisper\/fix\/[\w-]{43}$/);
  assert.equal(body.get('cancel_url'), 'https://scriptsold.com/openai-tts-whisper/?repo=a%2Fb');
  assert.match(body.get('payment_intent_data[description]'), /OpenAI speech and transcription in a\/b/);
  Object.assign([...s.sessions.values()][0], { payment_status: 'paid', customer_details: { email: 'x@example.com' } });
  const d = await (await handle(t.ctx, req(`${O}/api/purchase`, { body: { token: body.get('success_url').split('/').pop() } }))).json();
  assert.deepEqual([d.paid, d.api, d.way, d.target], [true, 'openai-tts-whisper', 'chat.groq', 'a/b']);
  assert.match((await (await fixLink(t.ctx, 'x@example.com', (await fixesOf(t.ctx, 'x@example.com'))[0].id)).json()).url, /^\/openai-tts-whisper\/fix\/[\w-]{43}$/);
  const asked = [];
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (q) => { asked.push(new URL(q.url).pathname); return new Response('ok'); } } };
  assert.equal((await handle(t.ctx, req(`${O}/fix/${'a'.repeat(43)}`, { method: 'GET' }))).status, 200);
  assert.deepEqual(asked, ['/openai-tts-whisper/whole-fix']);
});

test('row 7310: the same step for the image model page, whose address holds a digit', async () => {
  const O = '/openai-gpt-image-2';
  const t = await makeTestCtx();
  const s = stub(t);
  assert.deepEqual(await (await handle(t.ctx, req(`${O}/api/price`, { method: 'GET' }))).json(), { price: '$19' });
  assert.equal((await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'chat.openai' } }))).status, 400);
  assert.equal((await handle(t.ctx, req(`${O}/api/nothing`, { method: 'GET' }))).status, 404);
  assert.equal((await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'flare' } }))).status, 200);
  const { body } = s.calls.at(-1);
  assert.match(body.get('success_url'), /^https:\/\/scriptsold\.com\/openai-gpt-image-2\/fix\/[\w-]{43}$/);
  const asked = [];
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (q) => { asked.push(new URL(q.url).pathname); return new Response('ok'); } } };
  assert.equal((await handle(t.ctx, req(`${O}/fix/${'a'.repeat(43)}`, { method: 'GET' }))).status, 200);
  assert.deepEqual(asked, ['/openai-gpt-image-2/whole-fix']);
});

test('row 7307: the same step for the gpt-4o page', async () => {
  const O = '/gpt-4o';
  const t = await makeTestCtx();
  const s = stub(t);
  assert.deepEqual(await (await handle(t.ctx, req(`${O}/api/price`, { method: 'GET' }))).json(), { price: '$19' });
  assert.equal((await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'chat.openai' } }))).status, 400);
  assert.equal((await handle(t.ctx, req(`${O}/api/nothing`, { method: 'GET' }))).status, 404);
  assert.equal((await handle(t.ctx, req(`${O}/api/checkout`, { body: { way: 'luna' } }))).status, 200);
  const { body } = s.calls.at(-1);
  assert.match(body.get('success_url'), /^https:\/\/scriptsold\.com\/gpt-4o\/fix\/[\w-]{43}$/);
  const asked = [];
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (q) => { asked.push(new URL(q.url).pathname); return new Response('ok'); } } };
  assert.equal((await handle(t.ctx, req(`${O}/fix/${'a'.repeat(43)}`, { method: 'GET' }))).status, 200);
  assert.deepEqual(asked, ['/gpt-4o/whole-fix']);
});
