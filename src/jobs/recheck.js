// The monthly source re-check (day 1, 03:00 UTC), one source per tick, and the digest mail when a run is done.
// It reads each notice page once, records what came back in source_checks and never changes a status, a date or an
// alert (requirement 9.3). A person reads the digest and decides. Sources are the registry's own https addresses; a
// redirect is followed by hand, at most 3 hops, and only to https.
import { queueEmail } from '../lib/outbox.js';
import { classifyCheck } from '../lib/classify.js';
import { containsQuote, looksLikeChallenge, readableText, textHash } from '../lib/text.js';
import { isoDate, nextMonthlyAt, nowIso } from '../lib/time.js';
import { fetchRobots, judge } from '../lib/robots.js';
// Row 5970: renamed from SunsetWatch/1.0. What it reads, how often and how to opt out: https://scriptsold.com/bot
export const USER_AGENT = 'ScriptsoldBot/1.0 (+https://scriptsold.com/bot)';
export const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 200 * 1024;
export const TIMEOUT_MS = 10000;
// Reads at most MAX_BODY_BYTES and cancels the rest.
async function readCapped(res) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size >= MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const all = new Uint8Array(Math.min(size, MAX_BODY_BYTES));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, all.length - at);
    all.set(part, at);
    at += part.length;
    if (at >= all.length) break;
  }
  return new TextDecoder('utf-8').decode(all);
}
// One request per source; redirects are extra hops. Returns what happened, never throws.
// opts.robots (the monthly re-check): each site's robots.txt is read first and obeyed, on every hop.
export async function fetchSource(ctx, url, opts = {}) {
  let current = url;
  const robotsSeen = new Map();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (opts.robots) {
      let origin = '';
      try { origin = new URL(current).origin; } catch { return { error: 'bad address' }; }
      if (!robotsSeen.has(origin)) robotsSeen.set(origin, await fetchRobots(ctx.fetch, origin, USER_AGENT));
      const verdict = judge(robotsSeen.get(origin), current);
      if (!verdict.allowed) return { skipped: true, robots: true, why: verdict.why, finalUrl: current };
    }
    let res;
    try {
      res = await ctx.fetch(current, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,text/plain,*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      return { error: e && e.name === 'TimeoutError' ? 'timeout' : 'no answer' };
    }
    if (res.status === 429 || res.headers.get('retry-after')) {
      await res.body?.cancel().catch(() => {});
      return { status: res.status, skipped: true, finalUrl: current };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      let next;
      try { next = new URL(res.headers.get('location'), current); } catch { return { error: 'bad redirect' }; }
      if (next.protocol !== 'https:') return { error: 'redirect not https' };
      if (hop === MAX_REDIRECTS) return { error: 'too many redirects' };
      current = next.href;
      continue;
    }
    let body = '';
    try {
      body = res.status >= 200 && res.status < 300 ? await readCapped(res) : (await res.body?.cancel().catch(() => {}), '');
    } catch {
      return { error: 'read failed' };
    }
    return { status: res.status, finalUrl: current, body, headers: res.headers };
  }
  return { error: 'too many redirects' };
}
export async function checkOne(ctx, service, runId) {
  const iso = nowIso(ctx);
  const prior = (await ctx.db.prepare('SELECT result, text_hash FROM source_checks WHERE service_id = ? AND run_id != ? ORDER BY id DESC LIMIT 5').bind(service.id, runId).all()).results;
  const previousResult = prior.length ? prior[0].result : null;
  const previousHash = (prior.find((p) => p.text_hash) || {}).text_hash || null;
  // An entry added with a stored override (its page text is built by script, so the quote was read from a rendered copy)
  // is not judged by the scripted page: neither the quote nor a hash of the page shell is compared, because the shell
  // changes with every build of the vendor's site. The page going dead, moving, refusing or not answering is still reported.
  const entry = (ctx.registry && ctx.registry.apis || []).find((x) => x.id === service.id);
  const override = Boolean(entry && entry.source && entry.source.override_reason);
  const got = await fetchSource(ctx, service.source_url, { robots: true });
  let row = { http: null, finalUrl: null, hash: null, quoteFound: null, result: 'unreachable', note: '' };
  if (got.skipped) {
    row = { ...row, http: got.status ?? null, finalUrl: got.finalUrl, result: 'skipped', note: got.robots ? got.why : 'the site asked to slow down; left until the next run' };
  } else if (got.error) {
    row = { ...row, note: got.error };
  } else {
    const challenge = got.status >= 200 && got.status < 300 && looksLikeChallenge(got.body, got.headers);
    const ok = got.status >= 200 && got.status < 300 && !challenge;
    const text = ok ? readableText(got.body) : '';
    const hash = ok && !override ? await textHash(text) : null;
    const quoteFound = ok && !override && service.quote ? containsQuote(text, service.quote) : null;
    const result = challenge ? 'blocked' : classifyCheck({ status: got.status, requestedUrl: service.source_url, finalUrl: got.finalUrl, hash, previousHash, quoteFound });
    row = { http: got.status, finalUrl: got.finalUrl, hash, quoteFound, result, note: challenge ? 'the site showed a challenge page' : override && ok ? 'stored override: the page text is built by script, so its content was not compared' : '' };
  }
  const note = [row.note, previousResult ? `was: ${previousResult}` : ''].filter(Boolean).join('; ');
  await ctx.db.prepare('INSERT INTO source_checks (service_id, run_id, checked_at, http_status, final_url, text_hash, quote_found, result, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(service.id, runId, iso, row.http, row.finalUrl, row.hash, row.quoteFound === null ? null : row.quoteFound ? 1 : 0, row.result, note || null).run();
  return row.result;
}
const schedule = (ctx) => nextMonthlyAt(ctx.now(), 1, '03:00');
export const recheckJob = {
  name: 'recheck',
  schedule,
  async run(ctx, row) {
    const state = JSON.parse(row.state_json);
    if (state.status !== 'running') Object.assign(state, { status: 'running', run_id: `${isoDate(ctx)}-${ctx.now().toString(36)}`, started_at: nowIso(ctx), cursor: 0 });
    const service = await ctx.db.prepare('SELECT id, source_url, quote FROM services ORDER BY id LIMIT 1 OFFSET ?').bind(state.cursor).first();
    if (!service) {
      state.status = 'done';
      state.finished_at = nowIso(ctx);
      return { state, more: false };
    }
    await checkOne(ctx, service, state.run_id);
    state.cursor += 1;
    return { state, more: true };
  },
};
// Due when a run has finished and its digest has not been queued yet. Its own state remembers the last run mailed.
export const recheckDigestJob = {
  name: 'recheck_digest',
  async due(ctx) {
    const rows = (await ctx.db.prepare("SELECT name, state_json FROM jobs WHERE name IN ('recheck', 'recheck_digest')").all()).results;
    const rc = rows.find((x) => x.name === 'recheck');
    if (!rc) return false;
    const rs = JSON.parse(rc.state_json);
    const mine = JSON.parse((rows.find((x) => x.name === 'recheck_digest') || { state_json: '{}' }).state_json);
    return rs.status === 'done' && mine.run_id !== rs.run_id;
  },
  async run(ctx) {
    const rows = (await ctx.db.prepare("SELECT name, state_json FROM jobs WHERE name IN ('recheck', 'recheck_digest')").all()).results;
    const rc = JSON.parse(rows.find((x) => x.name === 'recheck').state_json);
    const mine = JSON.parse((rows.find((x) => x.name === 'recheck_digest') || { state_json: '{}' }).state_json);
    if (rc.status !== 'done' || mine.run_id === rc.run_id) return { state: mine, queued: 0 };
    const results = (await ctx.db.prepare("SELECT c.service_id, c.result, c.http_status, c.final_url, c.note, s.name, s.source_url FROM source_checks c JOIN services s ON s.id = c.service_id WHERE c.run_id = ? AND c.id IN (SELECT max(id) FROM source_checks WHERE run_id = ? GROUP BY service_id) ORDER BY c.service_id").bind(rc.run_id, rc.run_id).all()).results;
    const odd = results.filter((r) => r.result !== 'unchanged');
    if (odd.length) {
      const lines = odd.map((r) => [`${r.name} (${r.service_id}): ${r.result}${r.http_status ? `, HTTP ${r.http_status}` : ''}${r.note ? `, ${r.note}` : ''}${r.result === 'moved' && r.final_url ? `, now at ${r.final_url}` : ''}. `, { href: r.source_url, label: 'Source page' }]);
      await queueEmail(ctx, { to: ctx.env.MAINTAINER_EMAIL, kind: 'maintainer', payload: { subject: 'Source re-check results', intro: `${odd.length} of ${results.length} sources need a look after the re-check that started ${rc.started_at}. Nothing was changed: no status, no date, no alert.`, lines } });
    }
    return { state: { run_id: rc.run_id }, queued: odd.length ? 1 : 0, checked: results.length };
  },
  schedule: () => null,
};
