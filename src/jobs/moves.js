// Row 6260: the move tracker, daily 01:15 UTC. Reads every open move against its team's latest scans (a finish writes the
// dated record) and sends the 60, 30 and 7 day reminders through the existing path: a 'move' line in project_changes,
// which the project digest (outbox kind 'project') already carries, for each project still in the move that is watched.
// The Moves screen shows the same reminder inside the product. Only the nearest threshold crossed is sent, once per end
// date: a move started 20 days before its date gets the 30-day reminder at once and the 7-day one later, never a burst.
// MOVES_PER_RUN moves a tick, so a tick stays well inside the free plan's limits; it carries on at the next tick.
import { nextDailyAt, nowIso } from '../lib/time.js';
import { moveOf, refreshMove, teamById, teamProjects, teamPrs } from '../api/moves.js';
import { MOVES_PAGE } from '../lib/moves.js';

export const MOVES_PER_RUN = 3;

export const movesJob = {
  name: 'moves',
  schedule: (ctx) => nextDailyAt(ctx.now(), '01:15'),
  async run(ctx, row) {
    const state = JSON.parse(row.state_json || '{}');
    const cursor = state.cursor || 0;
    const moves = (await ctx.db.prepare('SELECT * FROM moves WHERE finished_at IS NULL AND id > ? ORDER BY id LIMIT ?').bind(cursor, MOVES_PER_RUN).all()).results.map(moveOf);
    if (!moves.length) return { state: { cursor: 0 }, checked: 0 };
    const teams = new Map();
    let reminders = 0;
    for (const m of moves) {
      if (!teams.has(m.subscriber_id)) {
        const team = await teamById(ctx, m.subscriber_id);
        teams.set(m.subscriber_id, team.active ? { team, projects: await teamProjects(ctx, team), prs: await teamPrs(ctx, team) } : null);
      }
      const t = teams.get(m.subscriber_id);
      if (!t) continue;   // the owner's Team plan ended: the move waits, nothing is sent
      const res = await refreshMove(ctx, m, t.projects, t.prs);
      if (res.finished || !res.reminder || !m.end_date) continue;
      const key = `${res.reminder}@${m.end_date}`;
      if (m.reminded.includes(key)) continue;
      const iso = nowIso(ctx);
      const byId = new Map(t.projects.map((p) => [p.id, p]));
      const stmts = [ctx.db.prepare('UPDATE moves SET reminded_json = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify([...m.reminded, key]), iso, m.id)];
      for (const r of res.rows) {
        if (r.state === 'gone' || r.state === 'removed') continue;
        const p = byId.get(r.project_id);
        if (!p || !p.watched) continue;
        const change = { type: 'move', key: `move:${m.id}:${key}`, what: m.title, date: m.end_date, days: res.days_left, places: r.places, state: r.state, url: MOVES_PAGE };
        stmts.push(ctx.db.prepare('INSERT INTO project_changes (project_id, subscriber_id, change_json, created_at) VALUES (?, ?, ?, ?)').bind(p.id, p.subscriber_id, JSON.stringify({ project: p.name, kind: p.kind, changes: [change] }), iso));
        reminders += 1;
      }
      await ctx.db.batch(stmts);
    }
    const more = moves.length === MOVES_PER_RUN;
    return { state: { cursor: more ? moves[moves.length - 1].id : 0 }, more, checked: moves.length, reminders };
  },
};
