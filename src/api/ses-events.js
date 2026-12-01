// POST /ses/events: Amazon SNS messages about mail SES tried to deliver. Nothing is believed before the signature and
// the topic are checked. A Permanent bounce or a complaint stops all mail to that address. Everything else is ignored.
// Nothing from the message is logged: only fixed words (sns_rejected <reason>, sns_subscription_confirmed, ...).
import { suppress, normalizeEmail } from '../lib/email-address.js';
import { checkSnsMessage, isSnsUrl, regionOfTopic } from '../lib/sns.js';
import { nowIso } from '../lib/time.js';
import { json, textResponse } from '../lib/http.js';
const MAX_BODY = 256 * 1024;
const MAX_RECIPIENTS = 50;
const STOP = { Bounce: 'bounce', Complaint: 'complaint' };
export async function stopMailTo(ctx, email, reason) {
  await suppress(ctx, email, reason);
  const iso = nowIso(ctx);
  const status = reason === 'bounce' ? 'bounced' : 'complained';
  const sub = await ctx.db.prepare('SELECT id FROM subscribers WHERE email = ?').bind(email).first();
  const stmts = [ctx.db.prepare("UPDATE outbox SET status = 'cancelled', error_class = ?, lease_until = NULL WHERE to_email = ? AND status IN ('queued', 'sending')").bind(reason, email)];
  if (sub) {
    // The row stays 24 hours like an unsubscribed one (the clean-up job removes it); the list, tokens and sessions go now.
    stmts.push(ctx.db.prepare('UPDATE subscribers SET status = ?, unsubscribed_at = ?, prev_status = NULL WHERE id = ?').bind(status, iso, sub.id));
    for (const t of ['watches', 'tokens', 'sessions']) stmts.push(ctx.db.prepare(`DELETE FROM ${t} WHERE subscriber_id = ?`).bind(sub.id));
  }
  await ctx.db.batch(stmts);
}
// Pulls the recipient addresses out of an SES event, for a Permanent bounce or a complaint only.
export function recipientsToStop(event) {
  const kind = event && (event.eventType || event.notificationType);
  if (kind === 'Bounce' && event.bounce && event.bounce.bounceType === 'Permanent') {
    return { reason: STOP.Bounce, list: (event.bounce.bouncedRecipients || []).map((r) => r && r.emailAddress) };
  }
  if (kind === 'Complaint' && event.complaint) {
    return { reason: STOP.Complaint, list: (event.complaint.complainedRecipients || []).map((r) => r && r.emailAddress) };
  }
  return null;
}
export async function handleSesEvents(ctx, request) {
  const topic = ctx.env.SNS_TOPIC_ARN;
  if (!topic) return textResponse('Not found', 404);
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY) return json({ error: 'too_large' }, 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let msg;
  try { msg = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400); }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return json({ error: 'bad_request' }, 400);
  if (!['Notification', 'SubscriptionConfirmation'].includes(msg.Type)) return json({ error: 'bad_request' }, 400);
  const check = await checkSnsMessage(ctx, msg, topic);
  if (!check.ok) { console.log('sns_rejected', msg.Type, check.reason); return json({ error: 'forbidden' }, 403); }
  if (msg.Type === 'SubscriptionConfirmation') {
    if (!isSnsUrl(msg.SubscribeURL, regionOfTopic(topic))) { console.log('sns_rejected', msg.Type, 'subscribe_url'); return json({ error: 'bad_request' }, 400); }
    try {
      const res = await ctx.fetch(msg.SubscribeURL, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
      await res.body?.cancel().catch(() => {});
      console.log(res.ok ? 'sns_subscription_confirmed' : 'sns_subscribe_failed', res.status);
      return json({ ok: res.ok }, res.ok ? 200 : 502);
    } catch {
      console.log('sns_subscribe_failed', 'no_answer');
      return json({ error: 'unreachable' }, 502);
    }
  }
  let event;
  try { event = JSON.parse(msg.Message); } catch { return json({ ok: true, ignored: true }); }
  const found = recipientsToStop(event);
  if (!found) return json({ ok: true, ignored: true });
  let stopped = 0;
  for (const address of found.list.slice(0, MAX_RECIPIENTS)) {
    const email = normalizeEmail(address);
    if (!email) continue;
    await stopMailTo(ctx, email, found.reason);
    stopped += 1;
  }
  return json({ ok: true, stopped });
}
