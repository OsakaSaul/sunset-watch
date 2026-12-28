import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTick, JOBS } from '../src/jobs/tick.js';
import { cleanupJob } from '../src/jobs/cleanup.js';
import { dailyCheckJob, maintainerLines, STALE_DAYS } from '../src/jobs/daily-check.js';
import { spyConsole } from './helpers/console-spy.js';
import { makeTestCtx, addSubscriber, toNextUtc } from './helpers/ctx.js';
import { createFakePages } from './helpers/fake-pages.js';
// Row 6136: a maintainer line is a string or a list of parts (text and { href, label } links).
const lineText = (l) => (Array.isArray(l) ? l.map((p) => (typeof p === 'string' ? p : `${p.label} <${p.href}>`)).join('') : l);

const jobRow = (t, name) => t.db.row('SELECT * FROM jobs WHERE name = ?', name);
const setJob = (t, name, fields) => {
  const keys = Object.keys(fields);
  return t.db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE name = ?`).bind(...keys.map((k) => fields[k]), name).run();
};

test('cleanup removes expired tokens, sessions and stale pending sign-ups, and unsubscribed people after 24 hours', async () => {
  const t = await makeTestCtx();
  const now = t.clock.iso();
  const old = new Date(t.clock.now() - 3 * 86400000).toISOString();
  const future = new Date(t.clock.now() + 86400000).toISOString();
  const pend = await addSubscriber(t, 'pending@example.com', { status: 'pending', services: ['proxycurl'] });
  await t.db.prepare('UPDATE subscribers SET pending_until = ? WHERE id = ?').bind(old, pend).run();
  const livePend = await addSubscriber(t, 'live@example.com', { status: 'pending', services: ['proxycurl'] });
  await t.db.prepare('UPDATE subscribers SET pending_until = ? WHERE id = ?').bind(future, livePend).run();
  const gone = await addSubscriber(t, 'gone@example.com', { status: 'unsubscribed', services: ['proxycurl'] });
  await t.db.prepare('UPDATE subscribers SET unsubscribed_at = ? WHERE id = ?').bind(old, gone).run();
  const undo = await addSubscriber(t, 'undo@example.com', { status: 'unsubscribed', services: ['proxycurl'] });
  await t.db.prepare('UPDATE subscribers SET unsubscribed_at = ? WHERE id = ?').bind(now, undo).run();
  const keep = await addSubscriber(t, 'keep@example.com', { services: ['proxycurl'] });
  await t.db.prepare('INSERT INTO tokens (subscriber_id, purpose, expires_at) VALUES (?, ?, ?)').bind(keep, 'signin', old).run();
  await t.db.prepare('INSERT INTO tokens (subscriber_id, purpose, expires_at) VALUES (?, ?, ?)').bind(keep, 'signin', future).run();
  await t.db.prepare('INSERT INTO sessions (hash, subscriber_id, expires_at) VALUES (?, ?, ?)').bind('a', keep, old).run();
  await t.db.prepare('INSERT INTO sessions (hash, subscriber_id, expires_at) VALUES (?, ?, ?)').bind('b', keep, future).run();
  await cleanupJob.run(t.ctx);
  const ids = t.db.rows('SELECT id FROM subscribers ORDER BY id').map((r) => r.id);
  assert.deepEqual(ids, [livePend, undo, keep]);
  assert.equal(t.db.count('watches'), 3);
  assert.equal(t.db.count('tokens'), 1);
  assert.equal(t.db.count('sessions'), 1);
  t.db.resetStats();
  await cleanupJob.run(t.ctx);
  assert.ok(t.db.stats.queries <= 3, 'one batch');
});

test('daily check says nothing when nothing needs a person', async () => {
  const t = await makeTestCtx({ start: '2026-11-10T00:00:00.000Z' });
  const r = await dailyCheckJob.run(t.ctx);
  assert.equal(r.queued, 0);
  assert.equal(t.db.count('outbox'), 0);
});

test('daily check lists failed mail, waiting mail, a passed date and a stale source, and keeps them as notes, mailing nobody', async () => {
  const t = await makeTestCtx();
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO outbox (to_email, kind, payload_json, status, next_attempt_at, error_class, created_at) VALUES ('a@example.com','alert','{}','failed',?, 'auth', ?)").bind(iso, iso).run();
  await t.db.prepare("INSERT INTO outbox (to_email, kind, payload_json, status, next_attempt_at, error_class, created_at) VALUES ('b@example.com','alert','{}','queued',?, 'cap', ?)").bind(iso, iso).run();
  await t.db.prepare("INSERT INTO outbox (to_email, kind, payload_json, status, next_attempt_at, error_class, created_at) VALUES ('c@example.com','alert','{}','queued',?, 'not_configured', ?)").bind(iso, iso).run();
  await t.db.prepare("UPDATE services SET status = 'scheduled', date = '2026-11-01' WHERE id = 'proxycurl'").run();
  await t.db.prepare("INSERT INTO jobs (name, state_json) VALUES ('sync', ?)").bind(JSON.stringify({ first_at: new Date(t.clock.now() - (STALE_DAYS + 1) * 86400000).toISOString() })).run();
  const rows = t.db.rows('SELECT name, state_json FROM jobs');
  const lines = await maintainerLines(t.ctx, rows);
  const text = lines.map(lineText).join('\n');
  assert.match(text, /refused the credential/);
  assert.match(text, /daily send cap/);
  assert.match(text, /credentials are not set/);
  assert.match(text, /proxycurl.*2026-11-01.*not marked ended: .*Read its notice <https:\/\//s, 'the notice is a link, and the reason is given');
  assert.match(text, /not been re-checked for 45 days/);
  await dailyCheckJob.run(t.ctx);
  // Row 7189: kept as notes, once each, and nobody is mailed
  assert.equal(t.db.count('outbox', "kind = 'maintainer'"), 0);
  assert.equal(t.db.count('look_notes'), lines.length);
  await t.db.prepare("UPDATE look_notes SET done_at = '2026-12-01T00:00:00.000Z'").run();
  await dailyCheckJob.run(t.ctx);
  assert.equal(t.db.count('look_notes'), lines.length, 'seen again: no second row');
  assert.equal(t.db.count('look_notes', 'times = 2 AND done_at IS NULL'), lines.length, 'counted up and open again');
  assert.equal(t.db.row("SELECT status FROM services WHERE id = 'proxycurl'").status, 'scheduled', 'status untouched');
});

test('an unfinished monthly re-check is reported after 3 days', async () => {
  const t = await makeTestCtx();
  const started = new Date(t.clock.now() - 4 * 86400000).toISOString();
  const lines = await maintainerLines(t.ctx, [{ name: 'recheck', state_json: JSON.stringify({ status: 'running', started_at: started }) }]);
  assert.ok(lines.some((l) => l.includes('has not finished')));
});

test('a tick runs at most one job besides the outbox', async () => {
  const t = await makeTestCtx({ seed: false });
  const first = await runTick(t.ctx);
  const names = Object.keys(first).filter((k) => k !== 'outbox');
  assert.equal(names.length, 1);
  assert.equal(names[0], 'sync');
});

test('row 6577: from vendor-pages on, a job overdue by 20 minutes goes first, the longest wait first; the head keeps its place', async () => {
  const { tickOrder, STARVED_MINUTES } = await import('../src/jobs/tick.js');
  const t = await makeTestCtx({ seed: false });
  const ago = (m) => new Date(t.clock.now() - m * 60000).toISOString();
  const byName = new Map([
    ['vendor-pages', { name: 'vendor-pages', next_due_at: ago(5) }],
    ['doomsday-refresh', { name: 'doomsday-refresh', next_due_at: ago(STARVED_MINUTES - 1) }],
    ['moves', { name: 'moves', next_due_at: ago(25) }],
    ['price-history-known', { name: 'price-history-known', next_due_at: ago(40) }],
    ['sync', { name: 'sync', next_due_at: null }],
    ['reminders', { name: 'reminders', next_due_at: ago(60) }],
  ]);
  const names = JOBS.map((j) => j.name);
  const h = names.indexOf('vendor-pages');
  const order = tickOrder(t.ctx, byName).map((j) => j.name);
  assert.deepEqual(order.slice(0, h), names.slice(0, h), 'sync, the daily jobs and the project jobs are never displaced');
  assert.deepEqual(order.slice(h, h + 2), ['price-history-known', 'moves']);
  assert.deepEqual(order.slice(h + 2), names.slice(h).filter((n) => n !== 'price-history-known' && n !== 'moves'), 'the rest keep the JOBS order');
  assert.equal(order.length, JOBS.length);
  // nothing starved: exactly the JOBS order
  assert.deepEqual(tickOrder(t.ctx, new Map()).map((j) => j.name), JOBS.map((j) => j.name));
});

test('row 6577: three 10-minute jobs no longer starve a later one', async () => {
  // The live state of 12-23: the three always-due jobs took every 5-minute tick in turn. Stand-ins with the same names
  // and schedules; the later job must get a tick within the starve window plus one tick.
  const { tickOrder } = await import('../src/jobs/tick.js');
  const t = await makeTestCtx({ seed: false });
  const rows = new Map(['vendor-pages', 'doomsday-refresh', 'doomsday-status', 'price-history-known'].map((n) => [n, { name: n, next_due_at: t.clock.iso() }]));
  const ran = [];
  for (let tick = 0; tick < 24; tick += 1) {
    const now = t.clock.iso();
    const job = tickOrder(t.ctx, rows).find((j) => rows.get(j.name)?.next_due_at <= now);
    if (job) { ran.push([tick, job.name]); rows.get(job.name).next_due_at = new Date(t.clock.now() + 10 * 60000).toISOString(); }
    t.clock.minutes(5);
  }
  const later = ran.filter(([, n]) => n === 'price-history-known').map(([k]) => k);
  assert.ok(later.length >= 3, `price-history-known ran at ticks ${later.join(', ')} in 2 hours`);
  assert.ok(later[0] <= 5, 'first run within 25 minutes');
});

test('jobs get their next due time from their schedule', async () => {
  const t = await makeTestCtx();
  await runTick(t.ctx);
  const due = (n) => jobRow(t, n).next_due_at;
  assert.match(due('reminders'), /T01:00:00/);
  assert.match(due('alerts'), /T01:05:00/);
  assert.match(due('cleanup'), /T01:15:00/);
  assert.match(due('daily_check'), /T01:20:00/);
  assert.equal(JOBS.length, new Set(JOBS.map((j) => j.name)).size);
});

test('a job that holds the lease is skipped, and a failing job records only its error name and retries in 15 minutes', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 4; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  toNextUtc(t, '01:16');
  await setJob(t, 'reminders', { next_due_at: '2099-01-01T00:00:00.000Z' });
  await setJob(t, 'alerts', { next_due_at: '2099-01-01T00:00:00.000Z' });
  await setJob(t, 'cleanup', { lease_until: new Date(t.clock.now() + 5 * 60000).toISOString(), next_due_at: t.clock.iso() });
  await setJob(t, 'daily_check', { next_due_at: '2099-01-01T00:00:00.000Z' });
  const r = await runTick(t.ctx);
  assert.equal(r.cleanup, undefined, 'leased job not run');

  await setJob(t, 'cleanup', { lease_until: null, next_due_at: t.clock.iso() });
  const spy = spyConsole();
  const original = t.ctx.db.batch;
  t.ctx.db.batch = async () => { const e = new TypeError('secret detail alice@example.com'); throw e; };
  let res;
  try {
    res = await runTick(t.ctx);
  } finally {
    t.ctx.db.batch = original;
    spy.restore();
  }
  assert.equal(res.cleanup.failed, true);
  const row = jobRow(t, 'cleanup');
  assert.equal(row.last_error, 'TypeError');
  assert.equal(row.lease_until, null);
  assert.equal(Date.parse(row.next_due_at), t.clock.now() + 15 * 60000);
  assert.ok(!spy.text().includes('alice'));
  assert.ok(!spy.text().includes('secret detail'));
  assert.match(spy.text(), /job_failed cleanup/);
});

test('every tick of a busy day stays within 50 database queries', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 30; i += 1) await addSubscriber(t, `u${i}@example.com`, { services: ['proxycurl', 'clearbit-enrichment'] });
  let worst = 0;
  for (let i = 0; i < 300; i += 1) {
    t.db.resetStats();
    await runTick(t.ctx);
    worst = Math.max(worst, t.db.stats.queries);
    t.clock.minutes(5);
  }
  assert.ok(worst <= 50, `worst tick used ${worst}`);
});

test('a scheduled date that has passed is reported daily, unless the entry carries a status note; the note is shown by the guard', async () => {
  const { REGISTRY } = await import('../src/generated/registry.js');
  const { baselineOf } = await import('./helpers/baseline.js');
  const reg = structuredClone(baselineOf(REGISTRY));
  const lusha = reg.apis.find((a) => a.id === 'lusha-person-v2');
  Object.assign(lusha, { status: 'scheduled', status_note: 'held on purpose, for this test' });   // row 7189: the real entry has ended
  const t = await makeTestCtx({ registry: reg });
  assert.ok(!(await maintainerLines(t.ctx, [])).map(lineText).some((l) => l.includes('Lusha')), 'noted: not nagged about');
  delete lusha.status_note;
  assert.ok((await maintainerLines(t.ctx, [])).map(lineText).some((l) => l.includes('Lusha') && l.includes('has passed')), 'without the note it is reported');
});

test('row 6136: a passed date whose notice still says so is marked ended, with an event for watchers and a linked line', async () => {
  const t = await makeTestCtx();
  await t.db.prepare("UPDATE services SET status = 'scheduled', date = '2026-01-05', quote = 'The service is retired on 5 January 2026.' WHERE id = 'proxycurl'").run();
  const svc = t.db.row("SELECT id, source_url, quote FROM services WHERE id = 'proxycurl'");
  const pages = createFakePages({ [svc.source_url]: { status: 200, body: `<html><body><p>Notice. ${svc.quote} More text.</p></body></html>` } });
  t.ctx.fetch = pages.fetch;
  const lines = (await maintainerLines(t.ctx, [])).map(lineText);
  const line = lines.find((l) => l.includes(svc.id));
  assert.match(line, /marked ended automatically/);
  assert.ok(line.includes(`<${svc.source_url}>`), 'the notice is linked');
  assert.equal(t.db.row('SELECT status FROM services WHERE id = ?', svc.id).status, 'ended');
  const ev = t.db.rows(`SELECT kind, old_json, new_json FROM service_events WHERE service_id = '${svc.id}'`);
  assert.equal(ev.length, 1);
  assert.equal(JSON.parse(ev[0].new_json).status, 'ended');
  assert.equal(JSON.parse(ev[0].old_json).status, 'scheduled');
  // the next run neither repeats it nor changes anything
  const again = (await maintainerLines(t.ctx, [])).map(lineText);
  assert.ok(!again.some((l) => l.includes(svc.id)));
});

test('row 6136: a passed date whose notice no longer carries the quote is left as it is', async () => {
  const t = await makeTestCtx();
  await t.db.prepare("UPDATE services SET status = 'scheduled', date = '2026-01-05', quote = 'The service is retired on 5 January 2026.' WHERE id = 'proxycurl'").run();
  const svc = t.db.row("SELECT id, source_url, quote FROM services WHERE id = 'proxycurl'");
  t.ctx.fetch = createFakePages({ [svc.source_url]: { status: 200, body: '<html><body><p>Something else entirely.</p></body></html>' } }).fetch;
  const line = (await maintainerLines(t.ctx, [])).map(lineText).find((l) => l.includes(svc.id));
  assert.match(line, /not marked ended: the recorded quote is no longer in the notice/);
  assert.equal(t.db.rows(`SELECT status FROM services WHERE id = '${svc.id}'`)[0].status, 'scheduled');
  assert.equal(t.db.rows(`SELECT count(*) AS n FROM service_events WHERE service_id = '${svc.id}'`)[0].n, 0);
});
