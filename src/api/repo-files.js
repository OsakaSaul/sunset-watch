// Row 6046 (2026-12-20): GET /scan/api/repo-files?repo=bitbucket.org/<workspace>/<repo>[&ref=<branch>]
// The Scan page reads GitHub, GitLab and Azure DevOps repositories straight from the browser. Bitbucket cannot be read that
// way: its API allows only about 60 requests an hour without sign-in, and its archive (bitbucket.org/<ws>/<repo>/get/...)
// cannot be read by another site. So the Worker downloads the archive of a PUBLIC repository (no sign-in is sent, so a
// private one is refused by Bitbucket), unpacks it in memory, picks the files the page would read (same rules,
// public/scan/repo.js pickFiles) and answers with their text. Nothing is stored or logged. One wait when Bitbucket says
// slow down. 20 an hour per network address.
import { apiError, json } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';
import { parseRepoUrl, pickFiles, LIMITS } from '../../public/scan/repo.js';
import { untar, archiveCommit } from '../../cli/archive.js';
import { MAX_DOWNLOAD } from './badge.js';

export const repoFilesLimiter = createLimiter({ max: 20, windowMs: 3600 * 1000 });
// The answer carries the files' text: at most this much code (the page's own limit is 50 MB in a browser)
export const ANSWER_BYTES = 12 * 1024 * 1024;
const UNPACKED_MAX = 96 * 1024 * 1024;
const UA = { 'user-agent': 'scriptsold-scan/0.5 (+https://scriptsold.com/scan/)', accept: '*/*' };

async function readCapped(stream, max) {
  const reader = stream.getReader();
  const parts = [];
  let n = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > max) { parts.push(value.subarray(0, max - n)); n = max; cut = true; await reader.cancel().catch(() => {}); break; }
    parts.push(value);
    n += value.length;
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return { bytes: out, cut };
}

async function download(ctx, url) {
  const get = () => ctx.fetch(url, { headers: UA, redirect: 'manual', signal: AbortSignal.timeout(20000) });
  const res = await get();
  if (res.status !== 429) return res;
  await res.body?.cancel().catch(() => {});
  const wait = Math.min(10, Math.max(1, Number(res.headers.get('retry-after')) || 5));
  await new Promise((r) => setTimeout(r, wait * 1000));
  return get();
}

export async function repoFiles(ctx, request) {
  const url = new URL(request.url);
  const t = parseRepoUrl(url.searchParams.get('repo') || '');
  if (!t || t.host !== 'bitbucket') return apiError(400, 'Send a public Bitbucket repository address, for example bitbucket.org/workspace/repository.');
  const ref = url.searchParams.get('ref') || t.ref || null;
  if (ref && !/^[A-Za-z0-9_./-]{1,200}$/.test(ref)) return apiError(400, 'That branch name cannot be read.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.repoFilesLimiter || repoFilesLimiter).hit(ip, ctx.now())) return apiError(429, '20 Bitbucket scans an hour from one network. Try again in an hour.');
  let res;
  try { res = await download(ctx, `https://bitbucket.org/${t.path}/get/${ref ? ref.split('/').map(encodeURIComponent).join('/') : 'HEAD'}.tar.gz`); } catch { return apiError(502, 'Bitbucket did not answer. Try again in a minute.'); }
  if ([401, 403, 404, 451].includes(res.status) || (res.status >= 300 && res.status < 400)) { await res.body?.cancel().catch(() => {}); return apiError(404, 'No public repository at that address on Bitbucket. Private repositories cannot be scanned here.'); }
  if (res.status === 429) { await res.body?.cancel().catch(() => {}); return apiError(429, 'Bitbucket is slowing down requests. Try again in a few minutes.'); }
  if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); return apiError(502, 'Bitbucket did not answer. Try again in a minute.'); }
  if (Number(res.headers.get('content-length') || 0) > MAX_DOWNLOAD) { await res.body.cancel().catch(() => {}); return apiError(413, 'That repository is over 30 MB packed: too large to scan here. Clone it and use npx scriptsold scan on the folder.'); }
  const gz = await readCapped(res.body, MAX_DOWNLOAD);
  if (gz.cut) return apiError(413, 'That repository is over 30 MB packed: too large to scan here. Clone it and use npx scriptsold scan on the folder.');
  let tar;
  try { tar = await readCapped(new Blob([gz.bytes]).stream().pipeThrough(new DecompressionStream('gzip')), UNPACKED_MAX); } catch { return apiError(502, 'Bitbucket sent an archive that could not be read.'); }
  const { files, top, comment } = untar(tar.bytes);
  const sha = archiveCommit({ top, comment });
  if (!sha) return apiError(502, 'Bitbucket sent an archive that could not be read.');
  const tree = files.map((f) => ({ type: 'blob', path: f.path, size: f.size }));
  const pick = pickFiles(tree, { totalBytes: ANSWER_BYTES });
  const byPath = new Map(files.map((f) => [f.path, f]));
  const dec = new TextDecoder();
  const text = (list) => list.map((x) => ({ path: x.path, text: dec.decode(byPath.get(x.path).data) })).sort((a, b) => a.path.localeCompare(b.path));
  return json({
    host: 'bitbucket', path: t.path, owner: t.owner, repo: t.repo, sha, ref: ref || 'default branch', archived: false, pushedAt: '',
    truncated: tar.cut || files.length > LIMITS.entries,
    manifests: text(pick.manifests), code: text(pick.code), skipped: pick.skipped, locks: pick.locks,
  }, 200, { 'cache-control': 'no-store' });
}
