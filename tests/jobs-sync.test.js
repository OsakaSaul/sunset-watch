import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRY } from '../src/generated/registry.js';
import { baselineOf } from './helpers/baseline.js';
const SYNC_CHUNK = 10;   // tests/helpers/ctx.js sets env SYNC_CHUNK=10 (live: src/jobs/sync.js SYNC_CHUNK)
import { runTick } from '../src/jobs/tick.js';
import { headline } from '../src/emails/alert.js';
import { THRESHOLDS } from '../src/jobs/reminders.js';
import { makeTestCtx, toNextUtc } from './helpers/ctx.js';

const clone = () => structuredClone(baselineOf(REGISTRY));
const byId = (r, id) => r.apis.find((a) => a.id === id);
const events = (t) => t.db.rows('SELECT service_id, kind, old_json, new_json FROM service_events ORDER BY id');
const jobRow = (t, name) => t.db.row('SELECT * FROM jobs WHERE name = ?', name);

// runs ticks until the sync job has finished (or gives up)
async function syncUntilDone(t) {
  for (let i = 0; i < 10; i += 1) {
    await runTick(t.ctx);
    if (JSON.parse(jobRow(t, 'sync').state_json).rev === t.ctx.registryRev) return i + 1;
    t.clock.minutes(5);
  }
  throw new Error('sync did not finish');
}

test('the very first sync writes the 22 starting services in 3 ticks and creates no events', async () => {
  const t = await makeTestCtx({ seed: false });
  assert.equal(await syncUntilDone(t), Math.ceil(22 / SYNC_CHUNK));
  assert.equal(t.db.count('services'), 22);
  assert.deepEqual(events(t), []);
  assert.equal(t.db.row("SELECT replacement_state FROM services WHERE id = 'alexa-awis'").replacement_state, 'unverified');
  assert.equal(JSON.parse(jobRow(t, 'sync').state_json).rev, t.ctx.registryRev);
  assert.match(JSON.parse(jobRow(t, 'sync').state_json).first_at, /^2026-12-01T/);
});

test('once synced, the job is not due again until the registry changes', async () => {
  const t = await makeTestCtx({ seed: false });
  await syncUntilDone(t);
  t.db.resetStats();
  const r = await runTick(t.ctx);
  assert.equal(r.sync, undefined, 'no sync job ran');
});

test('a changed registry gives one event per change, written with the row, and running it again creates nothing', async () => {
  const t = await makeTestCtx({ seed: false });
  await syncUntilDone(t);
  const next = clone();
  byId(next, 'google-custom-search').date = '2027-03-01';
  next.apis.push({ id: 'new-api', name: 'New API', status: 'scheduled', date: '2027-06-30', summary: 'New API will be retired on 30 June 2027.', source: { url: 'https://example.com/n', read_on: '2026-12-01' }, quote: 'The new API ends June 30, 2027.', hosts: ['api.example.com'] });
  t.ctx.registry = next;
  t.ctx.registryRev = 'rev-2';
  t.clock.minutes(5);
  await syncUntilDone(t);
  const ev = events(t);
  assert.deepEqual(ev.map((e) => [e.service_id, e.kind]), [['google-custom-search', 'update'], ['new-api', 'new']]);
  assert.equal(JSON.parse(ev[0].old_json).date, '2027-01-01');
  assert.equal(JSON.parse(ev[0].new_json).date, '2027-03-01');
  assert.equal(t.db.row("SELECT date FROM services WHERE id = 'google-custom-search'").date, '2027-03-01');
  assert.equal(t.db.count('services'), 23);
  // the same revision again: nothing
  const state = JSON.parse(jobRow(t, 'sync').state_json);
  t.db.prepare('UPDATE jobs SET state_json = ? WHERE name = ?').bind(JSON.stringify({ ...state, rev: 'old' }), 'sync').run();
  t.clock.minutes(5);
  await syncUntilDone(t);
  assert.equal(events(t).length, 2, 'running sync again for the same registry made no new events');
});

test('a registry that changes while a sync is half done starts again from the first entry', async () => {
  const t = await makeTestCtx({ seed: false });
  await runTick(t.ctx); // chunk 1 of 3
  assert.equal(JSON.parse(jobRow(t, 'sync').state_json).cursor, SYNC_CHUNK);
  const next = clone();
  byId(next, 'proxycurl').summary = 'A reworded summary.';
  t.ctx.registry = next;
  t.ctx.registryRev = 'rev-3';
  t.clock.minutes(5);
  await syncUntilDone(t);
  assert.equal(t.db.count('services'), 22);
  assert.equal(t.db.row("SELECT summary FROM services WHERE id = 'proxycurl'").summary, 'A reworded summary.');
  assert.deepEqual(events(t), [], 'the seeded run stayed a seed run');
});

