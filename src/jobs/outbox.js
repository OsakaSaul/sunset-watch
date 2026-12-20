// The outbox drain: every tick, send a few due emails. Confirmation and sign-in mail first, then maintainer mail,
// then alerts. Small on purpose: one tick has 50 queries and subrequests and 10 ms of CPU on the free plan, and
// each email costs about 5 queries and one SES call. Stops early when the cap is reached, the credentials are
// missing (nothing else could be sent either) or SES rejects the credential.
import { acceptedInLast24h, claimRow, sendRow } from '../lib/outbox.js';
import { nowIso } from '../lib/time.js';

// Row 5919: 'project' (the weekly-at-most project digest) goes with the alerts, after them.
// Row 6006: 'webhook_paused' (a webhook stopped after 5 failures in a row) goes with the alerts.
// Row 6047: 'vendor_at_risk' (a vendor a watched project uses moved into at risk) goes with the alerts.
const GROUPS = [['confirm', 'signin'], ['maintainer'], ['alert', 'webhook_paused', 'vendor_at_risk'], ['project']];

export async function drainOutbox(ctx) {
  const limit = Math.min(10, Math.max(1, Math.floor(Number(ctx.env.DRAIN_BATCH)) || 4));
  const iso = nowIso(ctx);
  // a row stuck in "sending" (the Worker stopped mid-send) goes back to the queue once its lease has run out
  await ctx.db.prepare("UPDATE outbox SET status = 'queued', lease_until = NULL WHERE status = 'sending' AND lease_until < ?").bind(iso).run();
  ctx.sentToday = await acceptedInLast24h(ctx);
  const tally = { accepted: 0, failed: 0, queued: 0, cancelled: 0 };
  let left = limit;
  try {
    for (const kinds of GROUPS) {
      if (left < 1) break;
      const marks = kinds.map(() => '?').join(',');
      const due = await ctx.db.prepare(`SELECT id FROM outbox WHERE status = 'queued' AND next_attempt_at <= ? AND kind IN (${marks}) ORDER BY id LIMIT ?`).bind(iso, ...kinds, left).all();
      for (const { id } of due.results) {
        const row = await claimRow(ctx, id);
        if (!row) continue;
        left -= 1;
        const r = await sendRow(ctx, row);
        tally[r.status] = (tally[r.status] || 0) + 1;
        if (r.class === 'cap' || r.class === 'not_configured' || r.class === 'auth') return { ...tally, stopped: r.class };
      }
    }
  } finally {
    delete ctx.sentToday;
  }
  return tally;
}
