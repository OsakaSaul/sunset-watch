// Row 6006: alerts to one HTTPS webhook per account, as well as the email. Slack incoming webhooks are plain HTTPS
// POSTs, so the same field covers Slack: when the host is hooks.slack.com the body is Slack's { text } shape, otherwise
// it is our JSON. Every POST is signed: X-Scriptsold-Signature is "sha256=" + HMAC-SHA256(signing secret,
// "<X-Scriptsold-Timestamp>.<body>"), the signing secret being shown to the owner on /manage.
//
// Addresses: https only, port 443, no user name or password, no IP address in a private, loopback, link-local or
// reserved range, and no local-only host name. A public name that resolves to a private address cannot be caught here
// (a Worker has no DNS lookup), but a Worker's fetch() goes out through Cloudflare's network and cannot reach private
// networks either. Redirects are not followed.
import { hmacHex } from './crypto.js';
import { headline } from '../emails/alert.js';
import { notFoundLines, projectUrl, scanFor } from './where-used.js';   // row 7189
import { queueStatement } from './outbox.js';
import { nowIso } from './time.js';
import { limitsOf, planOfId } from './plan.js';

export const PAUSE_AFTER = 5;
export const TIMEOUT_MS = 5000;
export const TEST_GAP_SECONDS = 30;
export const MAX_URL = 500;
export const SLACK_HOST = 'hooks.slack.com';

function privateV4(host) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return null;
  const [a, b, c] = m.slice(1).map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}

function privateV6(host) {
  if (!host.startsWith('[')) return null;
  const h = host.slice(1, -1).toLowerCase();
  if (h === '::' || h === '::1') return true;
  if (h.startsWith('::ffff:') || h.startsWith('64:ff9b:')) return true; // IPv4 inside IPv6: refuse rather than decode
  if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h) || /^ff/.test(h) || h.startsWith('2001:db8') || h.startsWith('2001:0db8')) return true;
  return false;
}

// { url } (normalised) or { error } with the sentence to show.
export function checkWebhookUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > MAX_URL) return { error: `Enter an https address of at most ${MAX_URL} characters.` };
  let u;
  try { u = new URL(s); } catch { return { error: 'That is not a web address. It should start with https://' }; }
  if (u.protocol !== 'https:') return { error: 'Only https addresses are accepted.' };
  if (u.username || u.password) return { error: 'Leave the user name and password out of the address.' };
  if (u.port && u.port !== '443') return { error: 'Only the standard https port (443) is accepted.' };
  const host = u.hostname.toLowerCase();
  const v4 = privateV4(host);
  const v6 = privateV6(host);
  const localName = v4 === null && v6 === null && (!host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|localdomain)$/.test(host));
  if (v4 || v6 || localName) return { error: 'That address points to a private or local network. Use a public https address.' };
  u.hash = '';
  return { url: u.toString() };
}

export const isSlack = (url) => new URL(url).hostname.toLowerCase() === SLACK_HOST;

// The secret the owner checks signatures with. Not stored: rebuilt from APP_SECRET, the account and when the
// address was saved, so saving the address again gives a new one.
export function signingSecret(env, hook) {
  return hmacHex(env.APP_SECRET, `webhook-signing:${hook.subscriber_id}:${hook.created_at}`).then((h) => `whsec_${h}`);
}

// Row 7189: where the person uses it and what to do, the same answers as in the email.
function answers({ api, where, advice }) {
  if (!api || !where) return {};
  const none = where.used.length ? null : notFoundLines(api, where);
  return {
    where_you_use_it: where.used.slice(0, 3).map((u) => ({ project: u.project.name, project_url: projectUrl(u.project), what_it_does: u.does, places: u.places.map((p) => ({ place: p.text, url: p.href || null })), more: Math.max(0, u.more) })),
    where_note: none ? `${none.lines.join(' ')} ${none.find}` : null,
    scan_url: none ? scanFor(api.id) : null,
    what_to_do: advice ? { text: advice.text || null, url: advice.href, label: advice.label } : null,
  };
}

// What one alert item says, from the same recorded event and service row as the email (nothing generated).
export function alertItem(it) {
  const { service: s, event } = it;
  const state = event.kind === 'reminder' ? s : { ...s, ...event.new };
  return {
    service_id: s.id,
    service: s.name,
    change: headline(event),
    kind: event.kind,
    status: state.status,
    date: state.date || null,
    source_url: (event.kind === 'reminder' ? s.source_url : event.new.source_url) || s.source_url,
    source_read_on: (event.kind === 'reminder' ? s.source_read_on : event.new.source_read_on) || s.source_read_on,
    ...answers(it),
  };
}

