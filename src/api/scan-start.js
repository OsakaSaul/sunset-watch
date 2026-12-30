// POST /scan/api/start (row 5929): counts a scan started on a Scriptsold page, by day and by the page's path, so the
// package pages pilot can be measured (scans started from /package/...). Only the count is kept: no address, no content.
// Same-origin only; at most 360 a network an hour per Worker instance.
import { apiError, readJson, sameOrigin } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';

// Row 6067: /prescience/ counts its starts too. Row 6103: so does /how-to-escape-a-dead-api/. Row 7292: and /google-custom-search/. Row 7306: and /openai-tts-whisper/. Row 7308: and /firebase-dynamic-links/. Row 7309: and /gemini-flash-vertex/. Row 7310: and /openai-gpt-image-2/. Row 7307: and /gpt-4o/.
const SOURCE_RE = /^\/(?:scan\/|home\/|prescience\/|how-to-escape-a-dead-api\/|google-custom-search\/|openai-tts-whisper\/|firebase-dynamic-links\/|gemini-flash-vertex\/|openai-gpt-image-2\/|gpt-4o\/|package\/(?:npm|pypi)\/(?:(?:@|%40)[a-z0-9._-]+\/)?[A-Za-z0-9._-]{1,120}\/)$/;
// Row 6846: one scan sends up to three counts (page opened, started, finished), so the limit is three times the old one.
export const startLimiter = createLimiter({ max: 360, windowMs: 3600 * 1000 });
const KINDS = new Set(['code', 'repository', 'website', 'example']);
const WATCH_STEPS = new Set(['watch', 'watch_in', 'watch_back', 'watch_saved']);
// Row 6848: the button at the top of a repository result (the pull request, copy, show me where), and Fix-it turned on from there.
const FIX_STEPS = new Set(['fix', 'fix_copy', 'fix_show', 'fix_on']);

// Row 6846: { kind, step, seconds } of one count, or null when the page sends anything else. A body without kind and step is
// a start from a page that does not say more (Prescience, How to escape, a cached older scan.js).
export function runCount(value) {
  const { kind, step } = value || {};
  if (kind === undefined && step === undefined) return { kind: null, step: 'started', seconds: 0 };
  if (kind === 'page') return step === 'opened' ? { kind, step, seconds: 0 } : null;
  // Row 6847: "Watch this" under a result: pressed signed out, pressed signed in, back signed in with the kept scan, saved.
  if (KINDS.has(kind) && WATCH_STEPS.has(step)) return { kind, step, seconds: 0 };
  if (kind === 'repository' && FIX_STEPS.has(step)) return { kind, step, seconds: 0 };
  if (!KINDS.has(kind) || !['started', 'finished', 'failed'].includes(step)) return null;
  const s = Number(value.seconds);
  return { kind, step, seconds: step === 'started' || !Number.isFinite(s) ? 0 : Math.min(600, Math.max(0, Math.round(s))) };
}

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
  const run = runCount(body.value);
  if (!run) return apiError(400, 'Unknown count.');
  const day = new Date(ctx.now()).toISOString().slice(0, 10);
  if (run.kind) await ctx.db.prepare('INSERT INTO scan_runs (day, source, kind, step, n, seconds) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT (day, source, kind, step) DO UPDATE SET n = n + 1, seconds = seconds + excluded.seconds').bind(day, source, run.kind, run.step, run.seconds).run();
  if (run.step === 'started') await ctx.db.prepare('INSERT INTO scan_starts (day, source, n) VALUES (?, ?, 1) ON CONFLICT (day, source) DO UPDATE SET n = n + 1').bind(day, source).run();
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
