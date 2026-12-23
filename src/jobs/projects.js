// Row 5919: Watch for Scriptsold projects.
// project-watch: re-checks one watched project a tick, the one checked longest ago, once it is PROJECT_RECHECK_HOURS old.
//   What changed (diffItems) is written to project_changes; the first check of a project only sets the baseline.
// project-digest: turns waiting changes into at most one email a week per person (kind 'project' in the outbox). A
//   person whose last project email is younger than 7 days keeps their changes waiting; the next email carries them all.
import { checkProject, diffItems, projectLimits } from '../lib/project-check.js';
import { suppressionKey } from '../lib/email-address.js';
import { queueStatement } from '../lib/outbox.js';
import { minusHours, nowIso, plusHours } from '../lib/time.js';
import { PAID_SQL, PLAN_LIMITS } from '../lib/plan.js';

export const DIGEST_DAYS = 7;
export const DIGEST_PAGE = 5;

// Checks one project and records it; returns the changes found (also used by the Re-scan button).
// Row 6436: a check that runs out of time or memory kills the Worker before any catch, so nothing was recorded and the card
// said "Last check: Not yet" for ever. The words are written first and cleared when the check finishes.
export const CUT_SHORT = 'it stopped part way, because there was too much to read in one go. Press Re-scan to try again.';
export async function recheckAndRecord(ctx, project) {
  const prev = project.result_json ? JSON.parse(project.result_json) : null;
  await ctx.db.prepare('UPDATE projects SET check_error = ? WHERE id = ?').bind(CUT_SHORT, project.id).run();
  const got = await checkProject(ctx, project, prev);
  const iso = nowIso(ctx);
  if (got.error) {
    await ctx.db.prepare('UPDATE projects SET checked_at = ?, check_error = ?, updated_at = ? WHERE id = ?').bind(iso, got.error, iso, project.id).run();
    return { error: got.error, changes: [] };
  }
  const changes = prev ? diffItems(prev.items, got.result.items) : [];
  const stmts = [ctx.db.prepare('UPDATE projects SET result_json = ?, checked_at = ?, check_error = NULL, updated_at = ? WHERE id = ?').bind(JSON.stringify(got.result), iso, iso, project.id)];
  if (changes.length && project.watched) stmts.push(ctx.db.prepare('INSERT INTO project_changes (project_id, subscriber_id, change_json, created_at) VALUES (?, ?, ?, ?)').bind(project.id, project.subscriber_id, JSON.stringify({ project: project.name, kind: project.kind, changes }), iso));
  await ctx.db.batch(stmts);
  return { result: got.result, changes };
}

// Row 6169: on the free plan a watched repository or dependency file is re-checked weekly; Pro and Team daily.
// Row 5930: site-owner mode. A site project is re-scanned every PROJECT_SITE_RECHECK_HOURS (a week), the same site scan as /scan
// (robots.txt and the owner's removal respected); repositories and dependency files keep PROJECT_RECHECK_HOURS.
const staleQuery = (ctx) => {
  const l = projectLimits(ctx.env);
  return ctx.db.prepare(`SELECT p.* FROM projects p JOIN subscribers s ON s.id = p.subscriber_id AND s.status = 'confirmed' WHERE p.watched = 1 AND (p.checked_at IS NULL OR (p.kind = 'site' AND p.checked_at < ?) OR (p.kind <> 'site' AND p.checked_at < CASE WHEN ${PAID_SQL} THEN ? ELSE ? END)) ORDER BY p.checked_at LIMIT 1`)
    .bind(minusHours(ctx, l.siteRecheckHours), minusHours(ctx, l.recheckHours), minusHours(ctx, Math.max(l.recheckHours, PLAN_LIMITS.free.recheckHours)));
};

export const projectWatchJob = {
  name: 'project-watch',
  async due(ctx) { return Boolean(await staleQuery(ctx).first()); },
  async run(ctx) {
    const p = await staleQuery(ctx).first();
    if (!p) return { done: true };
    const r = await recheckAndRecord(ctx, p);
    return { checked: 1, changes: r.changes.length, failed: Boolean(r.error) };
  },
};

export const projectDigestJob = {
  name: 'project-digest',
  async due(ctx, row) {
    const state = JSON.parse(row.state_json || '{}');
    if (state.wait_until && state.wait_until > nowIso(ctx)) return false;
    return Boolean(await ctx.db.prepare('SELECT 1 AS x FROM project_changes WHERE outbox_id IS NULL LIMIT 1').first());
  },
  async run(ctx) {
    const since = minusHours(ctx, DIGEST_DAYS * 24);
    const subs = (await ctx.db.prepare("SELECT DISTINCT s.id, s.email FROM project_changes c JOIN subscribers s ON s.id = c.subscriber_id AND s.status = 'confirmed' WHERE c.outbox_id IS NULL AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.subscriber_id = s.id AND o.kind = 'project' AND o.status IN ('queued', 'sending', 'accepted') AND o.created_at > ?) LIMIT ?").bind(since, DIGEST_PAGE).all()).results;
    let queued = 0;
    for (const s of subs) {
      if (await ctx.db.prepare('SELECT 1 AS x FROM suppressions WHERE email_hmac = ?').bind(await suppressionKey(ctx, s.email)).first()) continue;
      const ids = (await ctx.db.prepare('SELECT id FROM project_changes WHERE subscriber_id = ? AND outbox_id IS NULL ORDER BY id LIMIT 50').bind(s.id).all()).results.map((r) => r.id);
      if (!ids.length) continue;
      await ctx.db.batch([
        queueStatement(ctx, { subscriberId: s.id, to: s.email, kind: 'project', payload: { changeIds: ids } }),
        ctx.db.prepare(`UPDATE project_changes SET outbox_id = (SELECT max(id) FROM outbox WHERE subscriber_id = ? AND kind = 'project') WHERE id IN (${ids.map(() => '?').join(',')})`).bind(s.id, ...ids),
      ]);
      queued += 1;
    }
    // Everyone left is inside their 7 days (or suppressed): look again in an hour, not every tick.
    return { state: { wait_until: subs.length >= DIGEST_PAGE ? null : plusHours(ctx, 1) }, queued };
  },
};
