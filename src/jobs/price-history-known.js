// Row 6569: the known-changes test of the price history (row 6259 part 2), run by the Worker instead of the PC.
// The PC run (scripts/price-history-run.mjs --only known) was stopped three times for low memory, and the web archive
// answers 429 to a burst (report 6616). Here ONE archive request is made a run, at most every EVERY_MINUTES; a 429 waits
// for its Retry-After, or 30, 60, 120, 240 minutes and then 6 hours, before the next request. Progress is the jobs row's
// state; the copies, every request and each result are rows in D1 (migration 0024), so a stopped run resumes where it was.
// Per change: the CDX list before, the CDX list after, then two copies each side: 6 requests, 60 for all ten.
// On when PRICE_HISTORY_KNOWN = "1". A new run: raise PRICE_HISTORY_KNOWN_RUN (the old rows stay, keyed by run).
// Read the results: SELECT * FROM price_known_results WHERE run = <run> ORDER BY case_i (or scripts/price-history-known-report.mjs).
import { KNOWN, backoffMinutes, cdxTimestamps, cdxUrl, copyUrl, knownResult, pickPair, retryAfterMs, tsIso } from '../lib/price-history-known.js';
import { gunzipText, gzipText, mainText, UA } from '../lib/vendor-pages.js';
import { normalise } from '../lib/vendor-archive.js';
import { priceHistory } from '../lib/price-history.js';
import { nowIso, plusMinutes, plusMs } from '../lib/time.js';

export const EVERY_MINUTES = 10;
const MAX_HTML = 600 * 1024;
const MAX_TRIES = 3;   // a request that fails (not 429) this often is given up: a CDX list as empty, a copy as unreadable
const on = (env) => String(env.PRICE_HISTORY_KNOWN || '0') === '1';
const runOf = (env) => Math.max(1, Number(env.PRICE_HISTORY_KNOWN_RUN || 1) || 1);
const fresh = (run) => ({ run, i: 0, step: 'before', queue: [], tries: 0, backoff_n: 0, next_at: null, done_at: null });

const textOf = (html) => { const t = normalise(mainText(html).text); return t.length >= 200 ? t : null; };

async function archiveGet(ctx, url) {
  try {
    const res = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/json' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    const retry = res.headers.get('retry-after');
    if (res.status !== 200) { res.body?.cancel?.().catch?.(() => {}); return { status: res.status, retry }; }
    return { status: 200, text: (await res.text()).slice(0, MAX_HTML) };
  } catch { return { status: 0 }; }
}

