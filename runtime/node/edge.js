// scriptsold-runtime 0.1.0 for edge runtimes (Cloudflare Workers, Vercel Edge Functions and Middleware, Deno Deploy).
// https://scriptsold.com/runtime/  MIT licence. Zero dependencies. No Node built-ins.
// An edge isolate has no long-lived timer, so a signal is sent as soon as it is first seen, in the background with
// waitUntil, and the same host + path at most once an hour per isolate. Same fields as the Node watcher, nothing else.
import { createReporter, signalOf } from './core.js';

export * from './core.js';

/**
 * Returns a fetch that behaves exactly like the one given and reports deprecation signals.
 *   const fetch = watchedFetch(globalThis.fetch, { key: env.SCRIPTSOLD_RUNTIME_KEY, waitUntil: (p) => ctx.waitUntil(p) });
 */
export function watchedFetch(fetchImpl, opts = {}) {
  const reporter = opts.reporter || createReporter({ ...opts, fetch: opts.sendFetch || fetchImpl, flushMs: 0 });
  return async function scriptsoldEdgeFetch(input, init) {
    const res = await fetchImpl(input, init);
    try {
      const method = init?.method || (typeof input === 'object' && input?.method) || 'GET';
      const entry = signalOf({ url: res.url || (typeof input === 'string' ? input : input?.url || String(input)), method, status: res.status, headers: res.headers });
      if (entry) {
        reporter.record(entry);
        const p = reporter.flush();
        if (typeof opts.waitUntil === 'function') opts.waitUntil(p); else await p;
      }
    } catch { /* never breaks the app */ }
    return res;
  };
}
