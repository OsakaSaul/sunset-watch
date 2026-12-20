// Row 6010: Scriptsold Runtime Watch. Deprecations seen in what APIs actually answer in production, before any shutdown
// notice is on record. Served on scriptsold.com/runtime/api/* (and watch.scriptsold.com/runtime/api/*).
//   POST /runtime/api/v1/signals   a watcher's report { signals: [{ host, path, method, status, headers, at, n }] }
//   POST /runtime/api/v1/vercel    a Vercel log drain (JSON array or NDJSON); reads the watchers' log lines
//   POST /runtime/api/v1/webhook   any JSON from a log or error service (Sentry or Datadog style)
//   GET  /runtime/api/v1/vercel    Vercel's drain check: echoes ?verify=<value> as x-vercel-verify
// Every one needs the project's runtime key: "Authorization: Bearer ssrk_...", "x-scriptsold-key", or ?key= for services
// that cannot set a header. These are called by servers, not by this site's pages, so the Origin check of /api does not
// apply; the key is the authorization, and it can only add signal rows to the one project it belongs to.
// Owner side, signed in (called from src/api/projects.js):
//   POST /projects/api/projects/<id>/runtime-key   { on } create or replace the key (shown once), or remove it
import { apiError, json } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { apiForHost, entriesFromAnyJson, entriesFromText, signalsOfReport } from '../lib/runtime-signals.js';
import { fixitConfigured } from '../lib/fixit-github.js';
import { runtimeFixit } from './fixit.js';

export const KEY_RE = /^ssrk_[A-Za-z0-9_-]{43}$/;
export const MAX_BODY = 64 * 1024;
export const MAX_DRAIN_BODY = 1024 * 1024;
// Reports per key per hour, per Worker instance. The watchers send at most one report a minute.
export const reportLimiter = createLimiter({ max: 240, windowMs: 3600 * 1000 });

const noStore = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };

export function keyFrom(request) {
  const auth = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  const k = m ? m[1] : request.headers.get('x-scriptsold-key') || new URL(request.url).searchParams.get('key') || '';
  return KEY_RE.test(k) ? k : null;
}

async function projectForKey(ctx, request) {
  const key = keyFrom(request);
  if (!key) return { response: apiError(401, 'Send the project runtime key (scriptsold.com/projects/, Runtime key).', noStore) };
  const hash = await sha256Hex(key);
  if (!reportLimiter.hit(hash, ctx.now())) return { response: apiError(429, 'Too many reports this hour for this key.', { ...noStore, 'retry-after': '3600' }) };
  const p = await ctx.db.prepare('SELECT * FROM projects WHERE runtime_key_hash = ?').bind(hash).first();
  return p ? { p } : { response: apiError(401, 'That runtime key is not one of a project.', noStore) };
}

// Same host + path + kind in one report counts once, with the counts added.
function merge(signals) {
  const m = new Map();
  for (const s of signals) {
    const k = `${s.host} ${s.path} ${s.kind}`;
    const was = m.get(k);
    if (was) was.n += s.n; else m.set(k, { ...s });
  }
  return [...m.values()];
}

/**
 * Stores signals for a project. A signal seen for the first time in this project: (1) is added to the graveyard candidate
 * queue (held), (2) becomes a change for the weekly watch email when the project is watched, (3) is handed to Fix-it when
 * its host is a listed API, the project is a repository with Fix-it on, and Fix-it is turned on for the site.
 * -> { stored, new: [signal] }
 */
export async function recordSignals(ctx, project, signals) {
  const list = merge(signals).slice(0, 60);
  if (!list.length) return { stored: 0, new: [] };
  const iso = nowIso(ctx);
  for (const s of list) s.api_id = apiForHost(ctx.registry, s.host);
  const res = await ctx.db.batch(list.map((s) => ctx.db.prepare(
    `INSERT INTO runtime_signals (project_id, subscriber_id, host, path, kind, method, status, detail, date, api_id, first_seen, last_seen, count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (project_id, host, path, kind) DO UPDATE SET last_seen = excluded.last_seen, count = count + excluded.count,
       detail = excluded.detail, date = coalesce(excluded.date, date), status = coalesce(excluded.status, status), method = excluded.method
     RETURNING first_seen, count`,
  ).bind(project.id, project.subscriber_id, s.host, s.path, s.kind, s.method, s.status, s.detail, s.date, s.api_id, iso, iso, s.n)));
  const fresh = list.filter((s, i) => { const r = res[i]?.results?.[0]; return r && r.first_seen === iso && Number(r.count) === s.n; });
  if (fresh.length) {
    const stmts = fresh.map((s) => ctx.db.prepare(
      `INSERT INTO runtime_candidates (host, path, kind, detail, date, api_id, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (host, path, kind) DO UPDATE SET projects = projects + 1, last_seen = excluded.last_seen, detail = excluded.detail, date = coalesce(excluded.date, date)`,
    ).bind(s.host, s.path, s.kind, s.detail, s.date, s.api_id, iso, iso));
    if (project.watched) {
      const changes = fresh.map((s) => ({ type: 'runtime', key: `runtime:${s.host}${s.path}:${s.kind}`, what: `${s.host}${s.path}`, kind: s.kind, detail: s.detail, date: s.date || '' }));
      stmts.push(ctx.db.prepare('INSERT INTO project_changes (project_id, subscriber_id, change_json, created_at) VALUES (?, ?, ?, ?)').bind(project.id, project.subscriber_id, JSON.stringify({ project: project.name, kind: project.kind, changes }), iso));
    }
    await ctx.db.batch(stmts);
    const apis = [...new Set(fresh.map((s) => s.api_id).filter(Boolean))];
    if (apis.length && project.kind === 'repo' && project.fixit_enabled && fixitConfigured(ctx.env)) {
      for (const apiId of apis.slice(0, 1)) {
        const hosts = [...new Set(fresh.filter((s) => s.api_id === apiId).map((s) => s.host))];
        ctx.waitUntil(runtimeFixit(ctx, project, apiId, hosts).catch(() => {}));
      }
    }
  }
  return { stored: list.length, new: fresh };
}

