// Daily 01:00 UTC. For each scheduled service whose end date is ahead, a reminder event at 30 days and at 7 days.
// Only the nearest threshold that has been crossed is created, so a service first seen 5 days before its end gets one
// 7-day reminder and not two. The event's key holds the threshold and the date, so repeating the job creates nothing,
// and a changed date gets its own reminders. A date that has passed creates nothing (the maintainer digest lists it).
import { canonicalJson, daysLeft } from '../lib/registry.js';
import { sha256Hex } from '../lib/crypto.js';
import { isoDate, nextDailyAt, nowIso } from '../lib/time.js';

export const THRESHOLDS = [30, 7];

export const remindersJob = {
  name: 'reminders',
  schedule: (ctx) => nextDailyAt(ctx.now(), '01:00'),
  async run(ctx) {
    const today = isoDate(ctx);
    const iso = nowIso(ctx);
    const rows = (await ctx.db.prepare("SELECT id, date FROM services WHERE status = 'scheduled' AND date > ?").bind(today).all()).results;
    const stmts = [];
    for (const s of rows) {
      const days = daysLeft(s.date, today);
      const threshold = [...THRESHOLDS].sort((a, b) => a - b).find((n) => days <= n);
      if (!threshold) continue;
      const hash = await sha256Hex(canonicalJson({ kind: 'reminder', service: s.id, threshold, date: s.date }));
      stmts.push(ctx.db.prepare("INSERT OR IGNORE INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES (?, 'reminder', NULL, ?, ?, ?)").bind(s.id, canonicalJson({ days, threshold, date: s.date }), hash, iso));
    }
    if (stmts.length) await ctx.db.batch(stmts);
    return { created: stmts.length };
  },
};
