// Row 6569: the known-changes price history test as a Worker job: one archive request a run, back-off on 429 (Retry-After
// first), progress kept so the run resumes, a result row per change. A scripted archive answers; nothing leaves the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './helpers/ctx.js';
import { priceHistoryKnownJob, knownStep } from '../src/jobs/price-history-known.js';
import { KNOWN, backoffMinutes, knownResult, pickPair, retryAfterMs } from '../src/lib/price-history-known.js';
import { runTick, JOBS } from '../src/jobs/tick.js';

const START = '2026-12-23T08:00:00.000Z';
const page = (plans) => `<html><body><main><h1>Pricing</h1>${plans.map(([n, p]) => `<section><h2>${n}</h2><p>${p}</p><p>Everything a team needs to build, ship and run apps, with support and the usual limits for this plan.</p></section>`).join('')}</main></body></html>`;
const BEFORE = page([['Free', '$0 per month, free forever'], ['Hobby', '$7 per month'], ['Professional', '$25 per month']]);
const AFTER = page([['Hobby', '$7 per month'], ['Professional', '$25 per month']]);

// An archive that answers CDX lists and copies; `script` can force answers for the first requests.
function archive(script = []) {
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    const forced = script.shift();
    if (forced) return new Response('slow down', { status: forced.status, headers: forced.retry ? { 'retry-after': forced.retry } : {} });
    if (url.includes('/cdx/')) {
      const from = /from=(\d{8})/.exec(url)[1];
      return new Response(JSON.stringify([['timestamp'], [`${from}120000`], [`${from.slice(0, 6)}${String(+from.slice(6) + 5).padStart(2, '0')}120000`]]), { status: 200 });
    }
    const ts = /\/web\/(\d+)id_\//.exec(url)[1];
    const k = KNOWN[0];
    return new Response(ts < k.after[0] ? BEFORE : AFTER, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  return { fetch, seen };
}
async function setup(script) {
  const t = await makeTestCtx({ start: START, env: { PRICE_HISTORY_KNOWN: '1', PRICE_HISTORY_KNOWN_RUN: '1' } });
  const a = archive(script);
  t.ctx.fetch = a.fetch;
  return { t, a };
}

test('helpers: the pair of captures, Retry-After, the back-off, the result', () => {
  assert.deepEqual(pickPair(['20220901120000', '20220902120000', '20220910120000']), ['20220902120000', '20220910120000']);
  assert.equal(pickPair(['20220901120000']), null);
  assert.equal(retryAfterMs('120', 0), 120000);
  assert.equal(retryAfterMs('Wed, 23 Dec 2026 09:00:00 GMT', Date.parse('2026-12-23T08:00:00Z')), 3600000);
  assert.equal(retryAfterMs('', 0), null);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(backoffMinutes), [30, 60, 120, 240, 360, 360]);
  assert.equal(knownResult(KNOWN[0], 3, ['free_plan_cut']), 'not readable');
  assert.equal(knownResult(KNOWN[0], 4, ['free_plan_cut']), 'hit');
  assert.equal(knownResult(KNOWN[0], 4, ['price_up']), 'miss');
});

test('one change: 6 requests, 4 copies kept, one result row', async () => {
  const { t, a } = await setup();
  let s = { run: 1, i: 0, step: 'before', queue: [], tries: 0, backoff_n: 0, next_at: null, done_at: null };
  for (let n = 0; n < 7; n++) s = (await knownStep(t.ctx, s)).state;
  assert.equal(a.seen.length, 6, 'two lists and four copies, one request a step');
  assert.equal(s.i, 1);
  assert.equal(t.db.count('price_known_copies', 'run = 1 AND case_i = 0 AND text_gz IS NOT NULL'), 4);
  assert.equal(t.db.count('price_known_requests', 'run = 1'), 6);
  const r = t.db.row('SELECT * FROM price_known_results WHERE run = 1 AND case_i = 0');
  assert.equal(r.name, KNOWN[0].name);
  assert.ok(['hit', 'miss'].includes(r.result));
  assert.equal(JSON.parse(r.detail_json).copies.length, 4);
});

test('a 429 waits for Retry-After (or the back-off), then the same request is made again', async () => {
  const { t, a } = await setup([{ status: 429, retry: '7200' }, { status: 429 }]);
  await t.db.prepare("INSERT INTO jobs (name, state_json, next_due_at) VALUES ('price-history-known', '{}', ?)").bind(START).run();
  const row = () => t.db.row("SELECT * FROM jobs WHERE name = 'price-history-known'");
  let res = await priceHistoryKnownJob.run(t.ctx, row());
  assert.ok(res.limited);
  assert.equal(res.state.next_at, '2026-12-23T10:00:00.000Z', 'two hours from Retry-After, longer than the 30-minute back-off');
  assert.equal(t.db.row('SELECT wait_s FROM price_known_requests').wait_s, 7200);
  await t.db.prepare("UPDATE jobs SET state_json = ?, next_due_at = ? WHERE name = 'price-history-known'").bind(JSON.stringify(res.state), '2026-12-23T08:10:00.000Z').run();
  t.clock.set('2026-12-23T09:00:00.000Z');
  assert.equal(await priceHistoryKnownJob.due(t.ctx, row()), false, 'not before Retry-After');
  t.clock.set('2026-12-23T10:00:00.000Z');
  assert.equal(await priceHistoryKnownJob.due(t.ctx, row()), true);
  res = await priceHistoryKnownJob.run(t.ctx, row());
  assert.ok(res.limited);
  assert.equal(res.state.backoff_n, 2);
  assert.equal(res.state.next_at, '2026-12-23T11:00:00.000Z', 'no Retry-After: the second back-off, 60 minutes');
  assert.equal(a.seen[0], a.seen[1], 'the refused request is the one tried again');
  await t.db.prepare("UPDATE jobs SET state_json = ? WHERE name = 'price-history-known'").bind(JSON.stringify(res.state)).run();
  t.clock.set('2026-12-23T11:00:00.000Z');
  res = await priceHistoryKnownJob.run(t.ctx, row());
  assert.equal(res.listed, 'before');
  assert.equal(res.state.backoff_n, 0);
});

test('off unless PRICE_HISTORY_KNOWN is 1; a finished run stays finished; it runs before the re-check', async () => {
  const t = await makeTestCtx({ start: START });
  let called = 0;
  t.ctx.fetch = async () => { called++; return new Response('', { status: 500 }); };
  await t.db.prepare("INSERT INTO jobs (name, state_json, next_due_at) VALUES ('price-history-known', '{}', ?)").bind(START).run();
  assert.equal(await priceHistoryKnownJob.due(t.ctx, t.db.row("SELECT * FROM jobs WHERE name = 'price-history-known'")), false);
  await runTick(t.ctx);
  assert.equal(called, 0);
  t.ctx.env = { ...t.ctx.env, PRICE_HISTORY_KNOWN: '1' };
  await t.db.prepare("UPDATE jobs SET state_json = ? WHERE name = 'price-history-known'").bind(JSON.stringify({ run: 1, i: KNOWN.length, done_at: START })).run();
  assert.equal(await priceHistoryKnownJob.due(t.ctx, t.db.row("SELECT * FROM jobs WHERE name = 'price-history-known'")), false);
  const names = JOBS.map((j) => j.name);
  assert.ok(names.indexOf('price-history-known') < names.indexOf('recheck'));
});
