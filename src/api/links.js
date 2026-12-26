// POST /api/subscribe and POST /api/signin: both end in an email with a link, and both answer the same way
// whether or not the address is known, so the forms cannot be used to find out who is subscribed.
// The answer says "sending", never "sent": the email is queued, and the cron retries if the first try fails.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { BLOCKS_EVERYTHING, normalizeEmail, suppressionReason } from '../lib/email-address.js';
import { attemptNow, queueStatement } from '../lib/outbox.js';
import { formLimiter } from '../lib/limits.js';
import { isGitHubTarget, parseRepoTarget } from '../lib/repo-host.js';
import { checkAddress } from './site-scan.js';
import { nowIso, plusDays, plusHours, plusMinutes, minusHours } from '../lib/time.js';

export const NEUTRAL = 'If that address can receive email, we are sending a link now. It can take a few minutes to arrive. You can ask for up to 3 links a day.';
export const LINKS_PER_DAY = 3;

// Checks every form request the same way: same origin, then the per-network limit, then a JSON body.
export async function formPrelude(ctx, request) {
  if (!sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.limiter || formLimiter).hit(ip, ctx.now())) return { response: apiError(429, 'Too many requests from this network. Try again in an hour.', { 'retry-after': '3600' }) };
  const body = await readJson(request);
  if (body.response) return { response: body.response };
  return { body: body.value };
}

async function linkEmailsLast24h(ctx, email) {
  return Number(await ctx.db.prepare("SELECT count(*) AS n FROM outbox WHERE to_email = ? AND kind IN ('confirm', 'signin') AND created_at > ?").bind(email, minusHours(ctx, 24)).first('n'));
}

async function newToken(ctx, subscriberId, purpose, expiresAt) {
  const r = await ctx.db.prepare('INSERT INTO tokens (subscriber_id, purpose, expires_at) VALUES (?, ?, ?) RETURNING id').bind(subscriberId, purpose, expiresAt).all();
  return r.results[0].id;
}

function accepted(ctx, outboxId) {
  if (outboxId) ctx.waitUntil(attemptNow(ctx, outboxId));
  return json({ ok: true, message: NEUTRAL }, 202);
}

// Services are optional: the header's "Sign up" sends only an address, and the list is chosen on /manage after
// confirming. When the home page's table has ticks, they come along and are confirmed with the address.
export async function subscribe(ctx, request) {
  const pre = await formPrelude(ctx, request);
  if (pre.response) return pre.response;
  const email = normalizeEmail(pre.body.email);
  if (!email) return apiError(400, 'Enter a valid email address, for example name@example.com.');
  const ids = pre.body.services === undefined || pre.body.services === null ? [] : pre.body.services;
  if (!Array.isArray(ids)) return apiError(400, 'The list of services is not readable. Reload the page and try again.');
  if (ids.length > 100) return apiError(400, 'Choose at most 100 services.');
  const known = new Set(ctx.registry.apis.map((a) => a.id));
  const serviceIds = [...new Set(ids)];
  if (serviceIds.some((id) => typeof id !== 'string' || !known.has(id))) return apiError(400, 'One of those services is not on the list. Reload the page and choose again.');
  return startOrSignIn(ctx, email, serviceIds, linkOrigin(ctx, request), null, signupSource(pre.body.source));
}
// Row 5919: a form on scriptsold.com (Projects) gets its links back to scriptsold.com/projects; every other form to the
// Sunset Watch pages. Only these two origins are ever used in a link.
export const PROJECTS_ORIGIN = 'https://scriptsold.com';
export const linkOrigin = (ctx, request) => (request.headers.get('origin') === PROJECTS_ORIGIN ? PROJECTS_ORIGIN : null);
// The one path both forms end in. A confirmed address gets a sign-in link (its list is never changed without signing
// in, 3.6); anyone else who may be mailed gets a confirmation link. serviceIds null keeps a pending list as it is.
// Row 6617: where a new account came from (public/scan/lib/came-from.js), checked again here: host names and short plain tags only.
const SRC_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SRC_TAG = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const SRC_PATH = /^\/[A-Za-z0-9._~\/-]{0,119}$/;
export function signupSource(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const ref = str(raw.ref).toLowerCase();
  const out = {
    referrer: SRC_HOST.test(ref) && ref.length <= 80 ? ref : null,
    utm_source: SRC_TAG.test(str(raw.utm_source).toLowerCase()) ? str(raw.utm_source).toLowerCase() : null,
    utm_medium: SRC_TAG.test(str(raw.utm_medium).toLowerCase()) ? str(raw.utm_medium).toLowerCase() : null,
    utm_campaign: SRC_TAG.test(str(raw.utm_campaign).toLowerCase()) ? str(raw.utm_campaign).toLowerCase() : null,
    landing: SRC_PATH.test(str(raw.landing)) ? str(raw.landing) : null,
  };
  return out.referrer || out.utm_source || out.utm_medium || out.utm_campaign || out.landing ? out : null;
}
async function startOrSignIn(ctx, email, serviceIds, origin = null, next = null, source = null) {
  // An address that unsubscribed may sign up again (a new, explicit request, with a new double opt-in).
  // One that said "this was not me", bounced or complained is never mailed.
  if (BLOCKS_EVERYTHING.includes(await suppressionReason(ctx, email))) return accepted(ctx, null);
  if ((await linkEmailsLast24h(ctx, email)) >= LINKS_PER_DAY) return accepted(ctx, null);
  const iso = nowIso(ctx);
  let sub = await ctx.db.prepare('SELECT * FROM subscribers WHERE email = ?').bind(email).first();
  if (sub && sub.status === 'confirmed') return signinLink(ctx, sub, origin, next);
  if (sub && !['pending', 'unsubscribed'].includes(sub.status)) return accepted(ctx, null); // bounced or complained
  if (!sub) {
    const r = await ctx.db.prepare("INSERT INTO subscribers (email, status, created_at, pending_until) VALUES (?, 'pending', ?, ?) RETURNING id").bind(email, iso, plusDays(ctx, 7)).all();
    sub = { id: r.results[0].id, status: 'pending' };
    // Row 6617: only a new row gets its source, and a failure here never stops the sign-up (logged, then on as before).
    if (source) {
      try {
        await ctx.db.prepare('UPDATE subscribers SET signup_referrer = ?, signup_utm_source = ?, signup_utm_medium = ?, signup_utm_campaign = ?, signup_landing = ? WHERE id = ?')
          .bind(source.referrer, source.utm_source, source.utm_medium, source.utm_campaign, source.landing, sub.id).run();
      } catch (e) { console.error('signup source not kept', sub.id, String(e && e.message || e).slice(0, 200)); }
    }
  }
  const keep = serviceIds === null && sub.status === 'pending';
  const list = keep ? (await ctx.db.prepare('SELECT service_id FROM watches WHERE subscriber_id = ?').bind(sub.id).all()).results.map((w) => w.service_id) : (serviceIds || []);
  const tokenId = await newToken(ctx, sub.id, 'confirm', plusHours(ctx, 48));
  const batch = [
    ctx.db.prepare("UPDATE subscribers SET status = 'pending', prev_status = NULL, unsubscribed_at = NULL, pending_until = ? WHERE id = ?").bind(plusDays(ctx, 7), sub.id),
    ...(keep ? [] : [ctx.db.prepare('DELETE FROM watches WHERE subscriber_id = ?').bind(sub.id), ...list.map((id) => ctx.db.prepare('INSERT INTO watches (subscriber_id, service_id, created_at) VALUES (?, ?, ?)').bind(sub.id, id, iso))]),
    queueStatement(ctx, { subscriberId: sub.id, to: email, kind: 'confirm', payload: { tokenId, serviceIds: list, ...(origin ? { origin } : {}), ...(next ? { next } : {}) } }),
  ];
  const out = await ctx.db.batch(batch);
  return accepted(ctx, out[out.length - 1].meta.last_row_id);
}
async function signinLink(ctx, sub, origin = null, next = null) {
  const tokenId = await newToken(ctx, sub.id, 'signin', plusMinutes(ctx, 15));
  const id = await ctx.db.prepare("INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at) VALUES (?, ?, 'signin', ?, 'queued', 0, ?, ?)").bind(sub.id, sub.email, JSON.stringify({ tokenId, ...(origin ? { origin } : {}), ...(next ? { next } : {}) }), nowIso(ctx), nowIso(ctx)).run();
  return accepted(ctx, id.meta.last_row_id);
}

