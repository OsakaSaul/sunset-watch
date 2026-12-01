// Daily 01:20 UTC. One email to the maintainer when something needs a person: mail that failed or is waiting, a
// credential SES refused, the send cap, a scheduled date that has passed (never changed to ended by itself), a source
// not re-checked for 45 days, a re-check run that did not finish. Nothing here goes to subscribers.
import { queueEmail } from '../lib/outbox.js';
import { isoDate, minusHours, nextDailyAt } from '../lib/time.js';

export const STALE_DAYS = 45;
export const RECHECK_UNFINISHED_DAYS = 3;

export async function maintainerLines(ctx, rows) {
  const lines = [];
  const iso = new Date(ctx.now()).toISOString();
  const today = isoDate(ctx);
  const failed = (await ctx.db.prepare("SELECT error_class AS c, count(*) AS n FROM outbox WHERE status = 'failed' AND next_attempt_at > ? GROUP BY error_class").bind(minusHours(ctx, 24)).all()).results;
  for (const f of failed) {
    lines.push(f.c === 'auth' ? `SES refused the credential for ${f.n} email(s) in the last day. Check SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY.` : `${f.n} email(s) failed in the last day (${f.c}). Look at the outbox rows with status failed.`);
  }
  const capped = Number(await ctx.db.prepare("SELECT count(*) AS n FROM outbox WHERE status = 'queued' AND error_class = 'cap'").first('n'));
  if (capped) lines.push(`${capped} email(s) are waiting because the daily send cap was reached.`);
  const waiting = Number(await ctx.db.prepare("SELECT count(*) AS n FROM outbox WHERE status = 'queued' AND error_class = 'not_configured'").first('n'));
  if (waiting) lines.push(`${waiting} email(s) are waiting because the SES credentials are not set.`);
  const passed = (await ctx.db.prepare("SELECT id, name, date FROM services WHERE status = 'scheduled' AND date < ? ORDER BY date").bind(today).all()).results;
  const noted = new Set(ctx.registry.apis.filter((a) => a.status_note).map((a) => a.id));
  for (const p of passed.filter((x) => !noted.has(x.id))) lines.push(`${p.name} (${p.id}) was scheduled to end on ${p.date}, which has passed. Read its notice and update the entry; its status was not changed.`);
  const sync = rows.find((r) => r.name === 'sync');
  const firstAt = sync ? JSON.parse(sync.state_json).first_at : null;
  if (firstAt) {
    const cutoff = new Date(ctx.now() - STALE_DAYS * 86400000).toISOString();
    const stale = (await ctx.db.prepare('SELECT s.id, s.name FROM services s WHERE COALESCE((SELECT max(checked_at) FROM source_checks c WHERE c.service_id = s.id), ?) < ? ORDER BY s.id').bind(firstAt, cutoff).all()).results;
    if (stale.length) lines.push(`${stale.length} source(s) have not been re-checked for ${STALE_DAYS} days: ${stale.slice(0, 10).map((s) => s.id).join(', ')}${stale.length > 10 ? ', ...' : ''}.`);
  }
  const rc = rows.find((r) => r.name === 'recheck');
  const rs = rc ? JSON.parse(rc.state_json) : {};
  if (rs.status === 'running' && rs.started_at && Date.parse(rs.started_at) < ctx.now() - RECHECK_UNFINISHED_DAYS * 86400000) lines.push(`The monthly re-check started ${rs.started_at} and has not finished.`);
  if (!ctx.env.SNS_TOPIC_ARN && new Date(ctx.now()).getUTCDay() === 1) lines.push('The bounce and complaint webhook is not set up (SNS_TOPIC_ARN is empty). SES still suppresses bad addresses on its side, but this service does not hear about them.');
  void iso;
  return lines;
}

export const dailyCheckJob = {
  name: 'daily_check',
  schedule: (ctx) => nextDailyAt(ctx.now(), '01:20'),
  async run(ctx) {
    const rows = (await ctx.db.prepare('SELECT name, state_json FROM jobs').all()).results;
    const lines = await maintainerLines(ctx, rows);
    if (!lines.length) return { queued: 0 };
    await queueEmail(ctx, { to: ctx.env.MAINTAINER_EMAIL, kind: 'maintainer', payload: { subject: 'Needs a look', intro: `${lines.length} thing(s) need a look on ${isoDate(ctx)}.`, lines } });
    return { queued: 1, lines: lines.length };
  },
};
