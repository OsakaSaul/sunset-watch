// The cron tick, every 5 minutes. Order: drain a few emails, then at most one other job that is due. Each step is in its
// own try/catch so a failure in one never blocks the others. Only fixed names are logged: never a message, an address
// or a token. A failed job records the error's name in jobs.last_error and waits 15 minutes before its next try.
import { alertsJob } from './alerts.js';
import { cleanupJob } from './cleanup.js';
import { dailyCheckJob } from './daily-check.js';
import { drainOutbox } from './outbox.js';
import { recheckDigestJob, recheckJob } from './recheck.js';
import { remindersJob } from './reminders.js';
import { syncJob } from './sync.js';
import { projectDigestJob, projectWatchJob } from './projects.js';
import { vendorRiskJob } from './vendor-risk.js';
import { githubAppStatusJob } from './github-app-status.js';
import { vendorPagesJob } from './vendor-pages.js';
import { doomsdayJob } from './doomsday.js';
import { doomsdayStatusJob } from './doomsday-status.js';
import { standardsJob, vendorNoticesJob } from './vendor-notices.js';   // row 6225
import { movesJob } from './moves.js';   // row 6260
import { priceHistoryKnownJob } from './price-history-known.js';   // row 6569: one web archive request at most every 10 minutes
import { nowIso, plusMinutes } from '../lib/time.js';

// In priority order. The re-check is last: while a run is going it is due every tick, and the daily jobs go first.
// Row 5919: the project jobs come before the re-check, which is due every tick while a run is going.
// Row 5930: vendor-risk (the early warning) after the project watch, before the re-check.
// Row 6055: vendor-pages (the vendors' own pages, one step at most every 15 minutes) after the GitHub App status.
// Row 6225: vendor-notices (approved notices, due only while one waits) after sync; standards (weekly) before the re-check.
export const JOBS = [syncJob, vendorNoticesJob, remindersJob, alertsJob, cleanupJob, dailyCheckJob, recheckDigestJob, projectDigestJob, projectWatchJob, vendorRiskJob, githubAppStatusJob, vendorPagesJob, doomsdayJob, doomsdayStatusJob, standardsJob, movesJob, priceHistoryKnownJob, recheckJob];   // row 6064: doomsday-refresh, one lookup at most every 30 minutes
export const LEASE_MINUTES = 10;
// Row 6577: a tick runs one job, and vendor-pages, doomsday-refresh and doomsday-status are each due every 10 minutes:
// 0.3 runs a minute against 0.2 ticks, so every job after them in JOBS (standards, moves, price-history-known, recheck)
// never got a tick. From vendor-pages on (the jobs that step every few minutes and the ones after them), a job overdue by
// STARVED_MINUTES goes first, the most overdue first. The jobs before vendor-pages (sync, the daily mail jobs, the
// project jobs) keep their place at the head: they are never displaced.
export const STARVED_MINUTES = 20;

// JOBS in the order a tick tries them.
export function tickOrder(ctx, byName) {
  const head = JOBS.slice(0, JOBS.indexOf(vendorPagesJob));
  const tail = JOBS.slice(head.length);
  const cutoff = new Date(ctx.now() - STARVED_MINUTES * 60000).toISOString();
  const waited = (j) => byName.get(j.name)?.next_due_at;
  const starved = tail.filter((j) => waited(j) && waited(j) <= cutoff).sort((a, b) => (waited(a) < waited(b) ? -1 : waited(a) > waited(b) ? 1 : 0));
  return [...head, ...starved, ...tail.filter((j) => !starved.includes(j))];
}

export async function loadJobs(ctx) {
  const rows = (await ctx.db.prepare('SELECT * FROM jobs').all()).results;
  const have = new Set(rows.map((r) => r.name));
  const missing = JOBS.filter((j) => !have.has(j.name));
  if (missing.length) {
    const fresh = missing.map((j) => ({ name: j.name, state_json: '{}', next_due_at: j.schedule ? j.schedule(ctx) : null, lease_until: null, last_run_at: null, last_error: null }));
    await ctx.db.batch(fresh.map((r) => ctx.db.prepare('INSERT OR IGNORE INTO jobs (name, state_json, next_due_at) VALUES (?, ?, ?)').bind(r.name, r.state_json, r.next_due_at)));
    rows.push(...fresh);
  }
  return rows;
}

async function isDue(ctx, job, row) {
  if (row.lease_until && row.lease_until > nowIso(ctx)) return false;
  if (job.due) return job.due(ctx, row);
  return Boolean(row.next_due_at) && row.next_due_at <= nowIso(ctx);
}

async function runJob(ctx, job, row) {
  const iso = nowIso(ctx);
  const got = await ctx.db.prepare('UPDATE jobs SET lease_until = ? WHERE name = ? AND (lease_until IS NULL OR lease_until < ?)').bind(plusMinutes(ctx, LEASE_MINUTES), job.name, iso).run();
  if (got.meta.changes !== 1) return { skipped: 'leased' };
  try {
    const res = (await job.run(ctx, row)) || {};
    const state = res.state !== undefined ? res.state : JSON.parse(row.state_json);
    const next = res.more ? row.next_due_at : job.schedule ? job.schedule(ctx) : null;
    await ctx.db.prepare('UPDATE jobs SET state_json = ?, next_due_at = ?, lease_until = NULL, last_run_at = ?, last_error = NULL WHERE name = ?').bind(JSON.stringify(state), next, iso, job.name).run();
    return res;
  } catch (e) {
    console.error('job_failed', job.name);
    await ctx.db.prepare('UPDATE jobs SET lease_until = NULL, last_error = ?, next_due_at = CASE WHEN next_due_at IS NULL THEN NULL ELSE ? END WHERE name = ?').bind(String((e && e.name) || 'Error'), plusMinutes(ctx, 15), job.name).run().catch(() => {});
    return { failed: true };
  }
}

export async function runTick(ctx) {
  const out = {};
  try {
    out.outbox = await drainOutbox(ctx);
  } catch {
    console.error('job_failed', 'outbox');
    out.outbox = { failed: true };
  }
  try {
    const rows = await loadJobs(ctx);
    const byName = new Map(rows.map((r) => [r.name, r]));
    for (const job of tickOrder(ctx, byName)) {
      const row = byName.get(job.name);
      if (row && (await isDue(ctx, job, row))) {
        out[job.name] = await runJob(ctx, job, row);
        break; // one job per tick keeps the tick inside the free plan's limits
      }
    }
  } catch {
    console.error('job_failed', 'tick');
  }
  return out;
}
