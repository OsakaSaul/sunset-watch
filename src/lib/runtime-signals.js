// Row 6010: Scriptsold Runtime Watch, the server half. Turns what a watcher or a log hookup reports into signal rows.
// Only these fields are ever read from a report, whatever else it holds: host, path, method, status, at, n and the
// headers named in SIGNAL_HEADERS. Everything else is dropped before anything is stored.
//
// Signals, each from a published rule:
//   sunset       the Sunset response header, RFC 8594 (an HTTP date)
//   deprecation  the Deprecation response header, RFC 9745 ("@" + Unix seconds; older drafts sent a date or "true")
//   link         a Link header with rel="sunset" (RFC 8594) or rel="deprecation" (RFC 9745): the vendor's notice page
//   gone         HTTP 410 Gone (RFC 9110 15.5.11)
//   warning      a Warning header with code 299 that names a deprecation (Kubernetes API server, KEP-1693)
//   vendor       X-Shopify-API-Deprecated-Reason (Shopify API versioning docs)
export const SIGNAL_HEADERS = ['sunset', 'deprecation', 'link', 'warning', 'x-shopify-api-deprecated-reason'];
export const KINDS = ['sunset', 'deprecation', 'link', 'gone', 'warning', 'vendor'];
export const MAX_ENTRIES = 50;
export const MAX_DETAIL = 300;
export const LOG_PREFIX = 'scriptsold-runtime ';

const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)+$/;
const METHOD_RE = /^[A-Z]{3,7}$/;

const clip = (s, n = MAX_DETAIL) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

/** One path segment that looks like an id, a number, a hash, an e-mail or a token becomes ":id". */
function templateSegment(seg) {
  let s;
  try { s = decodeURIComponent(seg); } catch { s = seg; }
  if (!s) return s;
  if (/^\d+$/.test(s)) return ':id';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return ':id';
  if (/^[0-9a-f]{12,}$/i.test(s)) return ':id';
  if (s.includes('@')) return ':id';
  if (s.length >= 16 && /\d/.test(s) && /^[A-Za-z0-9_.~=+-]+$/.test(s)) return ':id';
  if (s.length > 64) return ':id';
  return seg.slice(0, 64);
}

/** "/v1/users/12345/orders?x=1" -> "/v1/users/:id/orders". No query string or fragment ever survives. */
export function templatePath(path) {
  const p = String(path || '/').split(/[?#]/)[0];
  const segs = p.split('/').slice(0, 12).map((x, i) => (i === 0 ? x : templateSegment(x)));
  const out = segs.join('/') || '/';
  return (out.startsWith('/') ? out : `/${out}`).slice(0, 200);
}

export function cleanHost(h) {
  const host = String(h || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return HOST_RE.test(host) ? host : null;
}

const isoDay = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : null);

/** Sunset: an HTTP date. -> YYYY-MM-DD or null. */
export const sunsetDate = (v) => isoDay(Date.parse(String(v || '')));

/** Deprecation: RFC 9745 "@1688169599"; older drafts: an HTTP date, or "true" (no date). */
export function deprecationDate(v) {
  const s = String(v || '').trim();
  const m = /^@(-?\d{1,12})$/.exec(s);
  if (m) return isoDay(Number(m[1]) * 1000);
  if (/^true$/i.test(s)) return null;
  return isoDay(Date.parse(s));
}

/** Link header -> the targets with rel sunset or deprecation: [{ rel, url }]. */
export function linkRels(v) {
  const out = [];
  for (const part of String(v || '').split(/,(?=\s*<)/)) {
    const m = /^\s*<([^>]{1,500})>\s*;(.*)$/.exec(part);
    if (!m) continue;
    const rel = /\brel\s*=\s*"?([^";]+)"?/i.exec(m[2]);
    if (!rel) continue;
    for (const r of rel[1].toLowerCase().split(/\s+/)) if (r === 'sunset' || r === 'deprecation') out.push({ rel: r, url: m[1] });
  }
  return out;
}

/** A header map (any case, string or array values) -> only the signal headers, lower case. */
export function pickHeaders(h) {
  const out = {};
  if (!h || typeof h !== 'object') return out;
  const entries = typeof h.entries === 'function' && !Array.isArray(h) ? [...h.entries()] : Object.entries(h);
  for (const [k, v] of entries) {
    const key = String(k).toLowerCase();
    if (!SIGNAL_HEADERS.includes(key)) continue;
    out[key] = clip(Array.isArray(v) ? v.join(', ') : v, 1000);
  }
  return out;
}

