// Daily 01:15 UTC. Keeps only what is needed (requirement 11.2): expired tokens and sessions, unconfirmed sign-ups after
// 7 days, and (once the 24 hours to undo have passed; the same for a bounced or complained address) an unsubscribed person's list and row, since the keyed hash on the
// suppression list is what keeps them from being mailed. One batch, so one query.
import { minusHours, nextDailyAt, nowIso } from '../lib/time.js';

export const cleanupJob = {
  name: 'cleanup',
  schedule: (ctx) => nextDailyAt(ctx.now(), '01:15'),
  async run(ctx) {
    const iso = nowIso(ctx);
    const dayAgo = minusHours(ctx, 24);
    const pending = "SELECT id FROM subscribers WHERE status = 'pending' AND pending_until < ?";
    // Row 6169: an account with a running paid plan is never swept (it stays until the plan ends).
    const gone = "SELECT id FROM subscribers WHERE status IN ('unsubscribed', 'bounced', 'complained') AND unsubscribed_at < ? AND stripe_subscription_id IS NULL";
    const sweep = (table, col, sub, p) => ctx.db.prepare(`DELETE FROM ${table} WHERE ${col} IN (${sub})`).bind(p);
    const results = await ctx.db.batch([
      ctx.db.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(dayAgo),
      ctx.db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(iso),
      ...[['watches', 'subscriber_id'], ['projects', 'subscriber_id'], ['project_changes', 'subscriber_id'], ['tokens', 'subscriber_id'], ['outbox', 'subscriber_id'], ['delivered_events', 'subscriber_id'], ['sessions', 'subscriber_id'], ['webhooks', 'subscriber_id'], ['team_members', 'owner_id'], ['vendor_claims', 'subscriber_id'], ['moves', 'subscriber_id'], ['move_records', 'subscriber_id']].flatMap(([t, c]) => [sweep(t, c, pending, iso), sweep(t, c, gone, dayAgo)]),
      ctx.db.prepare("DELETE FROM subscribers WHERE status = 'pending' AND pending_until < ?").bind(iso),
      // Row 6225: who a vendor notice reached is kept only while that account or project exists.
      ctx.db.prepare("DELETE FROM vendor_notice_reach WHERE (kind = 'watcher' AND ref_id NOT IN (SELECT id FROM subscribers)) OR (kind = 'project' AND ref_id NOT IN (SELECT id FROM projects))"),
      ctx.db.prepare("DELETE FROM subscribers WHERE status IN ('unsubscribed', 'bounced', 'complained') AND unsubscribed_at < ? AND stripe_subscription_id IS NULL").bind(dayAgo),
    ]);
    return { deleted: results.reduce((n, r) => n + (r.meta.changes || 0), 0) };
  },
};