test('a status change from moved to scheduled is an update event with the old and new state', async () => {
  const t = await makeTestCtx({ seed: false });
  await syncUntilDone(t);
  const next = clone();
  Object.assign(byId(next, 'x-v11-search'), { status: 'scheduled', date: '2027-02-01' });
  t.ctx.registry = next;
  t.ctx.registryRev = 'rev-4';
  t.clock.minutes(5);
  await syncUntilDone(t);
  const [e] = events(t);
  assert.equal(e.kind, 'update');
  assert.equal(headline({ kind: e.kind, old: JSON.parse(e.old_json), new: JSON.parse(e.new_json) }), 'status changed from moved to scheduled; end date announced: 2027-02-01');
});

// ---- reminders -----------------------------------------------------------------------------

async function runReminders(t) {
  toNextUtc(t, '01:00');
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); if (jobRow(t, 'reminders').next_due_at > t.clock.iso()) break; }
}
const reminders = (t) => t.db.rows("SELECT service_id, new_json FROM service_events WHERE kind = 'reminder' ORDER BY id").map((r) => ({ service: r.service_id, ...JSON.parse(r.new_json) }));

test('reminders: none at 31 days, one at 30, none the next day, one at 7, none after the date', async () => {
  const t = await makeTestCtx({ start: '2026-11-30T12:00:00Z' }); // Google Custom Search ends 2027-01-01
  await runTick(t.ctx); // creates the job rows
  assert.deepEqual(THRESHOLDS, [30, 7]);
  await runReminders(t); // 2026-12-01 01:00 -> 31 days left
  assert.deepEqual(reminders(t), []);
  await runReminders(t); // 2026-12-02 -> 30 days
  assert.deepEqual(reminders(t), [{ service: 'google-custom-search', days: 30, threshold: 30, date: '2027-01-01' }]);
  await runReminders(t); // 29 days: same threshold, nothing new
  assert.equal(reminders(t).length, 1);
  while (t.clock.iso() < '2026-12-25T00:00:00Z') await runReminders(t); // run daily until 2026-12-25 -> 7 days left
  assert.deepEqual(reminders(t).map((r) => [r.threshold, r.days]), [[30, 30], [7, 7]]);
  while (t.clock.iso() < '2027-01-05T00:00:00Z') await runReminders(t); // past the date
  assert.equal(reminders(t).length, 2, 'nothing for a date that has passed');
});

test('a reminder says how many days are really left, and a service first seen 5 days out gets one 7-day reminder, not two', async () => {
  const t = await makeTestCtx({ start: '2026-12-27T12:00:00Z' }); // 5 days before 2027-01-01
  await runTick(t.ctx);
  await runReminders(t);
  assert.deepEqual(reminders(t), [{ service: 'google-custom-search', days: 4, threshold: 7, date: '2027-01-01' }]);
  assert.equal(headline({ kind: 'reminder', old: null, new: reminders(t)[0] }), 'ends in 4 days (2027-01-01)');
});

test('when the end date changes, the new date gets its own reminders', async () => {
  const t = await makeTestCtx({ start: '2026-12-20T12:00:00Z' });
  await runTick(t.ctx);
  await runReminders(t); // 2026-12-21 -> 11 days
  assert.equal(reminders(t).length, 1);
  await t.db.prepare("UPDATE services SET date = '2027-02-15' WHERE id = 'google-custom-search'").run();
  while (t.clock.iso() < '2027-01-17T00:00:00Z') await runReminders(t);
  assert.deepEqual(reminders(t).map((r) => [r.threshold, r.date]), [[30, '2027-01-01'], [30, '2027-02-15']]);
});

test('no reminder for ended or moved services, or for a scheduled date that has already passed', async () => {
  const t = await makeTestCtx({ start: '2026-12-02T12:00:00Z' });
  await runTick(t.ctx);
  await runReminders(t);
  assert.deepEqual(reminders(t).map((r) => r.service), ['google-custom-search'], 'Lusha (2026-11-30) has passed; ended and moved entries have no future date');
});