const answer = (r) => json({ ok: true, stored: r.stored, new: r.new.length }, 202, noStore);

export async function ingestSignals(ctx, request) {
  const o = await projectForKey(ctx, request);
  if (o.response) return o.response;
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return apiError(415, 'Send the report as JSON.', noStore);
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return apiError(413, 'That report is too large.', noStore);
  const text = await request.text();
  if (text.length > MAX_BODY) return apiError(413, 'That report is too large.', noStore);
  let body;
  try { body = JSON.parse(text); } catch { return apiError(400, 'The report is not valid JSON.', noStore); }
  return answer(await recordSignals(ctx, o.p, signalsOfReport(body)));
}

async function readDrainBody(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_DRAIN_BODY) return { response: apiError(413, 'Too large.', noStore) };
  const text = await request.text();
  if (text.length > MAX_DRAIN_BODY) return { response: apiError(413, 'Too large.', noStore) };
  return { text };
}

// A Vercel log drain: a JSON array of log objects, or one JSON object per line (NDJSON). Only the watchers' own log lines
// ("scriptsold-runtime {...}", printed by a watcher in log mode) are read; every other line is ignored and not stored.
export async function vercelDrain(ctx, request) {
  const url = new URL(request.url);
  if (request.method === 'GET' || request.method === 'HEAD') {
    const v = (url.searchParams.get('verify') || '').slice(0, 200);
    return new Response(null, { status: 200, headers: { ...noStore, ...(/^[A-Za-z0-9_-]{1,200}$/.test(v) ? { 'x-vercel-verify': v } : {}) } });
  }
  const o = await projectForKey(ctx, request);
  if (o.response) return o.response;
  const b = await readDrainBody(request);
  if (b.response) return b.response;
  let entries = [];
  let items;
  try { items = JSON.parse(b.text); } catch { items = b.text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
  for (const it of Array.isArray(items) ? items : [items]) {
    if (entries.length >= 50) break;
    if (it && typeof it.message === 'string') entries.push(...entriesFromText(it.message));
  }
  const r = await recordSignals(ctx, o.p, signalsOfReport(entries.slice(0, 50)));
  const headers = { ...noStore };
  const v = url.searchParams.get('verify') || '';
  if (/^[A-Za-z0-9_-]{1,200}$/.test(v)) headers['x-vercel-verify'] = v;
  return json({ ok: true, stored: r.stored, new: r.new.length }, 200, headers);
}

// Any JSON a log or error service posts. Reads watcher log lines and objects with a url (or host and path) and headers.
export async function genericWebhook(ctx, request) {
  const o = await projectForKey(ctx, request);
  if (o.response) return o.response;
  const b = await readDrainBody(request);
  if (b.response) return b.response;
  let value;
  try { value = JSON.parse(b.text); } catch { value = b.text; }
  return answer(await recordSignals(ctx, o.p, signalsOfReport(entriesFromAnyJson(value))));
}

/** POST /projects/api/projects/<id>/runtime-key { on }: a new key (replacing any old one), shown once; or none. */
export async function setRuntimeKey(ctx, p, on) {
  if (!on) {
    await ctx.db.prepare('UPDATE projects SET runtime_key_hash = NULL, updated_at = ? WHERE id = ?').bind(nowIso(ctx), p.id).run();
    return { key: null };
  }
  const key = `ssrk_${randomToken()}`;
  await ctx.db.prepare('UPDATE projects SET runtime_key_hash = ?, updated_at = ? WHERE id = ?').bind(await sha256Hex(key), nowIso(ctx), p.id).run();
  return { key };
}

/** The signals of every project of a person: { [projectId]: [signal] }, newest first, at most 50 a project. */
export async function signalsByProject(ctx, subscriberId) {
  const rows = (await ctx.db.prepare('SELECT project_id, host, path, kind, method, status, detail, date, api_id, first_seen, last_seen, count FROM runtime_signals WHERE subscriber_id = ? ORDER BY last_seen DESC LIMIT 500').bind(subscriberId).all()).results;
  const out = {};
  for (const r of rows) {
    const l = (out[r.project_id] ||= []);
    if (l.length < 50) l.push({ host: r.host, path: r.path, kind: r.kind, method: r.method, status: r.status, detail: r.detail, date: r.date, api_id: r.api_id, first_seen: r.first_seen, last_seen: r.last_seen, count: r.count });
  }
  return out;
}

export async function routeRuntime(ctx, request, path) {
  const m = request.method;
  if (path === '/runtime/api/v1/signals') return m === 'POST' ? ingestSignals(ctx, request) : apiError(405, 'Use POST.', noStore);
  if (path === '/runtime/api/v1/vercel') return ['GET', 'HEAD', 'POST'].includes(m) ? vercelDrain(ctx, request) : apiError(405, 'Use POST.', noStore);
  if (path === '/runtime/api/v1/webhook') return m === 'POST' ? genericWebhook(ctx, request) : apiError(405, 'Use POST.', noStore);
  return apiError(404, 'There is no such address.', noStore);
}