// Slack reads < > & as its own marks, and a file name may hold them.
const sl = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slLink = (u, t) => (u ? `<${u}|${sl(t).replace(/\|/g, '/')}>` : sl(t));
function slackItem(i) {
  const out = [`• ${i.service}: ${i.change}. Source: <${i.source_url}|notice read ${i.source_read_on}>`];
  for (const w of i.where_you_use_it || []) out.push(`   Where you use it: ${slLink(w.project_url, w.project)}${w.places.length ? `: ${w.places.map((p) => slLink(p.url, p.place)).join('; ')}` : ''}${w.more ? ` and ${w.more} more` : ''}.${w.what_it_does ? ` ${w.what_it_does}` : ''}`);
  if (i.where_note) out.push(`   Where you use it: ${sl(i.where_note)} (${slLink(i.scan_url, 'scan your code for it')})`);
  if (i.what_to_do) out.push(`   What to do: ${i.what_to_do.text ? `${sl(i.what_to_do.text)} ` : ''}${slLink(i.what_to_do.url, i.what_to_do.label)}`);
  return out.join('\n');
}

// The body for a message: our JSON, or Slack's { text } when the address is a Slack incoming webhook.
export function webhookBody(url, message, origin) {
  if (!isSlack(url)) return JSON.stringify(message);
  const lines = message.type === 'test'
    ? ['Scriptsold test message: this channel will get Sunset Watch alerts for the APIs you watch.']
    : [message.items.length === 1 ? 'Scriptsold: a service you watch has news.' : `Scriptsold: ${message.items.length} updates on services you watch.`,
      ...message.items.map(slackItem)];
  lines.push(`<${origin.replace(/\/$/, '')}/manage|Change your list or this webhook>`);
  return JSON.stringify({ text: lines.join('\n') });
}

// POSTs one message. Returns { ok, status, error }; never throws.
export async function postWebhook(ctx, hook, message) {
  const body = webhookBody(hook.url, message, ctx.env.PUBLIC_ORIGIN);
  const ts = String(Math.floor(ctx.now() / 1000));
  const sig = await hmacHex(await signingSecret(ctx.env, hook), `${ts}.${body}`);
  try {
    const res = await ctx.fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json', 'user-agent': 'Scriptsold-Webhook/1 (+https://scriptsold.com/manage)', 'x-scriptsold-event': message.type, 'x-scriptsold-timestamp': ts, 'x-scriptsold-signature': `sha256=${sig}` },
      body,
    });
    if (res.body && res.body.cancel) await res.body.cancel().catch(() => {}); // the answer's body is never read
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, error: null };
    return { ok: false, status: res.status, error: res.status >= 300 && res.status < 400 ? 'the address answered with a redirect, which is not followed' : `the address answered HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: null, error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? `no answer within ${TIMEOUT_MS / 1000} seconds` : 'the address could not be reached' };
  }
}

// After an alert email was accepted: POST the same items to the owner's webhook, if there is one and it is not
// paused, and count the result. The 5th failure in a row pauses it and queues the email that says so.
export async function alertWebhook(ctx, row, items) {
  const hook = await ctx.db.prepare('SELECT * FROM webhooks WHERE subscriber_id = ? AND paused_at IS NULL').bind(row.subscriber_id).first();
  if (!hook) return { skipped: true };
  // Row 6169: Slack and webhook alerts come with Pro and Team; a plan that ended keeps the email only.
  if (!limitsOf(await planOfId(ctx, row.subscriber_id)).webhook) return { skipped: true, plan: 'free' };
  const r = await postWebhook(ctx, hook, { type: 'alert', sent_at: nowIso(ctx), items: items.map(alertItem) });
  const iso = nowIso(ctx);
  if (r.ok) {
    await ctx.db.prepare('UPDATE webhooks SET failures = 0, last_at = ?, last_status = ?, last_error = NULL WHERE subscriber_id = ? AND created_at = ?').bind(iso, r.status, hook.subscriber_id, hook.created_at).run();
    return r;
  }
  const u = await ctx.db.prepare(`UPDATE webhooks SET failures = failures + 1, last_at = ?, last_status = ?, last_error = ?, paused_at = CASE WHEN failures + 1 >= ${PAUSE_AFTER} THEN ? ELSE NULL END WHERE subscriber_id = ? AND created_at = ? AND paused_at IS NULL RETURNING failures, paused_at`)
    .bind(iso, r.status, r.error, iso, hook.subscriber_id, hook.created_at).all();
  const after = u.results[0];
  if (after && after.paused_at) {
    await queueStatement(ctx, { subscriberId: row.subscriber_id, to: row.to_email, kind: 'webhook_paused', payload: { host: new URL(hook.url).hostname, failures: after.failures, error: r.error } }).run();
    return { ...r, paused: true };
  }
  return r;
}
