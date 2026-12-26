// The outbox: every email is a row, rendered when it is sent, so no token or body is stored.
//   queued -> sending -> accepted | failed | cancelled   ("accepted" means SES accepted it, not that it was delivered)
// This file holds the steps for one row (queue, claim, render, send, record). The cron's drain loop, which picks
// rows and stops at the daily cap, is src/jobs/outbox.js.
import { alertEmail, stopUrlFor, unsubUrlFor } from '../emails/alert.js';
import { confirmEmail } from '../emails/confirm.js';
import { maintainerEmail } from '../emails/maintainer.js';
import { signinEmail, signinLink } from '../emails/signin.js';
import { projectDigestEmail, projectsConfirmEmail, projectsSigninEmail, vendorAtRiskEmail } from '../emails/project.js';
import { webhookPausedEmail } from '../emails/webhook.js';
import { alertWebhook } from './webhook.js';
import { BLOCKS_EVERYTHING, suppressionKey } from './email-address.js';
import { sendEmail } from './ses.js';
import { replacementOptions } from './vendor-risk.js';
import { mintToken } from './tokens.js';
import { isoDate, minusHours, nowIso, plusMinutes } from './time.js';

// The query of the projects sign-in link: ?open=fleet, or (row 6064) ?watch_company=<domain> for the Doomsday Check's "Watch this company".
// Row 6095: 'game:<slug>' -> ?watch_game=<slug>; 'game:<name slug>@<page>' -> ?watch_game_name=<name>&watch_game_site=<page>.
const gameQuery = (n) => {
  const v = n.slice(5);
  const at = v.indexOf('@');
  if (at < 0) return `?watch_game=${encodeURIComponent(v)}`;
  return `?watch_game_name=${encodeURIComponent(v.slice(0, at).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '))}&watch_game_site=${encodeURIComponent(v.slice(at + 1))}`;
};
const nextQuery = (next) => (next === 'fleet' ? '?open=fleet' : next === 'announce' ? '?open=announce' : /^plan:(pro|team)_(monthly|annual)$/.test(String(next || '')) ? `?plan=${String(next).slice(5)}` : /^company:[a-z0-9.-]+$/.test(String(next || '')) ? `?watch_company=${String(next).slice(8)}` : /^game:[A-Za-z0-9._~\/@-]+$/.test(String(next || '')) ? gameQuery(String(next)) : /^repo:[A-Za-z0-9._~\/%-]+$/.test(String(next || '')) ? `?watch_repo=${encodeURIComponent(String(next).slice(5))}` : /^fix:[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(String(next || '')) ? `?fix_repo=${encodeURIComponent(String(next).slice(4))}` : /^site:https?:\/\/[A-Za-z0-9._~\/%-]+$/.test(String(next || '')) ? `?watch_site=${encodeURIComponent(String(next).slice(5))}` : '');

export const ALERT_RESERVE = 30; // the last 30 sends of a day are kept for confirmation, sign-in and maintainer mail
export const MAX_ATTEMPTS = 5;
export const BACKOFF_MINUTES = [5, 30, 180, 1440];
export const KINDS = ['confirm', 'signin', 'alert', 'maintainer', 'project', 'webhook_paused', 'vendor_at_risk'];
// Row 5919: links in an email may point back to these origins (the Projects page); anything else gets PUBLIC_ORIGIN.
export const LINK_ORIGINS = ['https://scriptsold.com'];

export function dailyCap(env) {
  const n = Math.floor(Number(env.DAILY_SEND_CAP));
  return Number.isFinite(n) && n > 0 ? n : 150;
}

export async function acceptedInLast24h(ctx) {
  return Number(await ctx.db.prepare("SELECT count(*) AS n FROM outbox WHERE status = 'accepted' AND sent_at > ?").bind(minusHours(ctx, 24)).first('n'));
}

// How many more emails of this kind may be sent now. Alerts stop ALERT_RESERVE short of the cap.
export async function remainingBudget(ctx, kind) {
  // the cron drain counts once at the start of a tick and keeps ctx.sentToday up to date, to save a query per email
  const used = ctx.sentToday !== undefined ? ctx.sentToday : await acceptedInLast24h(ctx);
  const limit = kind === 'alert' || kind === 'project' || kind === 'vendor_at_risk' ? dailyCap(ctx.env) - ALERT_RESERVE : dailyCap(ctx.env);
  return Math.max(0, limit - used);
}

export function queueStatement(ctx, { subscriberId = null, to, kind, payload }) {
  const iso = nowIso(ctx);
  return ctx.db.prepare("INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 'queued', 0, ?, ?)")
    .bind(subscriberId, to, kind, JSON.stringify(payload), iso, iso);
}

export async function queueEmail(ctx, message) {
  const r = await queueStatement(ctx, message).run();
  return r.meta.last_row_id;
}

// Takes a due row for sending. Returns the row, or null if someone else has it or it is not due.
export async function claimRow(ctx, id) {
  const r = await ctx.db.prepare("UPDATE outbox SET status = 'sending', lease_until = ? WHERE id = ? AND status = 'queued' AND next_attempt_at <= ? RETURNING *").bind(plusMinutes(ctx, 2), id, nowIso(ctx)).all();
  return r.results[0] || null;
}

const placeholders = (n) => Array.from({ length: n }, () => '?').join(',');

async function loadServices(ctx, ids) {
  if (!ids.length) return [];
  const r = await ctx.db.prepare(`SELECT * FROM services WHERE id IN (${placeholders(ids.length)})`).bind(...ids).all();
  const byId = new Map(r.results.map((s) => [s.id, s]));
  return ids.map((id) => {
    // The list is copied into the database by the cron (jobs/sync.js), so right after a deploy a chosen service may not
    // be there yet. That is a wait, not a broken email.
    if (!byId.has(id)) throw Object.assign(new Error('service missing'), { render: true, notSynced: true });
    return byId.get(id);
  });
}

// Builds { subject, text, html, headers } for a row. Tokens are made here from APP_SECRET, so nothing was stored.
export async function renderRow(ctx, row) {
  const { env } = ctx;
  const origin = env.PUBLIC_ORIGIN;
  const secret = env.APP_SECRET;
  const p = JSON.parse(row.payload_json);
  const today = isoDate(ctx);
  if (row.kind === 'maintainer') return { ...maintainerEmail({ subject: p.subject, intro: p.intro, lines: p.lines }), headers: {} };
  const unsubToken = await mintToken(secret, 'unsub', row.subscriber_id);
  const unsubUrl = unsubUrlFor(origin, unsubToken);
  const linkOrigin = LINK_ORIGINS.includes(p.origin) ? p.origin : null;
  if (row.kind === 'confirm' && linkOrigin) {
    const token = await mintToken(secret, 'confirm', p.tokenId, row.subscriber_id);
    return { ...projectsConfirmEmail({ origin: linkOrigin, footerOrigin: origin, confirmUrl: `${linkOrigin}/projects/${nextQuery(p.next)}#confirm=${token}`, notMeUrl: unsubUrl }), headers: {} };
  }
  if (row.kind === 'signin' && linkOrigin) {
    const token = await mintToken(secret, 'signin', p.tokenId, row.subscriber_id);
    return { ...projectsSigninEmail({ origin: linkOrigin, footerOrigin: origin, signinUrl: `${linkOrigin}/projects/${nextQuery(p.next)}#signin=${token}`, discardUrl: `${origin}/u/${unsubToken}/discard` }), headers: {} };
  }
  if (row.kind === 'webhook_paused') return { ...webhookPausedEmail({ origin, host: p.host, failures: p.failures, error: p.error, unsubUrl }), headers: {} };
  if (row.kind === 'vendor_at_risk') {
    const mail = vendorAtRiskEmail({ origin: 'https://scriptsold.com', footerOrigin: origin, vendor: { name: p.name, domain: p.domain }, projects: p.projects || [], signals: p.signals || [], replacement: p.replacement || null, unsubUrl });
    return { ...mail, headers: { 'List-Unsubscribe': `<${unsubUrl}>, <mailto:hello@scriptsold.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
  }
  if (row.kind === 'project') {
    const ids = p.changeIds || [];
    const rows = ids.length ? (await ctx.db.prepare(`SELECT * FROM project_changes WHERE id IN (${placeholders(ids.length)}) ORDER BY id`).bind(...ids).all()).results : [];
    if (!rows.length) throw Object.assign(new Error('changes missing'), { render: true });
    const groups = new Map();
    for (const r of rows) {
      const c = JSON.parse(r.change_json);
      const g = groups.get(r.project_id) || { project: { id: r.project_id, name: c.project }, changes: [] };
      g.changes.push(...c.changes);
      groups.set(r.project_id, g);
    }
    const mail = projectDigestEmail({ origin: 'https://scriptsold.com', footerOrigin: origin, groups: [...groups.values()], unsubUrl });
    return { ...mail, headers: { 'List-Unsubscribe': `<${unsubUrl}>, <mailto:hello@scriptsold.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
  }
  if (row.kind === 'confirm') {
    const services = await loadServices(ctx, p.serviceIds);
    const token = await mintToken(secret, 'confirm', p.tokenId, row.subscriber_id);
    return { ...confirmEmail({ origin, today, services, confirmUrl: `${origin}/confirm#${token}`, notMeUrl: unsubUrl }), headers: {} };
  }
  if (row.kind === 'signin') {
    const token = await mintToken(secret, 'signin', p.tokenId, row.subscriber_id);
    return { ...signinEmail({ origin, signinUrl: signinLink(origin, token), discardUrl: `${origin}/u/${unsubToken}/discard` }), headers: {} };
  }
  if (row.kind === 'alert') {
    const ev = await ctx.db.prepare(`SELECT * FROM service_events WHERE id IN (${placeholders(p.eventIds.length)}) ORDER BY id`).bind(...p.eventIds).all();
    if (ev.results.length !== p.eventIds.length) throw Object.assign(new Error('event missing'), { render: true });
    const services = await loadServices(ctx, [...new Set(ev.results.map((e) => e.service_id))]);
    const byId = new Map(services.map((s) => [s.id, s]));
    const items = ev.results.map((e) => ({ service: byId.get(e.service_id), event: { id: e.id, kind: e.kind, old: e.old_json ? JSON.parse(e.old_json) : null, new: JSON.parse(e.new_json) } }));
    const mail = alertEmail({ origin, today, items, unsubUrl, stopUrl: stopUrlFor(origin, unsubToken), options: await replacementOptions(ctx) });
    // Row 6006: the items go with the mail so that, once SES accepted it, the same changes are POSTed to the webhook
    return { ...mail, webhookItems: items, headers: { 'List-Unsubscribe': `<${unsubUrl}>, <mailto:hello@scriptsold.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
  }
  throw Object.assign(new Error('unknown kind'), { render: true });
}

async function finish(ctx, row, fields) {
  const sets = Object.keys(fields).map((k) => `${k} = ?`).join(', ');
  await ctx.db.prepare(`UPDATE outbox SET ${sets}, lease_until = NULL WHERE id = ?`).bind(...Object.values(fields), row.id).run();
}

// Sends one claimed row and records what happened. Returns { status, class? } and never throws.
export async function sendRow(ctx, row) {
  try {
    if (row.subscriber_id !== null) {
      // one query: the subscriber's state and any suppression of the address. A confirmation may go to an address that
      // merely unsubscribed (a new explicit request); anything else is blocked by any suppression.
      const key = await suppressionKey(ctx, row.to_email);
      const e = await ctx.db.prepare('SELECT s.status AS status, (SELECT reason FROM suppressions WHERE email_hmac = ?) AS reason FROM subscribers s WHERE s.id = ?').bind(key, row.subscriber_id).first();
      const wanted = row.kind === 'confirm' ? 'pending' : 'confirmed';
      const blocked = e && e.reason && (row.kind !== 'confirm' || BLOCKS_EVERYTHING.includes(e.reason));
      if (!e || e.status !== wanted || blocked) {
        await finish(ctx, row, { status: 'cancelled', error_class: 'not_eligible', error_text: 'the subscriber is gone, suppressed or in the wrong state' });
        return { status: 'cancelled' };
      }
    }
    if ((await remainingBudget(ctx, row.kind)) < 1) {
      await finish(ctx, row, { status: 'queued', next_attempt_at: plusMinutes(ctx, 60), error_class: 'cap', error_text: 'the daily send cap was reached' });
      return { status: 'queued', class: 'cap' };
    }
    const mail = await renderRow(ctx, row);
    const r = await sendEmail(ctx, { to: row.to_email, subject: mail.subject, text: mail.text, html: mail.html, headers: mail.headers });
    if (r.ok) {
      await finish(ctx, row, { status: 'accepted', attempts: row.attempts + 1, ses_message_id: r.messageId, sent_at: nowIso(ctx), error_class: null, error_text: null });
      if (ctx.sentToday !== undefined) ctx.sentToday += 1;
      // Row 6006: each change already emailed is also POSTed to the owner's webhook. A failed POST is counted on the
      // webhook (and pauses it after 5 in a row); it never changes the email's own record.
      if (row.kind === 'alert' && mail.webhookItems) await alertWebhook(ctx, row, mail.webhookItems).catch(() => {});
      return { status: 'accepted' };
    }
    if (r.class === 'not_configured') {
      await finish(ctx, row, { status: 'queued', next_attempt_at: plusMinutes(ctx, 15), error_class: 'not_configured', error_text: r.errorText });
      return { status: 'queued', class: 'not_configured' };
    }
    const attempts = row.attempts + 1;
    if (r.class === 'transient' && attempts < MAX_ATTEMPTS) {
      await finish(ctx, row, { status: 'queued', attempts, next_attempt_at: plusMinutes(ctx, BACKOFF_MINUTES[attempts - 1]), error_class: r.class, error_text: r.errorText });
      return { status: 'queued', class: 'transient' };
    }
    await finish(ctx, row, { status: 'failed', attempts, error_class: r.class, error_text: r.errorText });
    return { status: 'failed', class: r.class };
  } catch (e) {
    if (e && e.notSynced && row.attempts + 1 < MAX_ATTEMPTS) {
      const attempts = row.attempts + 1;
      await finish(ctx, row, { status: 'queued', attempts, next_attempt_at: plusMinutes(ctx, BACKOFF_MINUTES[attempts - 1]), error_class: 'transient', error_text: 'waiting for the service list to be copied into the database' }).catch(() => {});
      return { status: 'queued', class: 'transient' };
    }
    // only the error's own name is stored, never its message (it could hold data)
    await finish(ctx, row, { status: 'failed', attempts: row.attempts + 1, error_class: 'render', error_text: e && e.render ? 'the email could not be built: a service or event is missing' : 'the email could not be built' }).catch(() => {});
    return { status: 'failed', class: 'render' };
  }
}

// Claims and sends one row now (used for confirmation and sign-in mail, right after the request).
export async function attemptNow(ctx, id) {
  const row = await claimRow(ctx, id);
  return row ? sendRow(ctx, row) : { status: 'skipped' };
}
