import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_PAGE, EVENTS_PER_EMAIL } from '../src/jobs/alerts.js';
import { runTick } from '../src/jobs/tick.js';
import { suppress } from '../src/lib/email-address.js';
import { addEvent, addSubscriber, makeTestCtx, toNextUtc } from './helpers/ctx.js';
import { rng } from './helpers/gen.js';

const jobRow = (t, name) => t.db.row('SELECT * FROM jobs WHERE name = ?', name);
const alertRows = (t) => t.db.rows("SELECT id, subscriber_id, status, payload_json FROM outbox WHERE kind = 'alert' ORDER BY id").map((r) => ({ ...r, ids: JSON.parse(r.payload_json).eventIds }));

// Runs ticks from the next 01:05 UTC until the alerts job has finished its pass (it walks the subscribers a page a tick).
async function runAlertsPass(t) {
  await runTick(t.ctx); // creates the job rows on the very first tick
  toNextUtc(t, '01:05');
  for (let i = 0; i < 60; i += 1) {
    await runTick(t.ctx);
    t.clock.minutes(5);
    const row = jobRow(t, 'alerts');
    if (row.next_due_at > t.clock.iso() && JSON.parse(row.state_json).cursor === 0) {
      for (let k = 0; k < 40 && t.db.count('outbox', "status IN ('queued', 'sending')") > 0; k += 1) { await runTick(t.ctx); t.clock.minutes(5); } // send what was queued
      return i + 1;
    }
  }
  throw new Error('the alerts job did not finish');
}

test('one email per subscriber holding all their events; people who watch nothing affected get nothing', async () => {
  const t = await makeTestCtx();
  const a = await addSubscriber(t, 'a@example.com', { services: ['proxycurl', 'google-custom-search'], watchedAt: '2026-11-01T00:00:00.000Z' });
  const b = await addSubscriber(t, 'b@example.com', { services: ['bing-search'], watchedAt: '2026-11-01T00:00:00.000Z' });
  const e1 = await addEvent(t, 'proxycurl', 'update');
  const e2 = await addEvent(t, 'google-custom-search', 'update');
  await addEvent(t, 'x-v11-search', 'update'); // nobody watches it
  await runAlertsPass(t);
  const rows = alertRows(t);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].subscriber_id, rows[0].ids], [a, [e1, e2]]);
  assert.equal(t.db.count('delivered_events', 'subscriber_id = ?', a), 2);
  assert.equal(t.db.count('delivered_events', 'subscriber_id = ?', b), 0);
  const mail = t.ses.requests.map((r) => r.body.Content.Simple).find((m) => /2 updates/.test(m.Subject.Data));
  assert.ok(mail, 'the two events went out as one email');
  assert.deepEqual(t.ses.recipients(), ['a@example.com']);
});