/** One report entry -> zero or more signals { host, path, method, status, kind, detail, date, n }. */
export function signalsOf(entry) {
  if (!entry || typeof entry !== 'object') return [];
  let host = entry.host;
  let path = entry.path;
  if (!host && typeof entry.url === 'string') {
    try { const u = new URL(entry.url); host = u.hostname; path = u.pathname; } catch { return []; }
  }
  host = cleanHost(host);
  if (!host) return [];
  const base = {
    host,
    path: templatePath(path),
    method: METHOD_RE.test(String(entry.method || '').toUpperCase()) ? String(entry.method).toUpperCase() : '',
    status: Number.isInteger(Number(entry.status)) && Number(entry.status) >= 100 && Number(entry.status) < 600 ? Number(entry.status) : null,
    n: Math.max(1, Math.min(1e6, Math.floor(Number(entry.n) || 1))),
  };
  const h = pickHeaders(entry.headers);
  const out = [];
  if (h.sunset) out.push({ ...base, kind: 'sunset', detail: clip(`Sunset: ${h.sunset}`), date: sunsetDate(h.sunset) });
  if (h.deprecation) out.push({ ...base, kind: 'deprecation', detail: clip(`Deprecation: ${h.deprecation}`), date: deprecationDate(h.deprecation) });
  const rels = linkRels(h.link);
  if (rels.length) out.push({ ...base, kind: 'link', detail: clip(rels.map((r) => `${r.rel}: ${r.url}`).join(' ')), date: null });
  if (base.status === 410) out.push({ ...base, kind: 'gone', detail: '410 Gone', date: null });
  if (h.warning && /(^|,)\s*299\b/.test(h.warning) && /deprecat|removed|no longer served|unavailable in/i.test(h.warning)) out.push({ ...base, kind: 'warning', detail: clip(`Warning: ${h.warning}`), date: null });
  if (h['x-shopify-api-deprecated-reason']) out.push({ ...base, kind: 'vendor', detail: clip(`X-Shopify-API-Deprecated-Reason: ${h['x-shopify-api-deprecated-reason']}`), date: null });
  return out;
}

/** A whole report body { signals: [...] } (or an array) -> signals, at most MAX_ENTRIES entries read. */
export function signalsOfReport(body) {
  const list = Array.isArray(body) ? body : Array.isArray(body?.signals) ? body.signals : [];
  return list.slice(0, MAX_ENTRIES).flatMap(signalsOf);
}

/** Lines a watcher printed in log mode ("scriptsold-runtime {json}") anywhere in a text. */
export function entriesFromText(text) {
  const out = [];
  const s = String(text || '');
  let i = s.indexOf(LOG_PREFIX);
  while (i !== -1 && out.length < MAX_ENTRIES) {
    const start = s.indexOf('{', i);
    if (start === -1) break;
    let depth = 0;
    let end = -1;
    let inStr = false;
    for (let j = start; j < s.length && j < start + 4000; j++) {
      const c = s[j];
      if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { end = j; break; } }
    }
    if (end === -1) break;
    try { out.push(JSON.parse(s.slice(start, end + 1))); } catch { /* not ours */ }
    i = s.indexOf(LOG_PREFIX, end);
  }
  return out;
}

/**
 * Any JSON a log or error service posts (a Vercel log drain batch, a Sentry or Datadog style webhook) -> report entries.
 * Reads watcher log lines in any string, and objects that carry a url (or host and path) next to a headers object.
 * Walks at most 2,000 nodes, 8 deep.
 */
export function entriesFromAnyJson(value) {
  const out = [];
  let seen = 0;
  const walk = (v, depth) => {
    if (out.length >= MAX_ENTRIES || seen++ > 2000 || depth > 8) return;
    if (typeof v === 'string') { if (v.includes(LOG_PREFIX)) out.push(...entriesFromText(v)); return; }
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const headers = v.headers || v.response_headers || v.responseHeaders || v.response?.headers;
    const url = v.url || v.http_url || v.request?.url;
    const status = v.status ?? v.status_code ?? v.statusCode ?? v.response?.status;
    if (headers && typeof headers === 'object' && (url || (v.host && v.path))) {
      out.push({ url: typeof url === 'string' ? url : undefined, host: v.host, path: v.path, method: v.method || v.request?.method, status, headers });
    } else if (Number(status) === 410 && typeof url === 'string') {
      out.push({ url, method: v.method, status: 410, headers: {} });
    }
    for (const [k, x] of Object.entries(v)) if (k !== 'headers') walk(x, depth + 1);
  };
  walk(value, 0);
  return out.slice(0, MAX_ENTRIES);
}

/** The registry API whose hosts include this host (exact or a sub-domain of it), or null. */
export function apiForHost(registry, host) {
  for (const a of registry?.apis || []) {
    for (const h of a.hosts || []) {
      const hh = String(h).toLowerCase();
      if (host === hh || host.endsWith(`.${hh}`)) return a.id;
    }
  }
  return null;
}
