// GET /badge/<owner>/<repo>.svg: scans the default branch of a public GitHub repository for calls to dead or deprecated
// APIs and answers with a badge image. Two addresses are fetched, both on GitHub, with the owner and repository name
// checked against a strict pattern first: the repository's .deadapiguardignore (raw.githubusercontent.com), so that
// ignored files are skipped unread, and the repository's tarball (codeload.github.com). The scan streams the repository's tarball, writes nothing, and stops at
// fixed limits (a repository that hits one is "not checked", never "0 dead APIs"). Results are kept for an hour in the
// edge cache. Nothing about the request is logged.
import { REGISTRY } from '../generated/registry.js';
import { RETIREMENTS, RETIREMENTS_PAST } from '../generated/retirements.js';   // row 6228
import { FOXAPIS_LINKS } from '../generated/foxapis-links.js';
import { makeData } from '../../guard/lib/core.js';
import { scanTarball } from '../../guard/lib/tar-scan.js';
import { notCheckedSvg, resultSvg } from '../lib/badge.js';
import { createLimiter } from '../lib/limits.js';
export const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
export const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
export const MAX_DOWNLOAD = 30 * 1024 * 1024;
export const OK_SECONDS = 3600;
export const RETRY_SECONDS = 300;
// New scans per hour for this instance of the Worker: a cached badge costs nothing, a fresh scan costs a download.
const UA = { 'user-agent': 'SunsetWatch-badge/1.0 (+https://watch.scriptsold.com/about)' };
const scanLimiter = createLimiter({ max: 40, windowMs: 3600 * 1000 });
let dataCache = null;
// Row 6228: every AI model retirement too, so a repository that calls a shut-down model is not shown as clean.
const dataOnce = () => (dataCache ||= makeData({ ...REGISTRY, apis: [...REGISTRY.apis, ...RETIREMENTS, ...RETIREMENTS_PAST] }, FOXAPIS_LINKS));
const headers = (seconds) => ({
  'content-type': 'image/svg+xml; charset=utf-8',
  'cache-control': `public, max-age=${seconds}, s-maxage=${seconds}`,
  'content-security-policy': "default-src 'none'; sandbox",
  'x-content-type-options': 'nosniff',
});
const svg = (text, seconds, status = 200) => new Response(text, { status, headers: headers(seconds) });
export const validName = (owner, repo) => OWNER_RE.test(owner) && REPO_RE.test(repo) && !/^\.+$/.test(repo);
export async function handleBadge(ctx, request, owner, repo, { cache = typeof caches !== 'undefined' ? caches.default : null } = {}) {
  if (!validName(owner, repo)) return svg(notCheckedSvg('not a GitHub repository name'), RETRY_SECONDS, 404);
  const key = new Request(`https://watch.scriptsold.com/badge/${owner.toLowerCase()}/${repo.toLowerCase()}.svg`);
  if (cache) {
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) return hit;
  }
  const done = (text, seconds) => {
    const res = svg(text, seconds);
    if (cache) ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    return res;
  };
  if (!scanLimiter.hit('scans', ctx.now())) return svg(notCheckedSvg('busy, try again later'), RETRY_SECONDS);
  let ignoreText = null;
  try {
    const ig = await ctx.fetch(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/.deadapiguardignore`, { headers: UA, signal: AbortSignal.timeout(5000) });
    if (ig.ok) ignoreText = (await ig.text()).slice(0, 20000); else await ig.body?.cancel().catch(() => {});
  } catch { /* none: the archive's copy is used instead */ }
  let res;
  try {
    res = await ctx.fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/HEAD`, { headers: UA, signal: AbortSignal.timeout(10000) });
  } catch {
    return svg(notCheckedSvg('could not be read'), RETRY_SECONDS);
  }
  if (res.status === 404 || res.status === 403 || res.status === 451) { await res.body?.cancel().catch(() => {}); return done(notCheckedSvg('not found or not public'), RETRY_SECONDS); }
  if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); return svg(notCheckedSvg('could not be read'), RETRY_SECONDS); }
  if (Number(res.headers.get('content-length') || 0) > MAX_DOWNLOAD) { await res.body.cancel().catch(() => {}); return done(notCheckedSvg('too large to check'), OK_SECONDS); }
  try {
    const out = await scanTarball(res.body, dataOnce(), { today: new Date(ctx.now()).toISOString().slice(0, 10), ignoreText });
    if (out.partial) return done(notCheckedSvg(out.reason === 'time' ? 'too much to check in one request' : 'too large to check'), OK_SECONDS);
    return done(resultSvg(out), OK_SECONDS);
  } catch {
    return svg(notCheckedSvg('could not be read'), RETRY_SECONDS);
  }
}