async function logRequest(ctx, s, kind, side, url, r, waitS) {
  await ctx.db.prepare('INSERT INTO price_known_requests (run, case_i, kind, side, url, status, wait_s, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(s.run, s.i, kind, side, url, r.status, waitS, nowIso(ctx)).run();
}

// The readings of one change, in time order, and its result row.
async function finishCase(ctx, s) {
  const k = KNOWN[s.i];
  const rows = (await ctx.db.prepare('SELECT side, ts, status, text_gz FROM price_known_copies WHERE run = ? AND case_i = ? ORDER BY ts').bind(s.run, s.i).all()).results;
  const readings = [];
  for (const [n, r] of rows.entries()) readings.push({ id: n + 1, read_at: tsIso(r.ts), url: k.url, text: r.text_gz ? await gunzipText(r.text_gz) : null });
  const h = priceHistory(readings);
  const types = h.changes.map((c) => c.type);
  const result = knownResult(k, readings.filter((r) => r.text).length, types);
  const detail = { copies: rows.map((r) => ({ side: r.side, ts: r.ts, status: r.status, readable: Boolean(r.text_gz) })), notes: s.notes || [],
    changes: h.changes.map((c) => ({ type: c.type, text: c.text, before: c.before.date, after: c.after.date })), review: h.review.map((c) => ({ type: c.type, text: c.text, reason: c.reason })), pending: h.pending.map((c) => c.text) };
  await ctx.db.prepare('INSERT INTO price_known_results (run, case_i, name, result, types_json, detail_json, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(run, case_i) DO UPDATE SET result = excluded.result, types_json = excluded.types_json, detail_json = excluded.detail_json, at = excluded.at')
    .bind(s.run, s.i, k.name, result, JSON.stringify(types), JSON.stringify(detail), nowIso(ctx)).run();
  return result;
}

// One step: at most one archive request. -> the new state and what happened
export async function knownStep(ctx, s) {
  if (s.i >= KNOWN.length) return { state: s.done_at ? s : { ...s, done_at: nowIso(ctx) }, done: true };
  const k = KNOWN[s.i];
  if (s.step === 'copies' && !s.queue.length) {
    const result = await finishCase(ctx, s);
    return { state: { ...s, i: s.i + 1, step: 'before', notes: [], tries: 0 }, finished: k.name, result };
  }
  const isList = s.step === 'before' || s.step === 'after';
  const side = isList ? s.step : s.queue[0].side;
  const url = isList ? cdxUrl(k.url, ...k[s.step]) : copyUrl(k.url, s.queue[0].ts);
  const r = await archiveGet(ctx, url);
  if (r.status === 429) {
    const n = (s.backoff_n || 0) + 1;
    const waitMs = Math.max(retryAfterMs(r.retry, ctx.now()) ?? 0, backoffMinutes(n) * 60000);
    await logRequest(ctx, s, isList ? 'cdx' : 'copy', side, url, r, Math.round(waitMs / 1000));
    return { state: { ...s, backoff_n: n, next_at: plusMs(ctx, waitMs) }, limited: true };
  }
  await logRequest(ctx, s, isList ? 'cdx' : 'copy', side, url, r, null);
  const next = { ...s, backoff_n: 0, next_at: null };
  if (r.status !== 200 && (s.tries || 0) + 1 < MAX_TRIES) return { state: { ...next, tries: (s.tries || 0) + 1 }, retry: r.status };
  next.tries = 0;
  if (isList) {
    const pair = r.status === 200 ? pickPair(cdxTimestamps(r.text)) : null;
    if (!pair) next.notes = [...(s.notes || []), `${side}: ${r.status === 200 ? 'fewer than 2 archived copies in the window' : `list not read (${r.status})`}`];
    next.queue = [...s.queue, ...(pair || []).map((ts) => ({ side, ts }))];
    next.step = s.step === 'before' ? 'after' : 'copies';
    return { state: next, listed: side, copies: pair ? 2 : 0 };
  }
  const text = r.status === 200 ? textOf(r.text) : null;
  await ctx.db.prepare('INSERT INTO price_known_copies (run, case_i, side, ts, status, chars, text_gz, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(run, case_i, side, ts) DO NOTHING')
    .bind(s.run, s.i, side, s.queue[0].ts, r.status, text ? text.length : null, text ? await gzipText(text) : null, nowIso(ctx)).run();
  next.queue = s.queue.slice(1);
  return { state: next, copy: s.queue[0].ts, readable: Boolean(text) };
}

export const priceHistoryKnownJob = {
  name: 'price-history-known',
  schedule(ctx) { return plusMinutes(ctx, EVERY_MINUTES); },
  async due(ctx, row) {
    if (!on(ctx.env) || !row.next_due_at || row.next_due_at > nowIso(ctx)) return false;
    const s = JSON.parse(row.state_json || '{}');
    if (s.run === runOf(ctx.env) && s.done_at) return false;
    return !s.next_at || s.next_at <= nowIso(ctx);
  },
  async run(ctx, row) {
    const saved = JSON.parse(row.state_json || '{}');
    if (!on(ctx.env)) return { state: saved, off: true };
    const s = saved.run === runOf(ctx.env) ? { ...fresh(runOf(ctx.env)), ...saved } : fresh(runOf(ctx.env));
    return knownStep(ctx, s);
  },
};
