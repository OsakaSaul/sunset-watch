// Row 6225: two jobs for vendor notices.
// vendor-notices: publishes notices a person approved (scripts/notices.mjs approve <id> sets status 'approved'). Due only
//   while such a notice waits, so it costs one small query a tick otherwise.
// standards: once a week, reads what the standards say for the APIs we watch: the Sunset (RFC 8594) and Deprecation
//   (RFC 9745) headers on an unauthenticated call to each listed endpoint, and operations marked deprecated in a public
//   OpenAPI file at the usual addresses. robots.txt is obeyed. Findings go to standards_signals and into the maintainer's
//   daily list; nothing changes the registry or emails a watcher until a person checks the vendor's own notice.
import { publishNotice } from '../api/announce.js';
import { deprecationDate, linkRels, sunsetDate } from '../lib/runtime-signals.js';
import { fetchRobots, judge } from '../lib/robots.js';
import { nextDailyAt, nowIso } from '../lib/time.js';

export const PUBLISH_PER_RUN = 5;
export const STANDARDS_HOSTS_PER_TICK = 3;
export const OPENAPI_PATHS = ['/openapi.json', '/swagger.json'];
export const OPENAPI_MAX_BYTES = 2 * 1024 * 1024;
const UA = 'ScriptsoldBot/1.0 (+https://scriptsold.com/notices/format)';

// The next Sunday at "HH:MM" UTC strictly after nowMs.
export function nextSundayAt(nowMs, hhmm) {
  let t = Date.parse(nextDailyAt(nowMs, hhmm));
  while (new Date(t).getUTCDay() !== 0) t += 86400000;
  return new Date(t).toISOString();
}

export const vendorNoticesJob = {
  name: 'vendor_notices',
  async due(ctx) {
    try { return Boolean(await ctx.db.prepare("SELECT 1 FROM vendor_notices WHERE status = 'approved' LIMIT 1").first()); } catch { return false; }
  },
  async run(ctx) {
    const rows = (await ctx.db.prepare("SELECT id FROM vendor_notices WHERE status = 'approved' ORDER BY approved_at, id LIMIT ?").bind(PUBLISH_PER_RUN).all()).results;
    let published = 0;
    for (const r of rows) if ((await publishNotice(ctx, r.id)).ok) published += 1;
    return { published };
  },
};

/** The hosts and paths to read, one item per host: { host, paths: [...] }. Vendor-posted entries are left out (their
 *  vendor already told us). */
export function standardsTargets(registry) {
  const byHost = new Map();
  for (const a of registry.apis) {
    if (a.source && a.source.vendor_posted) continue;
    if (a.status === 'ended') continue;
    for (const h of a.hosts || []) {
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) continue;
      const t = byHost.get(h) || { host: h, paths: new Map() };
      for (const e of a.endpoints || []) if (e.oldPath && /^\/[\w./-]*$/.test(e.oldPath) && t.paths.size < 3) t.paths.set(e.oldPath, a.id);
      if (!t.ids) t.ids = new Set();
      t.ids.add(a.id);
      byHost.set(h, t);
    }
  }
  return [...byHost.values()].sort((x, y) => x.host.localeCompare(y.host)).map((t) => ({ host: t.host, ids: [...t.ids], paths: [...t.paths.entries()].map(([path, id]) => ({ path, id })) }));
}

/** Operations marked deprecated in an OpenAPI or Swagger document. -> ["GET /v1/x", ...] */
export function deprecatedOperations(doc) {
  const out = [];
  if (!doc || typeof doc !== 'object' || !doc.paths || typeof doc.paths !== 'object') return out;
  for (const [p, item] of Object.entries(doc.paths)) {
    if (!item || typeof item !== 'object') continue;
    for (const m of ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']) if (item[m] && item[m].deprecated === true) out.push(`${m.toUpperCase()} ${p}`);
  }
  return out.slice(0, 200);
}

async function readCapped(res, max) {
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return new TextDecoder('utf-8').decode(all);
}

/** Reads one host. -> [{ service_id, kind, detail, date, url }] */
export async function readHost(fetchImpl, target) {
  const origin = `https://${target.host}`;
  const robots = await fetchRobots(fetchImpl, origin, UA);
  const found = [];
  for (const { path, id } of target.paths) {
    const url = `${origin}${path}`;
    if (!judge(robots, url).allowed) continue;
    try {
      const r = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      await r.body?.cancel().catch(() => {});
      const sunset = r.headers.get('sunset');
      const dep = r.headers.get('deprecation');
      if (sunset) found.push({ service_id: id, kind: 'sunset', detail: `Sunset: ${sunset.slice(0, 120)} on ${path}`, date: sunsetDate(sunset), url });
      if (dep) found.push({ service_id: id, kind: 'deprecation', detail: `Deprecation: ${dep.slice(0, 120)} on ${path}`, date: deprecationDate(dep), url });
      for (const l of linkRels(r.headers.get('link'))) found.push({ service_id: id, kind: l.rel === 'sunset' ? 'sunset' : 'deprecation', detail: `Link rel=${l.rel}: ${String(l.url).slice(0, 200)}`, date: null, url });
    } catch { /* one endpoint not answering is no signal */ }
  }
  for (const p of OPENAPI_PATHS) {
    const url = `${origin}${p}`;
    if (!judge(robots, url).allowed) continue;
    try {
      const r = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok || !/json/i.test(r.headers.get('content-type') || '')) { await r.body?.cancel().catch(() => {}); continue; }
      const text = await readCapped(r, OPENAPI_MAX_BYTES);
      if (!text) continue;
      const ops = deprecatedOperations(JSON.parse(text));
      for (const op of ops) found.push({ service_id: target.ids[0], kind: 'openapi_deprecated', detail: `${op} (deprecated: true in ${p})`, date: null, url });
      break;
    } catch { /* not a readable OpenAPI file */ }
  }
  return found;
}

export const standardsJob = {
  name: 'standards',
  schedule: (ctx) => nextSundayAt(ctx.now(), '03:40'),
  async run(ctx, row) {
    if (ctx.env.STANDARDS === '0') return { state: { cursor: 0 }, skipped: 'off' };
    const state = JSON.parse(row.state_json || '{}');
    const cursor = state.cursor || 0;
    const targets = standardsTargets(ctx.baseRegistry || ctx.registry);
    const slice = targets.slice(cursor, cursor + STANDARDS_HOSTS_PER_TICK);
    const iso = nowIso(ctx);
    const found = [];
    for (const t of slice) found.push(...await readHost(ctx.fetch, t));
    if (found.length) {
      await ctx.db.batch(found.map((f) => ctx.db.prepare('INSERT INTO standards_signals (service_id, kind, detail, date, url, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (service_id, kind, detail) DO UPDATE SET last_seen = excluded.last_seen, date = excluded.date')
        .bind(f.service_id, f.kind, f.detail, f.date, f.url, iso, iso)));
    }
    const next = cursor + STANDARDS_HOSTS_PER_TICK;
    if (next >= targets.length) return { state: { cursor: 0, last_done: iso }, done: true, found: found.length };
    return { state: { cursor: next }, more: true, found: found.length };
  },
};
