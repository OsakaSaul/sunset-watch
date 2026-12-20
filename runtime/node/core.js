// scriptsold-runtime 0.1.0, core (no Node built-ins: also for edge runtimes): tell Scriptsold when an API you call answers that it is going away.
// https://scriptsold.com/runtime/  MIT licence. Zero dependencies. Node 18 or later, Bun, Deno.
//
// What it reads from each API response, and nothing else: the host, the path (ids, numbers and tokens replaced by :id,
// query string dropped), the method, the status, and these response headers when present: Sunset (RFC 8594),
// Deprecation (RFC 9745), Link (only to find rel="sunset" / rel="deprecation"), Warning, X-Shopify-API-Deprecated-Reason.
// It reports only responses that carry one of those headers or answer 410 Gone. It never reads or sends a request or
// response body, a request header, a query string, a cookie or a key. Reports go at most once a minute, and the same
// host + path at most once an hour (the count in between is added up).

export const VERSION = '0.1.0';
export const DEFAULT_ENDPOINT = 'https://scriptsold.com/runtime/api/v1/signals';
export const SIGNAL_HEADERS = ['sunset', 'deprecation', 'link', 'warning', 'x-shopify-api-deprecated-reason'];
export const LOG_PREFIX = 'scriptsold-runtime ';
const HOUR = 3600 * 1000;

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

/** "/v1/users/12345/orders?x=1" -> "/v1/users/:id/orders". */
export function templatePath(path) {
  const p = String(path || '/').split(/[?#]/)[0];
  const out = p.split('/').slice(0, 12).map((x, i) => (i === 0 ? x : templateSegment(x))).join('/') || '/';
  return (out.startsWith('/') ? out : `/${out}`).slice(0, 200);
}

function headerValue(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return Array.isArray(v) ? v.join(', ') : v == null ? undefined : String(v);
  return undefined;
}

const hasSignalRel = (link) => /rel\s*=\s*"?[^";]*\b(sunset|deprecation)\b/i.test(String(link || ''));

/**
 * One response -> the report entry, or null when it carries no deprecation signal.
 * { host, path, method, status, headers: { only the signal headers }, at }
 */
export function signalOf({ url, method = 'GET', status, headers }) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  const picked = {};
  for (const name of SIGNAL_HEADERS) {
    const v = headerValue(headers, name);
    if (v === undefined || v === '') continue;
    if (name === 'link' && !hasSignalRel(v)) continue;
    if (name === 'warning' && !/(^|,)\s*299\b/.test(v)) continue;
    picked[name] = String(v).slice(0, 1000);
  }
  if (!Object.keys(picked).length && Number(status) !== 410) return null;
  return { host: u.hostname.toLowerCase(), path: templatePath(u.pathname), method: String(method || 'GET').toUpperCase(), status: Number(status) || null, headers: picked, at: new Date().toISOString() };
}

/**
 * The part that remembers and sends. Options:
 *   key        the project's runtime key (scriptsold.com/projects/, Runtime key); or env SCRIPTSOLD_RUNTIME_KEY
 *   mode       'post' (default) sends to Scriptsold; 'log' prints one line per signal for a log drain instead
 *   endpoint   where to send (default DEFAULT_ENDPOINT)
 *   flushMs    how often to send (default 60000)
 *   fetch      the fetch to send with (default: the one there was before any watcher wrapped it)
 *   log        a function for log mode (default console.log)
 */
export function createReporter(opts = {}) {
  const env = typeof process !== 'undefined' && process.env ? process.env : {};
  const key = opts.key || env.SCRIPTSOLD_RUNTIME_KEY || '';
  const mode = opts.mode || env.SCRIPTSOLD_RUNTIME_MODE || 'post';
  const endpoint = opts.endpoint || DEFAULT_ENDPOINT;
  const ownHost = (() => { try { return new URL(endpoint).hostname; } catch { return ''; } })();
  const send = opts.fetch || globalThis.__scriptsoldOriginalFetch || globalThis.fetch;
  const log = opts.log || ((line) => console.log(line));
  const now = opts.now || (() => Date.now());
  const pending = new Map();   // id -> entry (with n)
  const lastSent = new Map();  // id -> ms
  let timer = null;

  const idOf = (e) => `${e.host} ${e.method} ${e.path} ${e.status} ${JSON.stringify(e.headers)}`;

  async function flush() {
    const t = now();
    const ready = [];
    for (const [id, e] of pending) {
      if (lastSent.has(id) && t - lastSent.get(id) < HOUR) continue;
      ready.push(e);
      pending.delete(id);
      lastSent.set(id, t);
      if (ready.length >= 50) break;
    }
    if (!ready.length) return { sent: 0 };
    if (mode === 'log') { for (const e of ready) log(LOG_PREFIX + JSON.stringify(e)); return { sent: ready.length }; }
    if (!key || !send) return { sent: 0 };
    try {
      await send(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': `scriptsold-runtime/${VERSION}` }, body: JSON.stringify({ v: 1, signals: ready }) });
    } catch { /* never breaks the app; the next report carries on */ }
    return { sent: ready.length };
  }

  function record(entry) {
    // Never reports Scriptsold's own report address (the report itself is not an API answer to watch).
    if (!entry || (entry.host === ownHost && entry.path.startsWith('/runtime/api/'))) return;
    const id = idOf(entry);
    const was = pending.get(id);
    if (was) { was.n += 1; was.at = entry.at; } else pending.set(id, { ...entry, n: 1 });
    if (pending.size > 500) pending.delete(pending.keys().next().value);
    if (!timer && opts.flushMs !== 0) {
      timer = setTimeout(() => { timer = null; flush(); }, opts.flushMs ?? 60000);
      if (typeof timer.unref === 'function') timer.unref();
    }
  }

  return { record, flush, note: (r) => record(signalOf(r)), pending: () => [...pending.values()] };
}

/** Wraps globalThis.fetch. Returns a function that puts the old fetch back. */
export function watchFetch(opts = {}) {
  const reporter = opts.reporter || createReporter(opts);
  const orig = globalThis.fetch;
  if (!globalThis.__scriptsoldOriginalFetch) globalThis.__scriptsoldOriginalFetch = orig;
  globalThis.fetch = async function scriptsoldWatchedFetch(input, init) {
    const res = await orig(input, init);
    try {
      const method = init?.method || (typeof input === 'object' && input?.method) || 'GET';
      reporter.note({ url: res.url || (typeof input === 'string' ? input : input?.url || String(input)), method, status: res.status, headers: res.headers });
    } catch { /* never breaks the app */ }
    return res;
  };
  return Object.assign(() => { globalThis.fetch = orig; }, { reporter });
}

/** axios: adds a response interceptor (errors with a response are read too). Returns the interceptor id. */
export function watchAxios(axios, opts = {}) {
  const reporter = opts.reporter || createReporter(opts);
  const note = (r) => {
    try {
      const c = r.config || {};
      const url = new URL(c.url || '', c.baseURL || undefined).toString();
      reporter.note({ url, method: c.method || 'get', status: r.status, headers: r.headers });
    } catch { /* never breaks the app */ }
  };
  const id = axios.interceptors.response.use((r) => { note(r); return r; }, (e) => { if (e && e.response) note(e.response); return Promise.reject(e); });
  return { id, reporter };
}
