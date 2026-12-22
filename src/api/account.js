// Using a link, the account page's data, changing the list, deleting the account, and the "request a service" form.
import { apiError, clearSessionCookieFor, json, readJson, sameOrigin, sessionCookieFor } from '../lib/http.js';
import { headline } from '../emails/alert.js';
import { formPrelude } from './links.js';
import { createSession, destroySession, sessionSubscriber } from '../lib/session.js';
import { unsuppress } from '../lib/email-address.js';
import { parseToken, verifyToken } from '../lib/tokens.js';
import { minusHours, nowIso } from '../lib/time.js';
import { limitsOf, planOf, upgradeError } from '../lib/plan.js';
import { stripeCall } from '../lib/stripe.js';
import { checkWebhookUrl, postWebhook, signingSecret, TEST_GAP_SECONDS } from '../lib/webhook.js';

const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';

// Uses a confirm or sign-in token once. The row is marked used in the same statement that checks it is
// unused and unexpired, so two requests with the same token cannot both succeed.
async function consume(ctx, purpose, token) {
  const p = parseToken(token);
  if (!p) return null;
  const row = await ctx.db.prepare('SELECT * FROM tokens WHERE id = ? AND purpose = ?').bind(p.id, purpose).first();
  if (!row || !(await verifyToken(ctx.env.APP_SECRET, purpose, token, row.subscriber_id))) return null;
  const iso = nowIso(ctx);
  const r = await ctx.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?').bind(iso, row.id, iso).run();
  if (r.meta.changes !== 1) return null;
  return ctx.db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(row.subscriber_id).first();
}

async function watchList(ctx, subscriberId) {
  const r = await ctx.db.prepare('SELECT s.id, s.name, s.status, s.date, s.source_url, s.source_read_on, w.created_at AS added FROM watches w JOIN services s ON s.id = w.service_id WHERE w.subscriber_id = ? ORDER BY s.name').bind(subscriberId).all();
  return r.results;
}

