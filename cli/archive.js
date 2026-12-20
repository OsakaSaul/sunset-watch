// Row 6046 (2026-12-20): repository archives, read in memory. Plain JavaScript on Uint8Array (no Node or Worker APIs),
// shared by the CLI (cli/remote.js), the Worker's weekly check (src/lib/project-check.js) and the Scan page's Bitbucket
// reader (src/api/repo-files.js).
//   untar(bytes)                  a tar (ustar, GNU long names, pax path records) -> { files, top, comment }
//   unzip(bytes, inflateRaw, o)   a zip (Azure DevOps archives) -> { files, skipped, truncated }
//   tarFromFiles(files, top)      files -> a ustar (GNU long names), so a zip can be read by the tar scanner
const dec = new TextDecoder();
const enc = new TextEncoder();
const str = (b, from, len) => { const s = b.subarray(from, from + len); const z = s.indexOf(0); return dec.decode(z < 0 ? s : s.subarray(0, z)); };
const oct = (b, from, len) => parseInt(str(b, from, len).trim() || '0', 8);

// -> { files: [{ path, size, data }] (regular files, the archive's top folder removed), top (the first folder's name),
//      comment (the pax global comment: git archive puts the commit id there) }. A tar that ends early is read as far as
//      it goes, so a download cut at a size limit still gives the files before the cut.
export function untar(buf) {
  const files = [];
  let off = 0;
  let longName = null;
  let paxPath = null;
  let top = null;
  let comment = null;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const size = oct(h, 124, 12);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    const name = longName || paxPath || (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    if (off + 512 + size > buf.length) break;
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = str(body, 0, body.length); continue; }
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(dec.decode(body)); paxPath = m ? m[1] : null; continue; }
    if (type === 'g') { const m = /\d+ comment=([^\n]*)\n/.exec(dec.decode(body)); if (m) comment = m[1]; continue; }
    longName = null;
    paxPath = null;
    if (top === null) top = name.split('/')[0];
    if (type !== '0' && type !== '\0' && type !== '7') continue;
    const rel = name.replace(/^[^/]*\//, '');
    if (rel && rel !== name) files.push({ path: rel, size, data: body });
  }
  return { files, top, comment };
}

// The commit an archive was made from: the pax comment (GitHub, GitLab, Bitbucket all use git archive), else the hex at the
// end of the top folder ("owner-repo-<sha>"), else null.
export function archiveCommit({ top, comment }) {
  if (/^[0-9a-f]{40}$/.test(String(comment || ''))) return comment;
  const m = /-([0-9a-f]{7,40})$/.exec(String(top || ''));
  return m ? m[1] : null;
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// A zip -> { files: [{ path, size, data }], skipped, truncated }. inflateRaw(bytes) -> Uint8Array (sync or async): Node's
// zlib.inflateRawSync, or DecompressionStream('deflate-raw') in a Worker. keep(path, size) -> false skips a file unread
// (default: all). maxFiles and maxBytes stop the read (truncated: true). Only stored (0) and deflated (8) entries are read.
export async function unzip(buf, inflateRaw, { keep = () => true, maxFiles = 6000, maxBytes = 60 * 1024 * 1024 } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip');
  let count = u16(buf, eocd + 10);
  let cd = u32(buf, eocd + 16);
  // Zip64 (over 65,535 entries or 4 GB): its own end record, just before the locator
  if ((count === 0xffff || cd === 0xffffffff) && eocd >= 20 && u32(buf, eocd - 20) === 0x07064b50) {
    const z = Number(u32(buf, eocd - 12)) + Number(u32(buf, eocd - 8)) * 2 ** 32;
    if (u32(buf, z) === 0x06064b50) { count = u32(buf, z + 32); cd = u32(buf, z + 48); }
  }
  const files = [];
  let skipped = 0;
  let bytes = 0;
  let truncated = false;
  for (let n = 0; n < count && cd + 46 <= buf.length; n += 1) {
    if (u32(buf, cd) !== 0x02014b50) break;
    const method = u16(buf, cd + 10);
    const csize = u32(buf, cd + 20);
    const size = u32(buf, cd + 24);
    const nameLen = u16(buf, cd + 28);
    const extraLen = u16(buf, cd + 30);
    const commentLen = u16(buf, cd + 32);
    const local = u32(buf, cd + 42);
    const path = dec.decode(buf.subarray(cd + 46, cd + 46 + nameLen)).replace(/^\/+/, '');
    cd += 46 + nameLen + extraLen + commentLen;
    if (!path || path.endsWith('/')) continue;
    if (files.length >= maxFiles || bytes + size > maxBytes) { truncated = true; break; }
    if (!keep(path, size) || (method !== 0 && method !== 8)) { skipped += 1; continue; }
    if (u32(buf, local) !== 0x04034b50) { skipped += 1; continue; }
    const start = local + 30 + u16(buf, local + 26) + u16(buf, local + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    try { data = method === 0 ? raw : await inflateRaw(raw); } catch { skipped += 1; continue; }
    data = data instanceof Uint8Array ? data : new Uint8Array(data);
    bytes += data.length;
    files.push({ path, size: data.length, data });
  }
  return { files, skipped, truncated };
}

// files [{ path, data }] -> a ustar with every file under top/ (GNU 'L' records for names over 100 bytes)
export function tarFromFiles(files, top = 'repo') {
  const parts = [];
  let total = 0;
  const header = (name, size, type) => {
    const h = new Uint8Array(512);
    h.set(enc.encode(name).subarray(0, 100), 0);
    h.set(enc.encode('0000644\0'), 100);
    h.set(enc.encode('0000000\0'), 108);
    h.set(enc.encode('0000000\0'), 116);
    h.set(enc.encode(`${size.toString(8).padStart(11, '0')}\0`), 124);
    h.set(enc.encode('00000000000\0'), 136);
    h[156] = type.charCodeAt(0);
    h.set(enc.encode('ustar\0'), 257);
    h.set(enc.encode('00'), 263);
    h.fill(32, 148, 156);
    let sum = 0;
    for (const x of h) sum += x;
    h.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
    return h;
  };
  const push = (b) => { parts.push(b); total += b.length; };
  const pad = (n) => { const r = n % 512; if (r) push(new Uint8Array(512 - r)); };
  for (const f of files) {
    const name = `${top}/${f.path}`;
    const nb = enc.encode(name);
    if (nb.length > 100) { push(header('././@LongLink', nb.length + 1, 'L')); push(nb); push(new Uint8Array(1)); pad(nb.length + 1); }
    push(header(name, f.data.length, '0'));
    push(f.data);
    pad(f.data.length);
  }
  push(new Uint8Array(1024));
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