// "Sign in" with an address that has no account sends a sign-up link instead, and a pending address gets its
// confirmation again. The answer on screen is the same in every case, so the form tells nobody who has an account.
export const GAME_NEXT = /^game:[a-z0-9]+(?:-[a-z0-9]+)*(?:@[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[A-Za-z0-9._~\/-]*)?)?$/;
// Row 6119: 'repo:<project target>' (Prescience's "Watch it every week"): only a target the projects API itself would store.
export const repoNext = (n) => (/^repo:/.test(n) && n.length <= 260 && parseRepoTarget(n.slice(5)) === n.slice(5) ? n : null);
// Row 6848: 'fix:<owner>/<repository>' ("Make the fix for me" under a GitHub repository's scan): saved after sign-in, with Fix-it offered.
export const fixNext = (n) => (/^fix:[^/]+\/[^/]+$/.test(n) && n.length <= 220 && parseRepoTarget(n.slice(4)) === n.slice(4) && isGitHubTarget(n.slice(4)) ? n : null);
// Row 6847: 'site:<address>' ("Watch this, free" under a website's scan): only an address the projects API would store, without a query.
export function siteNext(n) {
  if (!/^site:https?:\/\/[A-Za-z0-9._~\/%-]+$/.test(n) || n.length > 260) return null;
  const a = checkAddress(n.slice(5));
  return !a.error && a.url.toString() === n.slice(5) ? n : null;
}
export async function signin(ctx, request) {
  const pre = await formPrelude(ctx, request);
  if (pre.response) return pre.response;
  const email = normalizeEmail(pre.body.email);
  if (!email) return apiError(400, 'Enter a valid email address, for example name@example.com.');
  // Row 6043: "Start free" on /for-agencies asks for the Fleet report; the link in the email keeps that (?open=fleet).
  const origin = linkOrigin(ctx, request);
  // Row 6064: next 'company:<domain>' (the Doomsday Check's "Watch this company") rides in the emailed link, so the offer
  // survives opening the email in another browser.
  const n = String(pre.body.next || '');
  // Row 6095: next 'game:<slug>' or 'game:<name slug>@<publisher page>' (Aftergame's "Warn me before the servers close").
  // Row 6225: 'announce' sends a vendor back to scriptsold.com/announce after signing in.
  const next = n === 'fleet' || n === 'announce' ? n : /^company:[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(n) && n.length <= 120 ? n : GAME_NEXT.test(n) && n.length <= 260 ? n : /^plan:(pro|team)_(monthly|annual)$/.test(n) ? n : repoNext(n) || fixNext(n) || siteNext(n);   // row 6169: plan:<plan>_<cycle> from /pricing
  return startOrSignIn(ctx, email, null, origin, origin ? next : null, signupSource(pre.body.source));
}
