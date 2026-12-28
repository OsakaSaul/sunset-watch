// Row 6169: paying for Scriptsold. Pro and Team subscriptions (Stripe Checkout), the Stripe webhook that sets the plan,
// Team seats, and the one-off exit-plan pack for one company from a Doomsday result.
// The Stripe account is shared with the other Fox products: every Scriptsold object carries metadata app=scriptsold and
// the webhook ignores everything else.
import { apiError, htmlResponse, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { fixLink, fixesOf, markFixPaid } from './whole-fix.js';   // row 7292
import { ACTIVE_STATES, PLAN_LIMITS, PLAN_NAMES, fixProUntil, limitsOf, planForPrice, planOf, priceId } from '../lib/plan.js';
import { stripeCall, verifyStripeSignature } from '../lib/stripe.js';
import { cleanVendorDomain } from '../lib/vendor-risk.js';
import { buildExitPack } from '../lib/exit-pack.js';
import { geoCheck } from '../lib/geo-check.js';   // row 6460
import { auditFresh, runAudit, topRisks } from '../lib/site-audit.js';   // row 6194
import { esc } from '../emails/common.js';

export const SITE = 'https://scriptsold.com';
const APP = 'scriptsold';
// Created 2026-12-21 for row 6169 on the live account (metadata app=scriptsold).
const PORTAL_CONFIG = 'bpc_1Uoz0IGtJvMqFsfxxU7Zmv6j';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

async function signedIn(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in first.') };
}

// GET /projects/api/billing: the plan in force, its limits and (for a Team owner) the members.
export async function billingStatus(ctx, request) {
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  const plan = await planOf(ctx, s.sub);
  const own = s.sub.plan && s.sub.plan !== 'free';
  const members = s.sub.plan === 'team' ? (await ctx.db.prepare('SELECT email FROM team_members WHERE owner_id = ? ORDER BY created_at').bind(s.sub.id).all()).results.map((r) => r.email) : [];
  const fixUntil = !own && plan === 'pro' ? await fixProUntil(ctx, s.sub.email) : null;   // row 7292
  return json({ plan, name: PLAN_NAMES[plan], fix_until: fixUntil, fixes: await fixesOf(ctx, s.sub.email), own, cycle: own ? s.sub.plan_cycle : null, until: own ? s.sub.plan_until : null, limits: limitsOf(plan), members, manage: Boolean(s.sub.stripe_customer_id) });
}

// Row 6204: both payment pages name the terms (scriptsold.com/terms) above the pay button. Plain text: consent_collection.terms_of_service
// would show the one account-wide terms URL from the Stripe dashboard, not this page.
export const CHECKOUT_TERMS = { submit: { message: 'By paying you agree to the Scriptsold terms at scriptsold.com/terms. No refunds. Subscriptions can be cancelled any time and run to the end of the period paid for.' } };

// POST /projects/api/billing/fix { id } -> { url } of the paid page (row 7315).
export async function openFix(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  return fixLink(ctx, s.sub.email, body.value.id);
}

// POST /projects/api/billing/checkout { plan: 'pro'|'team', cycle: 'monthly'|'annual' } -> { url } of a Stripe Checkout page.
export async function startCheckout(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const plan = body.value.plan === 'team' ? 'team' : body.value.plan === 'pro' ? 'pro' : null;
  const cycle = body.value.cycle === 'annual' ? 'annual' : 'monthly';
  if (!plan) return apiError(400, 'Choose Pro or Team.');
  if (s.sub.plan && s.sub.plan !== 'free' && s.sub.stripe_subscription_id) return apiError(409, `You are already on ${PLAN_NAMES[s.sub.plan]}. Use "Manage billing" to change plans.`);
  const params = {
    mode: 'subscription',
    line_items: [{ price: priceId(ctx.env, `${plan}_${cycle}`), quantity: 1 }],
    client_reference_id: String(s.sub.id),
    success_url: `${SITE}/projects/?billing=done`,
    cancel_url: `${SITE}/pricing?checkout=cancelled`,
    allow_promotion_codes: false,
    billing_address_collection: 'auto',
    metadata: { app: APP, subscriber_id: String(s.sub.id), plan, cycle },
    subscription_data: { metadata: { app: APP, subscriber_id: String(s.sub.id), plan, cycle }, description: `Scriptsold ${PLAN_NAMES[plan]}` },
    custom_text: CHECKOUT_TERMS,
    branding_settings: { display_name: 'Scriptsold' },   // row 7315
  };
  if (s.sub.stripe_customer_id) params.customer = s.sub.stripe_customer_id;
  else params.customer_email = s.sub.email;
  const r = await stripeCall(ctx, 'POST', '/checkout/sessions', params);
  if (r.status !== 200 || !r.data?.url) return apiError(502, 'The payment page could not be opened. Try again in a minute.');
  return json({ url: r.data.url });
}

// POST /projects/api/billing/portal -> { url } of Stripe's page to change the card, switch plans or cancel.
export async function openPortal(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  if (!s.sub.stripe_customer_id) return apiError(400, 'There is no paid plan on this account.');
  // The Scriptsold portal configuration (switch between the Pro and Team prices, cancel at the end of the period).
  const r = await stripeCall(ctx, 'POST', '/billing_portal/sessions', { customer: s.sub.stripe_customer_id, return_url: `${SITE}/projects/`, configuration: ctx.env.STRIPE_PORTAL_CONFIG || PORTAL_CONFIG });
  if (r.status !== 200 || !r.data?.url) return apiError(502, 'The billing page could not be opened. Try again in a minute.');
  return json({ url: r.data.url });
}

// POST /projects/api/billing/team { email, remove? }: a Team owner adds or removes a member (5 seats with the owner).
export async function changeTeam(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  if (s.sub.plan !== 'team') return json({ error: 'Seats come with the Team plan.', upgrade: { plan: 'team', name: 'Team', pricing: `${SITE}/pricing` } }, 403);
  const body = await readJson(request);
  if (body.response) return body.response;
  const email = String(body.value.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return apiError(400, 'Enter an email address, for example name@example.com.');
  if (body.value.remove === true) {
    await ctx.db.prepare('DELETE FROM team_members WHERE owner_id = ? AND email = ?').bind(s.sub.id, email).run();
  } else {
    if (email === s.sub.email) return apiError(400, 'That is your own address: you already have a seat.');
    const n = Number(await ctx.db.prepare('SELECT count(*) AS n FROM team_members WHERE owner_id = ?').bind(s.sub.id).first('n'));
    if (n >= PLAN_LIMITS.team.seats - 1) return apiError(403, `Team has ${PLAN_LIMITS.team.seats} seats, yours included. Remove a member first.`);
    await ctx.db.prepare('INSERT OR IGNORE INTO team_members (owner_id, email, created_at) VALUES (?, ?, ?)').bind(s.sub.id, email, nowIso(ctx)).run();
  }
  const members = (await ctx.db.prepare('SELECT email FROM team_members WHERE owner_id = ? ORDER BY created_at').bind(s.sub.id).all()).results.map((r) => r.email);
  return json({ ok: true, members });
}

// ---- The Stripe webhook ----

/** The subscriber a Stripe subscription belongs to: by its metadata, else by the customer id we stored. */
async function subscriberFor(ctx, subObj) {
  const id = Number(subObj?.metadata?.subscriber_id);
  if (Number.isFinite(id) && id > 0) {
    const row = await ctx.db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(id).first();
    if (row) return row;
  }
  if (subObj?.customer) return ctx.db.prepare('SELECT * FROM subscribers WHERE stripe_customer_id = ?').bind(String(subObj.customer)).first();
  return null;
}

/** Sets the plan from a Stripe subscription object. Exported for tests. */
export async function applySubscription(ctx, subObj) {
  const row = await subscriberFor(ctx, subObj);
  if (!row) return { ok: false, why: 'no subscriber' };
  // A second subscription that is not the stored one must not undo the stored one (an old one ending, say).
  if (row.stripe_subscription_id && row.stripe_subscription_id !== subObj.id && !ACTIVE_STATES.has(subObj.status)) return { ok: true, ignored: 'older subscription' };
  const price = subObj.items?.data?.[0]?.price?.id;
  const p = planForPrice(ctx.env, price);
  const active = p && ACTIVE_STATES.has(subObj.status);
  const until = subObj.current_period_end || subObj.items?.data?.[0]?.current_period_end;
  await ctx.db.prepare('UPDATE subscribers SET plan = ?, plan_cycle = ?, plan_until = ?, stripe_customer_id = ?, stripe_subscription_id = ? WHERE id = ?')
    .bind(active ? p.plan : 'free', active ? p.cycle : null, until ? new Date(until * 1000).toISOString() : null, String(subObj.customer || row.stripe_customer_id || ''), active ? subObj.id : null, row.id).run();
  return { ok: true, subscriber: row.id, plan: active ? p.plan : 'free' };
}

export async function stripeWebhook(ctx, request) {
  const raw = await request.text();
  if (raw.length > 512 * 1024) return apiError(413, 'Too large.');
  if (!(await verifyStripeSignature(ctx.env.STRIPE_WEBHOOK_SECRET, raw, request.headers.get('stripe-signature'), ctx.now()))) return apiError(400, 'The signature does not match.');
  let ev;
  try { ev = JSON.parse(raw); } catch { return apiError(400, 'Not JSON.'); }
  const obj = ev?.data?.object || {};
  if (obj.metadata?.app !== APP) return json({ ok: true, ignored: 'not scriptsold' });
  const first = await ctx.db.prepare('INSERT OR IGNORE INTO stripe_events (id, type, created_at) VALUES (?, ?, ?)').bind(String(ev.id), String(ev.type), nowIso(ctx)).run();
  if (first.meta.changes !== 1) return json({ ok: true, duplicate: true });
  let out = { ok: true };
  try {
    if (ev.type === 'checkout.session.completed' && obj.mode === 'subscription' && obj.subscription) {
      const sid = Number(obj.metadata?.subscriber_id);
      if (obj.customer && Number.isFinite(sid)) await ctx.db.prepare('UPDATE subscribers SET stripe_customer_id = ? WHERE id = ?').bind(String(obj.customer), sid).run();
      const sub = await stripeCall(ctx, 'GET', `/subscriptions/${encodeURIComponent(obj.subscription)}`);
      if (sub.status === 200) out = await applySubscription(ctx, { ...sub.data, metadata: { ...obj.metadata, ...sub.data.metadata } });
    } else if (ev.type === 'checkout.session.completed' && obj.mode === 'payment' && obj.metadata?.kind === 'exit_pack') {
      if (obj.payment_status === 'paid') await ctx.db.prepare('UPDATE pack_purchases SET paid_at = ?, email = ? WHERE session_id = ? AND paid_at IS NULL').bind(nowIso(ctx), obj.customer_details?.email || null, obj.id).run();
    } else if (ev.type === 'checkout.session.completed' && obj.mode === 'payment' && obj.metadata?.kind === 'whole_fix') {
      await markFixPaid(ctx, obj);
    } else if (ev.type === 'customer.subscription.created' || ev.type === 'customer.subscription.updated' || ev.type === 'customer.subscription.deleted') {
      out = await applySubscription(ctx, ev.type === 'customer.subscription.deleted' ? { ...obj, status: 'canceled' } : obj);
    }
  } catch (e) {
    // Let Stripe send it again.
    await ctx.db.prepare('DELETE FROM stripe_events WHERE id = ?').bind(String(ev.id)).run();
    return apiError(500, 'Not handled; send again.');
  }
  return json(out);
}

// ---- The one-off exit-plan pack for one company (from a Doomsday result) ----

// POST /doomsday/<domain>/pack: a Stripe Checkout page for the pack. No account needed.
export async function packCheckout(ctx, request, domain) {
  const d = cleanVendorDomain(domain);
  if (!d) return new Response('Not a website.', { status: 400 });
  const token = randomToken();
  const r = await stripeCall(ctx, 'POST', '/checkout/sessions', {
    mode: 'payment',
    line_items: [{ price: priceId(ctx.env, 'exit_pack'), quantity: 1 }],
    success_url: `${SITE}/doomsday/pack/${token}`,
    cancel_url: `${SITE}/doomsday/${d}`,
    customer_creation: 'if_required',
    metadata: { app: APP, kind: 'exit_pack', domain: d },
    payment_intent_data: { metadata: { app: APP, kind: 'exit_pack', domain: d }, description: `Scriptsold exit-plan pack: ${d}` },
    custom_text: { submit: { message: `This pack is for ${d}. ${CHECKOUT_TERMS.submit.message}` } },   // row 6207: the payment page named no company
    branding_settings: { display_name: 'Scriptsold' },   // row 7315
  });
  if (r.status !== 200 || !r.data?.url) return htmlResponse(`<!doctype html><meta charset="utf-8"><title>Not available</title><p>The payment page could not be opened. <a href="/doomsday/${esc(d)}">Back</a></p>`, 502);
  await ctx.db.prepare('INSERT INTO pack_purchases (session_id, domain, token_hash, created_at) VALUES (?, ?, ?, ?)').bind(r.data.id, d, await sha256Hex(token), nowIso(ctx)).run();
  return new Response(null, { status: 303, headers: { location: r.data.url, 'cache-control': 'no-store' } });
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** A paid purchase row for this token, asking Stripe when the webhook has not arrived yet. */
async function paidPack(ctx, token) {
  if (!TOKEN_RE.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await ctx.db.prepare('SELECT * FROM pack_purchases WHERE token_hash = ?').bind(hash).first();
  if (!row) return null;
  if (row.paid_at) return row;
  const r = await stripeCall(ctx, 'GET', `/checkout/sessions/${encodeURIComponent(row.session_id)}`);
  if (r.status === 200 && r.data?.payment_status === 'paid' && r.data?.metadata?.app === APP) {
    const iso = nowIso(ctx);
    await ctx.db.prepare('UPDATE pack_purchases SET paid_at = ?, email = ? WHERE token_hash = ?').bind(iso, r.data.customer_details?.email || null, hash).run();
    return { ...row, paid_at: iso };
  }
  return { ...row, unpaid: true };
}

/** The register items for one company: the company itself, with its warning signs, and its APIs that are ending. */
export function companyItems(d) {
  const signs = (d.doom?.findings || []).filter((f) => f.sign).map((f) => `${f.text}${f.date ? ` (${f.date})` : ''}`);
  const items = [{ key: `vendor:${d.domain}`, kind: 'vendor', name: d.name || d.domain, domain: d.domain, version: '', status: signs.length ? 'deprecated' : (d.parts?.complete ? 'ok' : 'unknown'), date: '', note: `${d.doom?.label || ''}${signs.length ? `. Warning signs: ${signs.join('; ')}` : ''}`.replace(/^\. /, ''), url: `${SITE}/doomsday/${d.domain}` }];
  for (const a of d.graveyard || []) items.push({ key: `api:${a.id}`, kind: 'api', name: a.name, version: '', status: a.status, date: a.date, note: '', url: a.url || '' });
  return items;
}

export async function packPage(ctx, request, token, { download = false, doomOf } = {}) {
  const row = await paidPack(ctx, token);
  const head = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
  if (!row) return new Response('Not found', { status: 404, headers: head });
  if (row.unpaid) return htmlResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Payment not finished</title></head><body><p>This payment is not finished yet. If you just paid, reload this page in a few seconds.</p><p><a href="/doomsday/${esc(row.domain)}">Back to ${esc(row.domain)}</a></p></body></html>`, 402, head);
  if (!download) return htmlResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your exit-plan pack for ${esc(row.domain)}</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Your exit-plan pack for ${esc(row.domain)}</h1><p>Thank you. The pack is a zip: the exit plan as a PDF report (risk score, top risks, critical items, tools to upgrade, an exit plan for each critical item, neglect signs, tool stack with a switch plan, register and exit plans, and an AI-search readiness check of the site), the same as CSV and JSON, ready-to-paste fixes for AI search, and a manifest with the SHA-256 of every file. It is made fresh from today's check each time you download it.</p><p><a href="/doomsday/pack/${esc(token)}/download" download style="display:inline-block;background:#e8590c;color:#fff;padding:.6rem 1.1rem;border-radius:6px;text-decoration:none">Download the pack</a></p><p>Keep this page's address: it is your download link.</p><p><a href="/doomsday/${esc(row.domain)}">Back to ${esc(row.domain)}</a></p></body></html>`, 200, head);
  const d = await doomOf(ctx, row.domain);
  // Row 6194: the site audit goes in the pack; read it now when this week's is missing (a paid download, once a week).
  let audit = d.audit && auditFresh(d.audit, ctx.now()) ? d.audit : null;
  if (!audit) audit = await runAudit(ctx, row.domain, d.name || null).catch(() => d.audit || null);
  const p = { kind: 'vendor', name: d.name || row.domain, target: row.domain };
  // Row 6460: AI-search readiness, read fresh for the paid download (robots.txt respected); a failure leaves it out.
  const geo = await geoCheck(ctx, `https://${row.domain}/`).catch(() => null);
  const pack = await buildExitPack(p, { checked_at: nowIso(ctx), items: companyItems(d) }, { apiOptions: Object.fromEntries((d.graveyard || []).map((a) => [a.id, a.options || []])), audit: audit || { domain: row.domain, checked_at: nowIso(ctx), neglect: [], tools: [], unread: ['its website (no answer)'] }, risks: topRisks({ doom: d.doom, graveyard: d.graveyard, audit }),
    // Row 6197: the same report as the free sample, headed "Exit plan: <company>".
    doom: d.doom, graveyard: d.graveyard || [], domain: row.domain, companyName: d.name || row.domain, heading: `Exit plan: ${d.name || row.domain}`, geo });
  return new Response(pack.zip, { headers: { ...head, 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${row.domain.replace(/[^a-z0-9.-]/g, '-')}-exit-pack.zip"`, 'x-pack-hash': pack.pack_hash } });
}
