// Row 6169: plans and payments. Stripe is stubbed: no test reaches Stripe. Covers the plan limits (watched projects and
// companies, exit-plan pack, weekly vs daily re-checks), Checkout, the signed Stripe webhook, Team seats and the
// one-off company pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { runTick } from '../src/jobs/tick.js';
import { hmacHex } from '../src/lib/crypto.js';
import { formEncode, verifyStripeSignature } from '../src/lib/stripe.js';
import { PRICE_IDS, planForPrice, watchLimit } from '../src/lib/plan.js';
import { privateAllowed, fixitJobFor } from '../src/api/fixit.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const WHSEC = 'whsec_test_not_real';

// Stripe stub: records each call; Checkout Sessions get an id and a url; a session or subscription can be read back.
function stubStripe(t) {
  const calls = [];
  const sessions = new Map();
  const subs = new Map();
  const base = t.ctx.fetch;
  t.ctx.env = { ...t.ctx.env, STRIPE_SECRET_KEY: 'sk_test_not_real', STRIPE_WEBHOOK_SECRET: WHSEC };
  t.ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.stripe.com/')) {
      if (/registry\.npmjs\.org|endoflife\.date|codeload|githubusercontent|api\.github\.com/.test(u)) return new Response('{}', { status: 404 });
      return base(url, init);
    }
    const body = new URLSearchParams(init.body || '');
    calls.push({ method: init.method, path: u.slice('https://api.stripe.com/v1'.length), body, auth: init.headers.authorization });
    if (init.method === 'POST' && u.endsWith('/checkout/sessions')) {
      const id = `cs_test_${calls.length}`;
      const s = { id, url: `https://checkout.stripe.com/c/pay/${id}`, payment_status: 'unpaid', metadata: {} };
      for (const [k, v] of body) { const m = /^metadata\[(\w+)\]$/.exec(k); if (m) s.metadata[m[1]] = v; }
      sessions.set(id, s);
      return Response.json(s);
    }
    let m = /\/checkout\/sessions\/([\w]+)$/.exec(u);
    if (m && sessions.has(m[1])) return Response.json(sessions.get(m[1]));
    m = /\/subscriptions\/([\w]+)$/.exec(u);
    if (m && subs.has(m[1])) return Response.json(subs.get(m[1]));
    if (u.endsWith('/billing_portal/sessions')) return Response.json({ url: 'https://billing.stripe.com/p/session/test' });
    return Response.json({ error: { message: 'not stubbed' } }, { status: 404 });
  };
  return { calls, sessions, subs };
}

function siteReq(path, { method = 'POST', body, cookie, origin = SITE, headers = {}, raw } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9', ...headers };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: method === 'GET' || method === 'HEAD' ? undefined : raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined });
}

