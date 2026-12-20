// Row 6032 (2026-12-20): `scriptsold scan <address>` scans a public GitHub repository or GitLab project without a clone.
// The archive of the default branch (or the branch in the address) is downloaded into memory, unpacked here (no tar
// program, nothing written to disk) and the same file rules as a folder scan pick what is read. Links in the reports
// point at the scanned commit on GitHub or GitLab.
import { gunzipSync } from 'node:zlib';
import { get as httpsGet } from 'node:https';
import { parseRepoUrl } from '../public/scan/repo.js';

export const MAX_ARCHIVE = 60 * 1024 * 1024;

// Only an address that names github.com or gitlab.com is remote, so a local folder "a/b" is still a folder.
export function remoteTarget(input) {
  const s = String(input || '').trim();
  if (!/^(https?:\/\/)?(www\.)?(github|gitlab)\.com\/|^git@(github|gitlab)\.com:/i.test(s)) return null;
  return parseRepoUrl(s);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
export const webBase = (t) => (t.host === 'gitlab' ? `https://gitlab.com/${t.path}` : `https://github.com/${t.owner}/${t.repo}`);
export function archiveUrl(t) {
  if (t.host === 'gitlab') return `https://gitlab.com/api/v4/projects/${encodeURIComponent(t.path)}/repository/archive.tar.gz${t.ref ? `?sha=${encodeURIComponent(t.ref)}` : ''}`;
  return `https://codeload.github.com/${t.owner}/${t.repo}/tar.gz/${t.ref ? enc(t.ref) : 'HEAD'}`;
}
export const blobLink = (t, ref) => (file, line) => `${webBase(t)}${t.host === 'gitlab' ? '/-' : ''}/blob/${ref}/${enc(file)}${line ? `#L${line}` : ''}`;
// What --repo means for links to scriptsold.com: "owner/repo" (GitHub) or "gitlab.com/<path>" (GitLab)
export const repoKey = (t) => (t.host === 'gitlab' ? `gitlab.com/${t.path}` : `${t.owner}/${t.repo}`);

const str = (b, from, len) => { const s = b.subarray(from, from + len); const z = s.indexOf(0); return (z < 0 ? s : s.subarray(0, z)).toString('utf8'); };
const oct = (b, from, len) => parseInt(str(b, from, len).trim() || '0', 8);

// A tar (ustar, GNU long names, pax path records) -> [{ path, data }] for regular files, the archive's top folder removed;
// top: the first folder name (it ends with the commit id on GitHub and GitLab).
export function untar(buf) {
  const files = [];
  let off = 0;
  let longName = null;
  let paxPath = null;
  let top = null;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const size = oct(h, 124, 12);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    let name = longName || paxPath || (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = str(body, 0, body.length); continue; }
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8')); paxPath = m ? m[1] : null; continue; }
    if (type === 'g') continue;   // GitHub's global header (the commit id as a comment)
    longName = null;
    paxPath = null;
    if (top === null) top = name.split('/')[0];
    if (type !== '0' && type !== '\0' && type !== '7') continue;
    const rel = name.replace(/^[^/]*\//, '');
    if (rel && rel !== name) files.push({ path: rel, data: body });
  }
  return { files, top };
}

// GET with node:https, following up to 5 redirects. Not fetch(): Node's fetch always sends "sec-fetch-mode: cors", and
// GitLab answers 406 to an archive download that carries it (measured 2026-12-20; curl without it gets 200).
// -> { status, headers, body: Buffer }; a body over max bytes stops the download (status 413).
export function download(url, { headers = {}, max = MAX_ARCHIVE, timeout = 120000, hops = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpsGet(url, { headers, timeout }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc && hops > 0) {
        res.resume();
        resolve(download(new URL(loc, url).toString(), { headers, max, timeout, hops: hops - 1 }));
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > max) { req.destroy(); resolve({ status: 413, headers: res.headers, body: Buffer.alloc(0) }); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
// Tests replace io.get to answer without the network.
export const io = { get: download };

// -> { files: [{ path, data }], sha } or throws an Error with a sentence for the person
export async function fetchArchive(t, { ua = 'scriptsold-cli' } = {}) {
  const host = t.host === 'gitlab' ? 'GitLab' : 'GitHub';
  let res;
  try { res = await io.get(archiveUrl(t), { headers: { 'user-agent': ua, accept: '*/*' } }); }
  catch { throw new Error(`${host} could not be reached.`); }
  if ([401, 403, 404, 451].includes(res.status)) throw new Error(`${webBase(t)} is not found or not public. Only public repositories can be scanned by address; for a private one, clone it and scan the folder.`);
  if (res.status === 413) throw new Error('The repository archive is over 60 MB. Clone it and scan the folder instead.');
  if (res.status === 429) throw new Error(`${host} asked us to slow down. Try again in a few minutes.`);
  if (res.status !== 200) throw new Error(`${host} answered ${res.status}.`);
  const gz = res.body;
  const { files, top } = untar(gunzipSync(gz, { maxOutputLength: 512 * 1024 * 1024 }));
  const m = /([0-9a-f]{40})$/.exec(top || '');
  return { files, sha: m ? m[1] : (t.ref || 'HEAD') };
}
