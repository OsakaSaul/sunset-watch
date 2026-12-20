// scriptsold-runtime 0.1.0 for Node: everything in core.js, plus watchUndici (Node's diagnostics channel).
// https://scriptsold.com/runtime/  MIT licence. Zero dependencies.
import { createReporter, SIGNAL_HEADERS } from './core.js';

export * from './core.js';

/** Node only: every request made with undici, which is also what Node's own fetch uses. Returns an unsubscribe. */
export async function watchUndici(opts = {}) {
  const reporter = opts.reporter || createReporter(opts);
  const dc = await import('node:diagnostics_channel');
  const onHeaders = ({ request, response }) => {
    try {
      const h = {};
      const raw = response.headers || [];
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const k = String(raw[i]).toLowerCase();
        if (SIGNAL_HEADERS.includes(k)) h[k] = h[k] ? `${h[k]}, ${raw[i + 1]}` : String(raw[i + 1]);
      }
      reporter.note({ url: `${request.origin}${request.path}`, method: request.method, status: response.statusCode, headers: h });
    } catch { /* never breaks the app */ }
  };
  dc.subscribe('undici:request:headers', onHeaders);
  return Object.assign(() => dc.unsubscribe('undici:request:headers', onHeaders), { reporter });
}

/** Watches everything it can in this process: undici and Node's fetch through the diagnostics channel. */
export async function install(opts = {}) {
  return watchUndici(opts);
}