async function sentList(ctx, subscriberId) {
  const rows = (await ctx.db.prepare("SELECT payload_json, sent_at FROM outbox WHERE subscriber_id = ? AND kind = 'alert' AND status = 'accepted' ORDER BY id DESC LIMIT 20").bind(subscriberId).all()).results;
  const out = [];
  for (const row of rows) {
    const ids = JSON.parse(row.payload_json).eventIds || [];
    if (!ids.length) continue;
    const ev = (await ctx.db.prepare(`SELECT e.*, s.name FROM service_events e JOIN services s ON s.id = e.service_id WHERE e.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
    out.push({ sent_at: row.sent_at, items: ev.map((e) => ({ service: e.name, change: headline({ kind: e.kind, old: e.old_json ? JSON.parse(e.old_json) : null, new: JSON.parse(e.new_json) }) })) });
  }
  return out;
}

async function startSession(ctx, request, subscriber, extra) {
  const value = await createSession(ctx, subscriber.id);
  return json({ ok: true, ...extra }, 200, { 'set-cookie': sessionCookieFor(request, value) });
}

export async function confirm(ctx, request) {
  const pre = await formPrelude(ctx, request);
  if (pre.response) return pre.response;
  const sub = await consume(ctx, 'confirm', pre.body.token);
  if (!sub || !['pending', 'confirmed'].includes(sub.status)) return apiError(400, BAD_LINK);
  if (sub.status === 'pending') {
    await ctx.db.prepare("UPDATE subscribers SET status = 'confirmed', confirmed_at = ?, pending_until = NULL WHERE id = ? AND status = 'pending'").bind(nowIso(ctx), sub.id).run();
    await unsuppress(ctx, sub.email); // a person who unsubscribed and now confirmed again asked for this twice
  }
  return startSession(ctx, request, sub, { watches: await watchList(ctx, sub.id) });
}

export async function createSessionFromLink(ctx, request) {
  const pre = await formPrelude(ctx, request);
  if (pre.response) return pre.response;
  const sub = await consume(ctx, 'signin', pre.body.token);
  if (!sub || sub.status !== 'confirmed') return apiError(400, BAD_LINK);
  return startSession(ctx, request, sub, {});
}

async function requireSession(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in to see your list.') };
}

// GET /api/whoami: the address of the signed-in person, for the page header. With no cookie it answers without touching
// the database. Never cached.
export async function whoami(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  return sub ? json({ email: sub.email }) : apiError(401, 'Not signed in.');
}
export async function me(ctx, request) {
  const s = await requireSession(ctx, request);
  if (s.response) return s.response;
  return json({ email: s.sub.email, watches: await watchList(ctx, s.sub.id), sent: await sentList(ctx, s.sub.id), webhook: await webhookView(ctx, s.sub.id) });
}

export async function changeWatches(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await requireSession(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const known = new Set(ctx.registry.apis.map((a) => a.id));
  const list = (v) => (Array.isArray(v) ? [...new Set(v)] : []);
  const add = list(body.value.add);
  const remove = list(body.value.remove);
  if ([...add, ...remove].some((id) => typeof id !== 'string' || !known.has(id)) || add.length + remove.length > 100) return apiError(400, 'One of those services is not on the list. Reload the page and try again.');
  const iso = nowIso(ctx);
  await ctx.db.batch([
    ...add.map((id) => ctx.db.prepare('INSERT OR IGNORE INTO watches (subscriber_id, service_id, created_at) VALUES (?, ?, ?)').bind(s.sub.id, id, iso)),
    ...remove.map((id) => ctx.db.prepare('DELETE FROM watches WHERE subscriber_id = ? AND service_id = ?').bind(s.sub.id, id)),
  ]);
  return json({ ok: true, watches: await watchList(ctx, s.sub.id) });
}

export async function deleteAccount(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await requireSession(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  if (body.value.confirm !== true) return apiError(400, 'Confirm that you want to delete the account and everything stored with it.');
  const id = s.sub.id;
  // Row 6169: a paid plan is cancelled at Stripe first, so a deleted account is never charged again.
  if (s.sub.stripe_subscription_id) {
    const c = await stripeCall(ctx, 'DELETE', `/subscriptions/${encodeURIComponent(s.sub.stripe_subscription_id)}`);
    if (c.status !== 200 && !(c.status === 404 || c.data?.error?.code === 'resource_missing')) return apiError(502, 'Your paid plan could not be cancelled just now, so the account was not deleted. Try again in a minute.');
  }
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM team_members WHERE owner_id = ?').bind(id),
    // Row 6225: before the projects go, so the subquery still finds them.
    ctx.db.prepare("DELETE FROM vendor_notice_reach WHERE kind = 'watcher' AND ref_id = ?").bind(id),
    ctx.db.prepare("DELETE FROM vendor_notice_reach WHERE kind = 'project' AND ref_id IN (SELECT id FROM projects WHERE subscriber_id = ?)").bind(id),
    ctx.db.prepare('DELETE FROM sessions WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM tokens WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM watches WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM delivered_events WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM outbox WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM compliance_packs WHERE project_id IN (SELECT id FROM projects WHERE subscriber_id = ?)').bind(id),   // row 6227
    ctx.db.prepare('DELETE FROM compliance_fields WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM projects WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM project_changes WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM webhooks WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM brands WHERE subscriber_id = ?').bind(id),   // row 6043
    ctx.db.prepare('DELETE FROM moves WHERE subscriber_id = ?').bind(id),   // row 6260: a team's moves and their records go with the owner
    ctx.db.prepare('DELETE FROM move_records WHERE subscriber_id = ?').bind(id),
    // Row 6225: the domain claims go; notices already published stay, as public statements of that domain.
    ctx.db.prepare('DELETE FROM vendor_claims WHERE subscriber_id = ?').bind(id),
    ctx.db.prepare('DELETE FROM subscribers WHERE id = ?').bind(id),
  ]);
  // Row 6043: the white-label logo (BRAND KV) goes with the account.
  if (ctx.env.BRAND) { await ctx.env.BRAND.delete(`logo:${id}:png`); await ctx.env.BRAND.delete(`logo:${id}:jpg`); }
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookieFor(request) });
}

// ---- Row 6006: one webhook per account, on the manage page ----
// What the owner sees: the address, its state and the signing secret. Shown only to the signed-in owner.
async function webhookView(ctx, subscriberId) {
  const h = await ctx.db.prepare('SELECT * FROM webhooks WHERE subscriber_id = ?').bind(subscriberId).first();
  if (!h) return null;
  return { url: h.url, slack: new URL(h.url).hostname === 'hooks.slack.com', paused: Boolean(h.paused_at), paused_at: h.paused_at, failures: h.failures, last_at: h.last_at, last_status: h.last_status, last_error: h.last_error, signing_secret: await signingSecret(ctx.env, h) };
}

// POST /api/webhook { url }: saves the address (a new one, or the same one again to resume after a pause, which also
// makes a new signing secret). { url: '' } or null removes it.
export async function saveWebhook(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await requireSession(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const raw = body.value.url;
  if (raw === null || raw === '' || raw === undefined) {
    await ctx.db.prepare('DELETE FROM webhooks WHERE subscriber_id = ?').bind(s.sub.id).run();
    return json({ ok: true, webhook: null });
  }
  const c = checkWebhookUrl(raw);
  if (c.error) return apiError(400, c.error);
  if (!limitsOf(await planOf(ctx, s.sub)).webhook) return json(upgradeError('Slack and webhook alerts come with Pro and Team. Email alerts stay free.', 'pro'), 403);
  await ctx.db.prepare('INSERT INTO webhooks (subscriber_id, url, created_at, failures) VALUES (?, ?, ?, 0) ON CONFLICT (subscriber_id) DO UPDATE SET url = excluded.url, created_at = excluded.created_at, failures = 0, paused_at = NULL, last_at = NULL, last_status = NULL, last_error = NULL')
    .bind(s.sub.id, c.url, nowIso(ctx)).run();
  return json({ ok: true, webhook: await webhookView(ctx, s.sub.id) });
}

// POST /api/webhook/test: one signed test message, at most one every 30 seconds. Its result is shown, and does not
// count towards the pause.
export async function testWebhook(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await requireSession(ctx, request);
  if (s.response) return s.response;
  const hook = await ctx.db.prepare('SELECT * FROM webhooks WHERE subscriber_id = ?').bind(s.sub.id).first();
  if (!hook) return apiError(400, 'Save a webhook address first.');
  const iso = nowIso(ctx);
  const since = new Date(ctx.now() - TEST_GAP_SECONDS * 1000).toISOString();
  const claim = await ctx.db.prepare('UPDATE webhooks SET last_test_at = ? WHERE subscriber_id = ? AND (last_test_at IS NULL OR last_test_at < ?)').bind(iso, s.sub.id, since).run();
  if (claim.meta.changes !== 1) return apiError(429, `Wait ${TEST_GAP_SECONDS} seconds between tests.`);
  const r = await postWebhook(ctx, hook, { type: 'test', sent_at: iso, items: [] });
  return json({ ok: r.ok, status: r.status, error: r.error });
}

export async function logout(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  await destroySession(ctx, request);
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookieFor(request) });
}

// The "request a service" form: a name and an optional https address, no email, at most 50 a day in all.
export async function requestService(ctx, request) {
  const pre = await formPrelude(ctx, request);
  if (pre.response) return pre.response;
  const name = typeof pre.body.name === 'string' ? pre.body.name.trim() : '';
  if (name.length < 2 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) return apiError(400, 'Enter the name of the service, 2 to 100 characters.');
  let url = null;
  if (pre.body.url !== undefined && pre.body.url !== null && pre.body.url !== '') {
    try { const u = new URL(String(pre.body.url)); if (u.protocol !== 'https:' || String(pre.body.url).length > 200) throw new Error('x'); url = u.toString(); } catch { return apiError(400, 'If you add an address, it must be an https address of at most 200 characters.'); }
  }
  const today = Number(await ctx.db.prepare('SELECT count(*) AS n FROM service_requests WHERE created_at > ?').bind(minusHours(ctx, 24)).first('n'));
  if (today >= 50) return apiError(429, 'Too many requests today. Try again tomorrow.');
  await ctx.db.prepare('INSERT INTO service_requests (name, url, created_at) VALUES (?, ?, ?)').bind(name, url, nowIso(ctx)).run();
  return json({ ok: true, message: 'Thank you. The maintainer will look at it.' }, 202);
}