async function signUp(t, email = 'buyer@example.com') {
  await handle(t.ctx, siteReq('/projects/api/signin', { body: { email } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, siteReq('/projects/api/confirm', { body: { token } }));
  return c.headers.get('set-cookie').split(';')[0];
}
const subId = (t, email = 'buyer@example.com') => t.db.row('SELECT id FROM subscribers WHERE email = ?', email).id;

async function signedEvent(t, event, secret = WHSEC) {
  const raw = JSON.stringify(event);
  const ts = Math.floor(t.ctx.now() / 1000);
  const sig = await hmacHex(secret, `${ts}.${raw}`);
  return handle(t.ctx, siteReq('/projects/api/billing/stripe-webhook', { raw, origin: null, headers: { 'stripe-signature': `t=${ts},v1=${sig}`, 'content-type': 'application/json' } }));
}
const subscription = (id, sub, price, status = 'active') => ({ id, object: 'subscription', status, customer: 'cus_test_1', current_period_end: 1800000000, metadata: { app: 'scriptsold', subscriber_id: String(sub) }, items: { data: [{ price: { id: price } }] } });

test('plans: price ids map to plans; Stripe form encoding of nested params', () => {
  assert.deepEqual(planForPrice({}, PRICE_IDS.pro_monthly), { plan: 'pro', cycle: 'monthly' });
  assert.deepEqual(planForPrice({}, PRICE_IDS.team_annual), { plan: 'team', cycle: 'annual' });
  assert.equal(planForPrice({}, PRICE_IDS.exit_pack), null);
  assert.equal(planForPrice({}, 'price_other_product'), null);
  const f = formEncode({ mode: 'subscription', line_items: [{ price: 'p1', quantity: 1 }], metadata: { app: 'scriptsold' } }).toString();
  assert.equal(f, 'mode=subscription&line_items%5B0%5D%5Bprice%5D=p1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Bapp%5D=scriptsold');
  assert.equal(watchLimit('free', 'vendor').max, 3);
  assert.equal(watchLimit('free', 'repo').max, 1);
  assert.equal(watchLimit('pro', 'repo').max, 10);
  assert.equal(watchLimit('pro', 'game').max, 50);
  assert.equal(watchLimit('team', 'vendor').max, 200);
});

test('plans: the Stripe signature must match and be fresh', async () => {
  const raw = '{"id":"evt_1"}';
  const now = Date.UTC(2026, 11, 21);
  const ts = Math.floor(now / 1000);
  const sig = await hmacHex(WHSEC, `${ts}.${raw}`);
  assert.equal(await verifyStripeSignature(WHSEC, raw, `t=${ts},v1=${sig}`, now), true);
  assert.equal(await verifyStripeSignature(WHSEC, raw, `t=${ts},v1=${sig}`, now + 600000), false, 'older than 5 minutes');
  assert.equal(await verifyStripeSignature(WHSEC, `${raw} `, `t=${ts},v1=${sig}`, now), false, 'a changed body');
  assert.equal(await verifyStripeSignature('', raw, `t=${ts},v1=${sig}`, now), false, 'no secret set');
});

test('plans: Free watches 3 companies and 1 project; the 4th company is refused with an upgrade to Pro', async () => {
  const t = await makeTestCtx();
  stubStripe(t);
  const cookie = await signUp(t);
  for (const d of ['stripe.com', 'twilio.com', 'segment.com']) {
    const r = await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'vendor', target: d, watch: true }, cookie }))).json();
    assert.equal(r.project.watched, true, d);
    assert.equal(r.watch_note, undefined, d);
  }
  const fourth = await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'vendor', target: 'mailgun.com', watch: true }, cookie }))).json();
  assert.equal(fourth.project.watched, false);
  assert.match(fourth.watch_note, /Free has 3 watched companies/);
  assert.equal(fourth.upgrade.plan, 'pro');
  const w = await handle(t.ctx, siteReq(`/projects/api/projects/${fourth.project.id}/watch`, { body: { on: true }, cookie }));
  assert.equal(w.status, 403);
  const wb = await w.json();
  assert.match(wb.error, /Free has 3 watched companies/);
  assert.equal(wb.upgrade.pricing, 'https://scriptsold.com/pricing');
  // a repository is counted apart from the companies: the first one is still watched
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie }))).json();
  assert.equal(me.plan, 'free');
  assert.deepEqual(me.limits, { projects: 25, watched: 1, companies: 3, exit_pack: false, webhook: false });
  // on Pro the 4th company is watched
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${fourth.project.id}/watch`, { body: { on: true }, cookie }))).status, 200);
});

test('plans: the exit-plan pack export is Pro and Team; Free gets 403 with an upgrade, also on a share link', async () => {
  const t = await makeTestCtx();
  stubStripe(t);
  const cookie = await signUp(t);
  const p = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'vendor', target: 'stripe.com' }, cookie }))).json()).project;
  const free = await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.exit-pack.zip`, { method: 'GET', cookie }));
  assert.equal(free.status, 403);
  assert.equal((await free.json()).upgrade.plan, 'pro');
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.csv`, { method: 'GET', cookie }))).status, 200, 'the other exports stay free');
  const share = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/share`, { body: { on: true }, cookie }))).json();
  const token = share.project.share_url.split('/').pop();
  assert.equal((await handle(t.ctx, siteReq(`/projects/share/${token}/export.exit-pack.zip`, { method: 'GET' }))).status, 403);
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();
  const pro = await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.exit-pack.zip`, { method: 'GET', cookie }));
  assert.equal(pro.status, 200);
  assert.equal(pro.headers.get('content-type'), 'application/zip');
  assert.equal((await handle(t.ctx, siteReq(`/projects/share/${token}/export.exit-pack.zip`, { method: 'GET' }))).status, 200);
});

test('plans: Checkout needs a session and opens a subscription for the chosen price; the webhook sets and ends the plan', async () => {
  const t = await makeTestCtx();
  const s = stubStripe(t);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/billing/checkout', { body: { plan: 'pro', cycle: 'monthly' } }))).status, 401);
  const cookie = await signUp(t);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/billing/checkout', { body: { plan: 'pro' }, cookie, origin: 'https://evil.example' }))).status, 403);
  const r = await handle(t.ctx, siteReq('/projects/api/billing/checkout', { body: { plan: 'team', cycle: 'annual' }, cookie }));
  assert.equal(r.status, 200);
  assert.match((await r.json()).url, /^https:\/\/checkout\.stripe\.com\//);
  const call = s.calls.at(-1);
  assert.equal(call.auth, 'Bearer sk_test_not_real');
  assert.equal(call.body.get('mode'), 'subscription');
  assert.equal(call.body.get('line_items[0][price]'), PRICE_IDS.team_annual);
  assert.equal(call.body.get('customer_email'), 'buyer@example.com');
  assert.equal(call.body.get('metadata[app]'), 'scriptsold');
  assert.equal(call.body.get('subscription_data[metadata][subscriber_id]'), String(subId(t)));
  assert.equal(call.body.get('success_url'), 'https://scriptsold.com/projects/?billing=done');

  // a bad signature is refused; another product's event is ignored
  const ev = { id: 'evt_1', type: 'customer.subscription.created', data: { object: subscription('sub_1', subId(t), PRICE_IDS.pro_monthly) } };
  assert.equal((await signedEvent(t, ev, 'whsec_wrong')).status, 400);
  const other = await (await signedEvent(t, { id: 'evt_0', type: 'customer.subscription.created', data: { object: { ...subscription('sub_x', subId(t), PRICE_IDS.pro_monthly), metadata: { app: 'mentionfox' } } } })).json();
  assert.equal(other.ignored, 'not scriptsold');
  assert.equal(t.db.row('SELECT plan FROM subscribers WHERE id = ?', subId(t)).plan, 'free');
  // created -> Pro; the same event again changes nothing
  assert.equal((await (await signedEvent(t, ev)).json()).plan, 'pro');
  assert.equal((await (await signedEvent(t, ev)).json()).duplicate, true);
  let row = t.db.row('SELECT * FROM subscribers WHERE id = ?', subId(t));
  assert.equal(row.plan, 'pro');
  assert.equal(row.plan_cycle, 'monthly');
  assert.equal(row.stripe_customer_id, 'cus_test_1');
  assert.equal(row.stripe_subscription_id, 'sub_1');
  assert.equal(row.plan_until, new Date(1800000000 * 1000).toISOString());
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie }))).json();
  assert.deepEqual(me.limits, { projects: 100, watched: 10, companies: 50, exit_pack: true, webhook: true });
  // a second Checkout while on a plan is refused; Manage billing opens the portal
  assert.equal((await handle(t.ctx, siteReq('/projects/api/billing/checkout', { body: { plan: 'team' }, cookie }))).status, 409);
  const portal = await handle(t.ctx, siteReq('/projects/api/billing/portal', { body: {}, cookie }));
  assert.equal((await portal.json()).url, 'https://billing.stripe.com/p/session/test');
  assert.equal(s.calls.at(-1).body.get('customer'), 'cus_test_1');
  assert.equal(s.calls.at(-1).body.get('configuration'), 'bpc_1Uoz0IGtJvMqFsfxxU7Zmv6j');
  // updated to Team, then deleted -> Free
  await signedEvent(t, { id: 'evt_2', type: 'customer.subscription.updated', data: { object: subscription('sub_1', subId(t), PRICE_IDS.team_monthly) } });
  assert.equal(t.db.row('SELECT plan FROM subscribers WHERE id = ?', subId(t)).plan, 'team');
  await signedEvent(t, { id: 'evt_3', type: 'customer.subscription.deleted', data: { object: subscription('sub_1', subId(t), PRICE_IDS.team_monthly, 'canceled') } });
  row = t.db.row('SELECT * FROM subscribers WHERE id = ?', subId(t));
  assert.equal(row.plan, 'free');
  assert.equal(row.stripe_subscription_id, null);
  assert.equal(row.stripe_customer_id, 'cus_test_1', 'the customer is kept for a later plan');
});

test('plans: checkout.session.completed reads the subscription and sets the plan', async () => {
  const t = await makeTestCtx();
  const s = stubStripe(t);
  await signUp(t);
  s.subs.set('sub_9', subscription('sub_9', subId(t), PRICE_IDS.pro_annual));
  const r = await (await signedEvent(t, { id: 'evt_9', type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'subscription', subscription: 'sub_9', customer: 'cus_test_1', metadata: { app: 'scriptsold', subscriber_id: String(subId(t)) } } } })).json();
  assert.equal(r.plan, 'pro');
  assert.equal(t.db.row('SELECT plan_cycle FROM subscribers WHERE id = ?', subId(t)).plan_cycle, 'annual');
});

test('plans: Team seats: up to 4 members get Team limits and see the owner\'s projects; the register export is Team only', async () => {
  const t = await makeTestCtx();
  stubStripe(t);
  const owner = await signUp(t, 'owner@example.com');
  await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'vendor', target: 'stripe.com' }, cookie: owner }));
  assert.equal((await handle(t.ctx, siteReq('/projects/api/billing/team', { body: { email: 'a@example.com' }, cookie: owner }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/register.csv', { method: 'GET', cookie: owner }))).status, 403);
  await t.db.prepare("UPDATE subscribers SET plan = 'team' WHERE email = 'owner@example.com'").run();
  for (const e of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']) assert.equal((await handle(t.ctx, siteReq('/projects/api/billing/team', { body: { email: e }, cookie: owner }))).status, 200, e);
  const fifth = await handle(t.ctx, siteReq('/projects/api/billing/team', { body: { email: 'e@example.com' }, cookie: owner }));
  assert.equal(fifth.status, 403);
  assert.match((await fifth.json()).error, /5 seats/);
  const member = await signUp(t, 'a@example.com');
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie: member }))).json();
  assert.equal(me.plan, 'team');
  assert.deepEqual(me.team_projects.map((p) => [p.name, p.owner]), [['stripe.com', 'owner@example.com']]);
  const csv = await handle(t.ctx, siteReq('/projects/api/register.csv', { method: 'GET', cookie: member }));
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /stripe\.com/);
  // removed -> back to Free
  await handle(t.ctx, siteReq('/projects/api/billing/team', { body: { email: 'a@example.com', remove: true }, cookie: owner }));
  assert.equal((await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie: member }))).json()).plan, 'free');
});

test('plans: Free re-checks a watched project weekly, Pro daily', async () => {
  const t = await makeTestCtx();
  stubStripe(t);
  const cookie = await signUp(t);
  const p = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'vendor', target: 'stripe.com', watch: true }, cookie }))).json()).project;
  const checkedAt = () => t.db.row('SELECT checked_at FROM projects WHERE id = ?', p.id).checked_at;
  const first = checkedAt();
  t.clock.hours(25);
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.equal(checkedAt(), first, 'Free: not again after a day');
  t.clock.days(6);
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const weekly = checkedAt();
  assert.notEqual(weekly, first, 'Free: again after a week');
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();
  t.clock.hours(25);
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.notEqual(checkedAt(), weekly, 'Pro: again after a day');
});

test('plans: the one-off company pack: Checkout without an account, then a download only once paid', async () => {
  const t = await makeTestCtx();
  const s = stubStripe(t);
  const r = await handle(t.ctx, siteReq('/doomsday/stripe.com/pack', { body: undefined, headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^https:\/\/checkout\.stripe\.com\//);
  const call = s.calls.at(-1);
  assert.equal(call.body.get('mode'), 'payment');
  assert.equal(call.body.get('line_items[0][price]'), PRICE_IDS.exit_pack);
  assert.equal(call.body.get('metadata[domain]'), 'stripe.com');
  const token = call.body.get('success_url').split('/').pop();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(t.db.rows('SELECT token_hash FROM pack_purchases')[0].token_hash.length, 64, 'only a hash of the link is kept');
  assert.equal((await handle(t.ctx, siteReq(`/doomsday/pack/${token}/download`, { method: 'GET' }))).status, 402, 'not paid yet');
  assert.equal((await handle(t.ctx, siteReq(`/doomsday/pack/${'x'.repeat(43)}`, { method: 'GET' }))).status, 404);
  // a pack form from another site is refused
  assert.equal((await handle(t.ctx, siteReq('/doomsday/stripe.com/pack', { origin: 'https://evil.example' }))).status, 403);
  // paid: Stripe says so when asked (the webhook may come later)
  [...s.sessions.values()][0].payment_status = 'paid';
  const page = await handle(t.ctx, siteReq(`/doomsday/pack/${token}`, { method: 'GET' }));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Download the pack/);
  const zip = await handle(t.ctx, siteReq(`/doomsday/pack/${token}/download`, { method: 'GET' }));
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  assert.match(zip.headers.get('content-disposition'), /stripe\.com-exit-pack\.zip/);
  assert.ok(t.db.rows('SELECT paid_at FROM pack_purchases')[0].paid_at);
});

test('plans: Fix-it on a private repository needs a paid plan of an account that turned it on', async () => {
  const t = await makeTestCtx();
  const job = fixitJobFor('push', { repository: { full_name: 'o/r', default_branch: 'main', private: true }, installation: { id: 5 }, ref: 'refs/heads/main', after: 'a'.repeat(40), commits: [] });
  assert.equal(job.private, true);
  assert.equal(fixitJobFor('push', { repository: { full_name: 'o/r', default_branch: 'main', private: false }, installation: { id: 5 }, ref: 'refs/heads/main', after: 'a'.repeat(40), commits: [] }).private, undefined);
  await t.db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES ('f@example.com', 'confirmed', '2026-12-21T00:00:00Z')").run();
  const id = t.db.row("SELECT id FROM subscribers WHERE email = 'f@example.com'").id;
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, created_at, updated_at, fixit_enabled) VALUES (?, 'repo', 'o/r', 'o/r', '{}', '2026-12-21T00:00:00Z', '2026-12-21T00:00:00Z', 1)").bind(id).run();
  assert.equal(await privateAllowed(t.ctx, 'o/r'), false);
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();
  assert.equal(await privateAllowed(t.ctx, 'O/R'), true);
});

test('plans: deleting an account with a paid plan cancels it at Stripe first', async () => {
  const t = await makeTestCtx();
  const s = stubStripe(t);
  const cookie = await signUp(t);
  await t.db.prepare("UPDATE subscribers SET plan = 'pro', stripe_subscription_id = 'sub_del', stripe_customer_id = 'cus_1'").run();
  s.subs.set('sub_del', { id: 'sub_del', status: 'canceled' });
  const r = await handle(t.ctx, siteReq('/api/me', { method: 'DELETE', body: { confirm: true }, cookie }));
  assert.equal(r.status, 200);
  const cancel = s.calls.find((c) => c.method === 'DELETE');
  assert.equal(cancel.path, '/subscriptions/sub_del');
  assert.equal(t.db.rows('SELECT id FROM subscribers').length, 0);
});
