// Daily 01:20 UTC. One email to the maintainer when something needs a person: mail that failed or is waiting, a
// credential SES refused, the send cap, a source not re-checked for 45 days, a re-check run that did not finish.
// Row 6136 (2026-12-21): a scheduled date that has passed is checked against the vendor's own notice. When the notice
// still answers and still carries the recorded quote, the service is marked ended here (with the change event that
// alerts subscribers) and the maintainer is told, with a link to the notice. Otherwise its status is not changed and
// the maintainer line links the notice and says why. An entry with a status_note (held on purpose) is left alone.
import { queueEmail } from '../lib/outbox.js';
import { canonicalJson, stateOfRow } from '../lib/registry.js';
import { containsQuote, looksLikeChallenge, readableText } from '../lib/text.js';
import { sha256Hex } from '../lib/crypto.js';
import { isoDate, minusHours, nextDailyAt, nowIso } from '../lib/time.js';
import { fetchSource } from './recheck.js';

export const AUTO_RETIRE_PER_RUN = 10;

// Does the vendor's notice still say so? -> { ok: true } or { ok: false, why }.
export async function noticeConfirms(ctx, service) {
  if (!service.quote) return { ok: false, why: 'no quote is recorded to look for' };
  const got = await fetchSource(ctx, service.source_url, { robots: true });
  if (got.skipped) return { ok: false, why: got.robots ? `the site's robots.txt does not allow it (${got.why})` : 'the site asked to slow down' };
  if (got.error) return { ok: false, why: `the notice did not answer (${got.error})` };
  if (got.status < 200 || got.status >= 300) return { ok: false, why: `the notice answered HTTP ${got.status}` };
  if (looksLikeChallenge(got.body, got.headers)) return { ok: false, why: 'the site showed a challenge page' };
  if (!containsQuote(readableText(got.body), service.quote)) return { ok: false, why: 'the recorded quote is no longer in the notice' };
  return { ok: true };
}

// Marks one service ended, with the event subscribers are alerted from. Returns the statements to run.
export async function retireStatements(ctx, row) {
  const iso = nowIso(ctx);
  const before = stateOfRow(row);
  const next = { ...before, status: 'ended' };
  const hash = await sha256Hex(canonicalJson({ old: before, new: next }));
  return [
    ctx.db.prepare("UPDATE services SET status = 'ended', updated_at = ? WHERE id = ? AND status = 'scheduled'").bind(iso, row.id),
    ctx.db.prepare("INSERT OR IGNORE INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES (?, 'update', ?, ?, ?, ?)").bind(row.id, canonicalJson(before), canonicalJson(next), hash, iso),
  ];
}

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
  const passed = (await ctx.db.prepare("SELECT * FROM services WHERE status = 'scheduled' AND date < ? ORDER BY date").bind(today).all()).results;
  const noted = new Set(ctx.registry.apis.filter((a) => a.status_note).map((a) => a.id));
  const notice = (p) => ({ href: p.source_url, label: 'its notice' });
  for (const [i, p] of passed.filter((x) => !noted.has(x.id)).entries()) {
    if (i >= AUTO_RETIRE_PER_RUN) { lines.push([`${p.name} (${p.id}) passed its end date ${p.date}; it waits for tomorrow's check. Read `, notice(p), '.']); continue; }
    const c = await noticeConfirms(ctx, p);
    if (c.ok) {
      await ctx.db.batch(await retireStatements(ctx, p));
      lines.push([`${p.name} (${p.id}) passed its end date ${p.date} and `, notice(p), ' still says so: marked ended automatically, and watchers are told. Set status ended in data/registry.json at the next edit.']);
    } else {
      lines.push([`${p.name} (${p.id}) was scheduled to end on ${p.date}, which has passed, but it was not marked ended: ${c.why}. Read `, notice(p), ' and update the entry.']);
    }
  }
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
  // Row 6225: vendor notices waiting for a person, notices held after reports, and new standards signals.
  try {
    const waiting = (await ctx.db.prepare("SELECT id, domain, status FROM vendor_notices WHERE status IN ('pending_review', 'held') ORDER BY created_at LIMIT 20").all()).results;
    for (const w of waiting) lines.push(`Vendor notice ${w.id} from ${w.domain} is ${w.status === 'held' ? 'held after reports' : 'waiting for approval'}. Read it with: node scripts/notices.mjs show ${w.id}`);
    const sig = (await ctx.db.prepare('SELECT service_id, kind, detail, date, url FROM standards_signals WHERE told_at IS NULL ORDER BY first_seen LIMIT 20').all()).results;
    for (const s of sig) lines.push([`${s.service_id}: ${s.detail}${s.date ? ` (date ${s.date})` : ''}, read at `, { href: s.url, label: s.url }, '. Check the vendor\'s own notice before changing the entry.']);
    if (sig.length) await ctx.db.prepare('UPDATE standards_signals SET told_at = ? WHERE told_at IS NULL AND rowid IN (SELECT rowid FROM standards_signals WHERE told_at IS NULL ORDER BY first_seen LIMIT 20)').bind(nowIso(ctx)).run();
  } catch { /* the tables are missing until the migration runs */ }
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
