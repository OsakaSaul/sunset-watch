// Daily 01:05 UTC. Turns recorded events into outbox rows, one email per subscriber per run (requirement 4.5).
// A subscriber is sent an event only if they watch the service now and started watching it before the event was made,
// and only once: the outbox row and the delivered_events rows are written in one batch, and (subscriber, event) is a
// primary key, so a repeated or interrupted run cannot send an event twice. Suppressed and unconfirmed addresses get none.
// It walks the subscribers 5 a tick (about 2 queries each) so a tick stays inside the free plan's 50 queries.
import { suppressionKey } from '../lib/email-address.js';
import { queueStatement } from '../lib/outbox.js';
import { nextDailyAt } from '../lib/time.js';

export const ALERT_PAGE = 5;
export const EVENTS_PER_EMAIL = 25;

export const alertsJob = {
  name: 'alerts',
  schedule: (ctx) => nextDailyAt(ctx.now(), '01:05'),
  async run(ctx, row) {
    const state = JSON.parse(row.state_json);
    const cursor = state.cursor || 0;
    const subs = (await ctx.db.prepare("SELECT id, email FROM subscribers WHERE status = 'confirmed' AND id > ? ORDER BY id LIMIT ?").bind(cursor, ALERT_PAGE).all()).results;
    if (!subs.length) return { state: { cursor: 0 }, done: true };
    const keys = await Promise.all(subs.map((s) => suppressionKey(ctx, s.email)));
    const sup = new Set((await ctx.db.prepare(`SELECT email_hmac FROM suppressions WHERE email_hmac IN (${keys.map(() => '?').join(',')})`).bind(...keys).all()).results.map((r) => r.email_hmac));
    let queued = 0;
    for (let i = 0; i < subs.length; i += 1) {
      const s = subs[i];
      if (sup.has(keys[i])) continue;
      const ev = (await ctx.db.prepare('SELECT e.id FROM service_events e JOIN watches w ON w.service_id = e.service_id AND w.subscriber_id = ? AND e.created_at >= w.created_at LEFT JOIN delivered_events d ON d.event_id = e.id AND d.subscriber_id = ? WHERE d.event_id IS NULL ORDER BY e.id LIMIT ?').bind(s.id, s.id, EVENTS_PER_EMAIL).all()).results;
      if (!ev.length) continue;
      const ids = ev.map((e) => e.id);
      try {
        await ctx.db.batch([
          queueStatement(ctx, { subscriberId: s.id, to: s.email, kind: 'alert', payload: { eventIds: ids } }),
          ...ids.map((id) => ctx.db.prepare("INSERT INTO delivered_events (subscriber_id, event_id, outbox_id) VALUES (?, ?, (SELECT max(id) FROM outbox WHERE subscriber_id = ? AND kind = 'alert'))").bind(s.id, id, s.id)),
        ]);
        queued += 1;
      } catch {
        // the batch rolled back as a whole: nothing was queued and nothing marked delivered; the next run tries again
      }
    }
    const last = subs[subs.length - 1].id;
    if (subs.length < ALERT_PAGE) return { state: { cursor: 0 }, done: true, queued };
    return { state: { cursor: last }, more: true, queued };
  },
};
