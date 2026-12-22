// Scans a gzipped tarball of a repository (what GitHub serves for a repository) for calls to dead or deprecated APIs,
// without writing anything to disk: the bytes are decompressed as they arrive, tar headers are read by hand, and each
// text file is handed to scanText. It stops at fixed limits and says so (partial), because a result from half a
// repository must never read as "0 dead APIs". No Node-only import: it runs in the Worker.
import { IGNORE_FILE, makeIgnore, MAX_FILE_BYTES, scanText, shouldSkip } from './scan-core.js';
// Decompressing costs CPU too (about 7 ms per MB here), whether or not a file is read, so the archive is capped at 20 MB.
export const LIMITS = { entries: 6000, decompressedBytes: 20 * 1024 * 1024, scannedBytes: 6 * 1024 * 1024 };
// The free plan stops a request at about 10 ms of CPU, with some burst allowed; one live scan stopped at 339 ms. The scan
// stops itself well before that. Time spent waiting for the network is not counted: only the time inside scanText.
export const DEFAULT_SCAN_MS = 150;
// One file is scanned in one piece, so the time limit cannot stop it half way. Files over this size are data, not code, in
// practice (a 950 KB JSON file took 340 ms on its own); they are skipped and the badge says how many were.
export const MAX_BADGE_FILE = 256 * 1024;
class Limit extends Error {}
class Source {
  constructor(stream) { this.reader = stream.getReader(); this.chunks = []; this.len = 0; this.ended = false; this.total = 0; }
  async fill(n) {
    while (this.len < n && !this.ended) {
      const { value, done } = await this.reader.read();
      if (done) { this.ended = true; break; }
      this.chunks.push(value);
      this.len += value.length;
      this.total += value.length;
      if (this.total > LIMITS.decompressedBytes) throw new Limit('decompressed');
    }
    return this.len >= n;
  }
  take(n) {
    const out = new Uint8Array(n);
    let o = 0;
    while (o < n) {
      const c = this.chunks[0];
      const need = n - o;
      if (c.length <= need) { out.set(c, o); o += c.length; this.chunks.shift(); } else { out.set(c.subarray(0, need), o); this.chunks[0] = c.subarray(need); o += need; }
    }
    this.len -= n;
    return out;
  }
  async skip(n) {
    while (n > 0) {
      if (this.len === 0 && !(await this.fill(1))) return false;
      const k = Math.min(n, this.len);
      let left = k;
      while (left > 0) { const c = this.chunks[0]; if (c.length <= left) { left -= c.length; this.chunks.shift(); } else { this.chunks[0] = c.subarray(left); left = 0; } }
      this.len -= k;
      n -= k;
    }
    return true;
  }
  cancel() { return this.reader.cancel().catch(() => {}); }
}
const text8 = new TextDecoder('utf-8', { fatal: false });
const cstr = (b) => { const z = b.indexOf(0); return text8.decode(z < 0 ? b : b.subarray(0, z)); };
const octal = (b) => parseInt(cstr(b).trim() || '0', 8) || 0;
function paxPath(bytes) {
  const s = text8.decode(bytes);
  for (const rec of s.split('\n')) { const m = /^\d+ path=(.*)$/.exec(rec); if (m) return m[1]; }
  return null;
}
// -> { findings, dead, deprecated, scannedFiles, scannedBytes, partial, reason }
// Row 5919: collect(rel) -> true keeps that file's text in `collected` (dependency files for Scriptsold projects), at most
// COLLECT.files files of COLLECT.fileBytes each. Optional: the badge and the CLI do not pass it, and nothing changes for them.
export const COLLECT = { files: 40, fileBytes: 1024 * 1024 };
// Row 6257: visit(rel, text) sees every code file the scanner reads (same files, same limits, its time counted in the
// scan budget): the upgrade-impact check reads call sites from it. Optional; nothing changes for callers that omit it.
// scan: false skips the dead-API scan (scanText) so the budget goes to visit alone; the upgrade check needs no findings.
// Row 6046: gzipped: false reads a plain tar (an Azure DevOps zip turned into a tar in memory; no gzip round trip).
export async function scanTarball(body, data, { today, ignoreText = null, scanBudgetMs = DEFAULT_SCAN_MS, clock = () => performance.now(), collect = null, gzipped = true, visit = null, scan = true } = {}) {
  const collected = [];
  let spent = 0;
  let skippedLarge = 0;
  const stream = gzipped ? body.pipeThrough(new DecompressionStream('gzip')) : body;
  const src = new Source(stream);
  const findings = [];
  let scannedFiles = 0;
  let scannedBytes = 0;
  let entries = 0;
  let partial = false;
  let reason = null;
  let ignoreFile = ignoreText;
  // Known before the scan (the caller read it first): ignored files are skipped unread. Otherwise it may come later in
  // the archive, and findings are filtered at the end.
  const early = ignoreText === null ? null : makeIgnore(ignoreText);
  let nextPath = null;
  try {
    for (;;) {
      if (!(await src.fill(512))) break; // a tarball that ends early is read as far as it goes
      const header = src.take(512);
      if (header.every((x) => x === 0)) break;
      entries += 1;
      if (entries > LIMITS.entries) throw new Limit('entries');
      const type = String.fromCharCode(header[156] || 48);
      const size = octal(header.subarray(124, 136));
      const padded = Math.ceil(size / 512) * 512;
      const prefix = cstr(header.subarray(345, 500));
      let path = (cstr(header.subarray(257, 262)) === 'ustar' && prefix ? `${prefix}/` : '') + cstr(header.subarray(0, 100));
      if (type === 'x' || type === 'L') {
        if (size > 65536 || !(await src.fill(padded))) throw new Limit('header');
        const content = src.take(padded).subarray(0, size);
        nextPath = type === 'x' ? paxPath(content) : cstr(content);
        continue;
      }
      if (type === 'g') { if (!(await src.skip(padded))) break; continue; }
      if (nextPath) { path = nextPath; nextPath = null; }
      if (type !== '0' && type !== '\u0000' && type !== '7') { if (!(await src.skip(padded))) break; continue; }
      const rel = path.replace(/^[^/]*\//, '');
      if (collect && collected.length < COLLECT.files && size > 0 && size <= COLLECT.fileBytes && collect(rel)) {
        if (!(await src.fill(padded))) break;
        collected.push({ path: rel, text: text8.decode(src.take(padded).subarray(0, size)) });
        continue;
      }
      const tooBig = rel !== IGNORE_FILE && size > MAX_BADGE_FILE && size <= MAX_FILE_BYTES && !shouldSkip(rel) && !(early && early(rel));
      if (tooBig) skippedLarge += 1;
      const wanted = rel === IGNORE_FILE || (size > 0 && size <= Math.min(MAX_FILE_BYTES, MAX_BADGE_FILE) && !shouldSkip(rel) && !(early && early(rel)));
      if (!wanted) { if (!(await src.skip(padded))) break; continue; }
      if (!(await src.fill(padded))) break;
      const bytes = src.take(padded).subarray(0, size);
      if (rel === IGNORE_FILE) { if (ignoreFile === null) ignoreFile = text8.decode(bytes); continue; }
      scannedBytes += size;
      if (scannedBytes > LIMITS.scannedBytes) throw new Limit('scanned');
      scannedFiles += 1;
      const t0 = clock();
      const body = text8.decode(bytes);
      if (scan) findings.push(...scanText(rel, body, data, today));
      if (visit) visit(rel, body);
      spent += clock() - t0;
      if (spent > scanBudgetMs) throw new Limit('time');
    }
  } catch (e) {
    if (!(e instanceof Limit)) throw e;
    partial = true;
    reason = e.message;
  } finally {
    await src.cancel();
  }
  const ignored = makeIgnore(ignoreFile || '');
  const kept = findings.filter((f) => !ignored(f.file));
  const ids = (status) => new Set(kept.filter((f) => f.status === status).map((f) => f.id));
  return { findings: kept, collected, dead: ids('dead').size, deprecated: ids('deprecated').size, scannedFiles, scannedBytes, skippedLarge, scanMs: Math.round(spent), partial, reason };
}