test('running the job again, on the same day or the next, sends nothing that was already sent', async () => {
  const t = await makeTestCtx();
  await addSubscriber(t, 'a@example.com', { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' });
  await addEvent(t, 'proxycurl', 'update');
  await runAlertsPass(t);
  await runAlertsPass(t);
  await runAlertsPass(t);
  assert.equal(alertRows(t).length, 1);
  assert.equal(t.ses.recipients().filter((x) => x === 'a@example.com').length, 1, 'one alert email in all');
  await addEvent(t, 'proxycurl', 'update');
  await runAlertsPass(t);
  assert.equal(alertRows(t).length, 2, 'a new event is a new email');
});

test('only confirmed, unsuppressed subscribers get alerts', async () => {
  const t = await makeTestCtx();
  const w = { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' };
  const ok = await addSubscriber(t, 'ok@example.com', w);
  await addSubscriber(t, 'pending@example.com', { ...w, status: 'pending' });
  await addSubscriber(t, 'unsub@example.com', { ...w, status: 'unsubscribed' });
  await addSubscriber(t, 'bounced@example.com', { ...w, status: 'bounced' });
  await addSubscriber(t, 'sup@example.com', w);
  await suppress(t.ctx, 'sup@example.com', 'bounce');
  await addEvent(t, 'proxycurl', 'update');
  await runAlertsPass(t);
  assert.deepEqual(alertRows(t).map((r) => r.subscriber_id), [ok]);
  assert.deepEqual(t.ses.recipients(), ['ok@example.com']);
});

test('an event made before someone started watching the service is not sent to them', async () => {
  const t = await makeTestCtx();
  await addEvent(t, 'proxycurl', 'update', { at: '2026-11-15T00:00:00.000Z' });
  await addSubscriber(t, 'late@example.com', { services: ['proxycurl'], watchedAt: '2026-11-20T00:00:00.000Z' });
  await addSubscriber(t, 'early@example.com', { services: ['proxycurl'], watchedAt: '2026-11-10T00:00:00.000Z' });
  await runAlertsPass(t);
  assert.deepEqual(t.ses.recipients(), ['early@example.com']);
});

test('the subscribers are walked a page a tick, one email each, and every tick stays inside 50 queries and subrequests', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 12; i += 1) await addSubscriber(t, `s${i}@example.com`, { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' });
  await addEvent(t, 'proxycurl', 'update');
  await runTick(t.ctx);
  toNextUtc(t, '01:05');
  let worst = 0;
  let ticks = 0;
  for (; ticks < 30; ticks += 1) {
    t.db.resetStats();
    const sent = t.ses.count;
    await runTick(t.ctx);
    worst = Math.max(worst, t.db.stats.queries + (t.ses.count - sent));
    t.clock.minutes(5);
    if (alertRows(t).length === 12 && t.db.count('outbox', "status = 'queued'") === 0) break;
  }
  assert.equal(alertRows(t).length, 12);
  assert.equal(new Set(alertRows(t).map((r) => r.subscriber_id)).size, 12);
  assert.ok(worst <= 50, `the busiest tick used ${worst} queries and subrequests`);
  assert.ok(Math.ceil(12 / ALERT_PAGE) <= ticks + 1);
  assert.equal(t.ses.recipients().filter((x) => x !== 'hello@scriptsold.com').length, 12);
});

test('an email holds at most 25 events; the rest go in the next day\'s email', async () => {
  const t = await makeTestCtx();
  await addSubscriber(t, 'a@example.com', { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' });
  for (let i = 0; i < 30; i += 1) await addEvent(t, 'proxycurl', 'update');
  await runAlertsPass(t);
  assert.deepEqual(alertRows(t).map((r) => r.ids.length), [EVENTS_PER_EMAIL]);
  await runAlertsPass(t);
  assert.deepEqual(alertRows(t).map((r) => r.ids.length), [25, 5]);
  assert.equal(new Set(alertRows(t).flatMap((r) => r.ids)).size, 30, 'no event twice');
});

test('if the batch for one subscriber fails, nothing of theirs is half written and the next pass delivers it, once', async () => {
  const t = await makeTestCtx();
  const a = await addSubscriber(t, 'a@example.com', { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' });
  const b = await addSubscriber(t, 'b@example.com', { services: ['proxycurl'], watchedAt: '2026-11-01T00:00:00.000Z' });
  await addEvent(t, 'proxycurl', 'update');
  const realBatch = t.db.batch;
  let failed = 0;
  t.db.batch = async (stmts) => {
    if (failed === 0 && stmts.some((s) => /INTO delivered_events/.test(s.sql)) && stmts.some((s) => s.params.includes('a@example.com'))) { failed += 1; throw new Error('the database went away'); }
    return realBatch(stmts);
  };
  await runAlertsPass(t);
  assert.equal(failed, 1);
  assert.deepEqual(alertRows(t).map((r) => r.subscriber_id), [b]);
  assert.equal(t.db.count('delivered_events', 'subscriber_id = ?', a), 0, 'nothing half-written');
  await runAlertsPass(t);
  assert.deepEqual(alertRows(t).map((r) => r.subscriber_id), [b, a]);
  assert.equal(t.ses.recipients().filter((x) => x !== 'hello@scriptsold.com').length, 2, 'one alert email each');
});

// ---- properties: the guarantees hold for random sign-ups, watches, events, suppressions and failures -----------------

const SERVICES = ['proxycurl', 'clearbit-logo', 'bing-search', 'google-custom-search', 'x-v11-search', 'alexa-awis'];
const STATUSES = ['confirmed', 'confirmed', 'confirmed', 'pending', 'unsubscribed', 'bounced'];

async function scenario(seed) {
  const r = rng(seed);
  const t = await makeTestCtx({ start: '2026-12-01T00:00:00.000Z', env: { DAILY_SEND_CAP: '10000' } });
  const subs = [];
  const n = r.int(3, 11);
  for (let i = 0; i < n; i += 1) {
    const status = r.pick(STATUSES);
    const watched = r.sample(SERVICES, r.int(0, 4));
    const id = await addSubscriber(t, `p${seed}-${i}@example.com`, { status, services: [] });
    const watches = [];
    for (const s of watched) {
      const at = new Date(Date.parse('2026-11-10T00:00:00Z') + r.int(0, 20) * 86400000).toISOString();
      await t.db.prepare('INSERT INTO watches (subscriber_id, service_id, created_at) VALUES (?, ?, ?)').bind(id, s, at).run();
      watches.push({ service: s, at });
    }
    const suppressed = status === 'confirmed' && r.chance(0.2);
    if (suppressed) await suppress(t.ctx, `p${seed}-${i}@example.com`, r.pick(['unsubscribe', 'bounce']));
    subs.push({ id, status, suppressed, watches });
  }
  const events = [];
  for (let i = 0; i < r.int(0, 14); i += 1) {
    const service = r.pick(SERVICES);
    const at = new Date(Date.parse('2026-11-10T00:00:00Z') + r.int(0, 25) * 86400000).toISOString();
    events.push({ id: await addEvent(t, service, r.pick(['update', 'new', 'source_moved']), { at }), service, at });
  }
  return { t, subs, events, r };
}

// An independent statement of the rule, over every event in the database (the daily job also makes reminder events).
const eligiblePairs = ({ subs }, t) => {
  const events = t.db.rows('SELECT id, service_id, created_at FROM service_events').map((e) => ({ id: e.id, service: e.service_id, at: e.created_at }));
  const out = new Set();
  for (const s of subs) {
    if (s.status !== 'confirmed' || s.suppressed) continue;
    for (const e of events) if (s.watches.some((w) => w.service === e.service && e.at >= w.at)) out.add(`${s.id}:${e.id}`);
  }
  return out;
};

for (let seed = 1; seed <= 40; seed += 1) {
  test(`property, seed ${seed}: every eligible event is sent to every eligible subscriber exactly once, to nobody else, through failures and repeats`, async () => {
    const sc = await scenario(seed);
    const { t, r } = sc;
    // a flaky database during the first passes: some alert batches fail, some ticks repeat
    const realBatch = t.db.batch;
    let flaky = true;
    t.db.batch = async (stmts) => {
      if (flaky && stmts.some((s) => /INTO delivered_events/.test(s.sql)) && r.chance(0.35)) throw new Error('the database went away');
      return realBatch(stmts);
    };
    for (let pass = 0; pass < 3; pass += 1) { await runAlertsPass(sc.t); if (r.chance(0.5)) await runAlertsPass(sc.t); }
    flaky = false;
    for (let pass = 0; pass < 3; pass += 1) await runAlertsPass(sc.t); // enough clean passes to finish everything, including the 25 an email limit

    const sent = new Map(); // "subscriber:event" -> times it appears in an alert email's payload
    for (const row of alertRows(t)) {
      assert.ok(row.ids.length > 0, 'an alert row with no event');
      for (const id of row.ids) sent.set(`${row.subscriber_id}:${id}`, (sent.get(`${row.subscriber_id}:${id}`) || 0) + 1);
    }
    for (const [pair, times] of sent) assert.equal(times, 1, `${pair} was sent ${times} times`);
    const want = eligiblePairs(sc, t);
    assert.deepEqual([...sent.keys()].sort(), [...want].sort(), 'exactly the eligible pairs, no more and no fewer');
    const delivered = new Set(t.db.rows('SELECT subscriber_id, event_id FROM delivered_events').map((d) => `${d.subscriber_id}:${d.event_id}`));
    assert.deepEqual([...delivered].sort(), [...sent.keys()].sort(), 'delivered_events matches the payloads');
    for (const row of alertRows(t)) {
      const s = sc.subs.find((x) => x.id === row.subscriber_id);
      assert.equal(s.status, 'confirmed');
      assert.equal(s.suppressed, false, 'the suppression list always wins');
    }
  });
}
