// POST /scan/api/start (row 5929): counts a scan started on a Scriptsold page, by day and by the page's path, so the
// package pages pilot can be measured (scans started from /package/...). Only the count is kept: no address, no content.
// Same-origin only; at most 120 a network an hour per Worker instance.
import { apiError, readJson, sameOrigin } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';

// Row 6067: /prescience/ counts its starts too. Row 6103: so does /how-to-escape-a-dead-api/.
const SOURCE_RE = /^\/(?:scan\/|home\/|prescience\/|how-to-escape-a-dead-api\/|package\/(?:npm|pypi)\/(?:(?:@|%40)[a-z0-9._-]+\/)?[A-Za-z0-9._-]{1,120}\/)$/;
export const startLimiter = createLimiter({ max: 120, windowMs: 3600 * 1000 });

export function startSource(from) {
  const s = typeof from === 'string' ? from.trim() : '';
  return SOURCE_RE.test(s) ? s : null;
}

export async function scanStart(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.startLimiter || startLimiter).hit(ip, ctx.now())) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  const body = await readJson(request, 400);
  if (body.response) return body.response;
  const source = startSource(body.value?.from);
  if (!source) return apiError(400, 'Unknown page.');
  const day = new Date(ctx.now()).toISOString().slice(0, 10);
  await ctx.db.prepare('INSERT INTO scan_starts (day, source, n) VALUES (?, ?, 1) ON CONFLICT (day, source) DO UPDATE SET n = n + 1').bind(day, source).run();
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
