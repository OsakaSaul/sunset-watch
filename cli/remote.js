// Row 6032 (2026-12-20): `scriptsold scan <address>` scans a public GitHub repository or GitLab project without a clone.
// Row 6046: a public Bitbucket Cloud repository (tar.gz from bitbucket.org/<ws>/<repo>/get/) or Azure DevOps repository
// (a zip from its items API, at the commit its API names) too. The tar and zip readers are cli/archive.js.
// The archive of the default branch (or the branch in the address) is downloaded into memory, unpacked here (no tar
// program, nothing written to disk) and the same file rules as a folder scan pick what is read. Links in the reports
// point at the scanned commit on GitHub or GitLab.
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { get as httpsGet } from 'node:https';
import { parseRepoUrl, projectTarget, azureWeb, HOST_NAMES } from '../public/scan/repo.js';
import { untar as untarBytes, unzip, archiveCommit } from './archive.js';

export const MAX_ARCHIVE = 60 * 1024 * 1024;

// Only an address that names github.com, gitlab.com, bitbucket.org or Azure DevOps is remote, so a local folder "a/b" is
// still a folder.
export const REMOTE_ADDRESS = /^(https?:\/\/)?([^@/\s]+@)?(www\.)?(github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com|[a-z0-9-]+\.visualstudio\.com)\/|^git@(github\.com|gitlab\.com|bitbucket\.org):|^git@ssh\.dev\.azure\.com:/i;
export function remoteTarget(input) {
  const s = String(input || '').trim();
  if (!REMOTE_ADDRESS.test(s)) return null;
  return parseRepoUrl(s);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
export function webBase(t) {
  if (t.host === 'gitlab') return `https://gitlab.com/${t.path}`;
  if (t.host === 'bitbucket') return `https://bitbucket.org/${t.path}`;
  if (t.host === 'azure') return azureWeb(t);
  return `https://github.com/${t.owner}/${t.repo}`;
}
const azApi = (t) => `https://dev.azure.com/${encodeURIComponent(t.org)}/${encodeURIComponent(t.project)}/_apis/git/repositories/${encodeURIComponent(t.repo)}`;
// sha: the Azure DevOps commit (its archive is asked for at that commit); the other hosts take the branch or HEAD.
export function archiveUrl(t, sha = null) {
  if (t.host === 'gitlab') return `https://gitlab.com/api/v4/projects/${encodeURIComponent(t.path)}/repository/archive.tar.gz${t.ref ? `?sha=${encodeURIComponent(t.ref)}` : ''}`;
  if (t.host === 'bitbucket') return `https://bitbucket.org/${t.path}/get/${t.ref ? enc(t.ref) : 'HEAD'}.tar.gz`;
  if (t.host === 'azure') return `${azApi(t)}/items?path=%2F&%24format=zip&download=true&versionDescriptor.version=${sha}&versionDescriptor.versionType=commit&api-version=7.1`;
  return `https://codeload.github.com/${t.owner}/${t.repo}/tar.gz/${t.ref ? enc(t.ref) : 'HEAD'}`;
}
export function blobLink(t, ref) {
  return (file, line) => {
    if (t.host === 'bitbucket') return `${webBase(t)}/src/${ref}/${enc(file)}${line ? `#lines-${line}` : ''}`;
    if (t.host === 'azure') return `${webBase(t)}?path=${encodeURIComponent(`/${file}`)}&version=GC${ref}${line ? `&line=${line}&lineEnd=${line + 1}&lineStartColumn=1&lineEndColumn=1&lineStyle=plain` : ''}&_a=contents`;
    return `${webBase(t)}${t.host === 'gitlab' ? '/-' : ''}/blob/${ref}/${enc(file)}${line ? `#L${line}` : ''}`;
  };
}
// What --repo means for links to scriptsold.com: "owner/repo" (GitHub), else the stored target ("gitlab.com/<path>",
// "bitbucket.org/<ws>/<repo>", "dev.azure.com/<org>/<project>/_git/<repo>")
export const repoKey = (t) => projectTarget(t);

const str = (b, from, len) => { const s = b.subarray(from, from + len); const z = s.indexOf(0); return (z < 0 ? s : s.subarray(0, z)).toString('utf8'); };
const oct = (b, from, len) => parseInt(str(b, from, len).trim() || '0', 8);

// A tar -> { files: [{ path, data }], top } (cli/archive.js; data is a Buffer here, as before)
export function untar(buf) {
  const r = untarBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.length));
  return { files: r.files.map((f) => ({ path: f.path, data: Buffer.from(f.data.buffer, f.data.byteOffset, f.data.length) })), top: r.top, comment: r.comment };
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
// Row 6046: GET a JSON answer (Azure DevOps's API: no sign-in for a public project; one wait on 429)
async function getJson(url, ua, host, waited = false) {
  let res;
  try { res = await io.get(url, { headers: { 'user-agent': ua, accept: 'application/json' }, hops: 0, max: 5 * 1024 * 1024 }); }
  catch { throw new Error(`${host} could not be reached.`); }
  if (res.status === 429 && !waited) { await new Promise((r) => setTimeout(r, Math.min(20, Number(res.headers['retry-after']) || 10) * 1000)); return getJson(url, ua, host, true); }
  return res;
}
// Azure DevOps: the commit to scan (the branch in the address, else the default branch). A project that is not public
// answers with a redirect to its sign-in page (not followed).
async function azureCommit(t, ua) {
  const notPublic = () => new Error(`${webBase(t)} is not found or not public. Only public repositories can be scanned by address; for a private one, clone it and scan the folder.`);
  const meta = await getJson(`${azApi(t)}?api-version=7.1`, ua, 'Azure DevOps');
  if (meta.status !== 200) throw notPublic();
  let m;
  try { m = JSON.parse(meta.body.toString('utf8')); } catch { throw notPublic(); }
  const ref = t.ref || String(m.defaultBranch || '').replace(/^refs\/heads\//, '');
  if (!ref) throw new Error(`${webBase(t)} has no code yet.`);
  const c = await getJson(`${azApi(t)}/commits?searchCriteria.itemVersion.version=${encodeURIComponent(ref)}&searchCriteria.itemVersion.versionType=branch&searchCriteria.%24top=1&api-version=7.1`, ua, 'Azure DevOps');
  let id = null;
  try { id = JSON.parse(c.body.toString('utf8')).value[0].commitId; } catch { id = null; }
  if (c.status !== 200 || !/^[0-9a-f]{40}$/.test(String(id))) throw new Error(`${webBase(t)} has no code on ${ref}.`);
  return id;
}

export async function fetchArchive(t, { ua = 'scriptsold-cli' } = {}) {
  const host = HOST_NAMES[t.host] || 'GitHub';
  const azSha = t.host === 'azure' ? await azureCommit(t, ua) : null;
  let res;
  try { res = await io.get(archiveUrl(t, azSha), { headers: { 'user-agent': ua, accept: '*/*' }, ...(t.host === 'azure' ? { hops: 0 } : {}) }); }
  catch { throw new Error(`${host} could not be reached.`); }
  if (t.host === 'azure' && res.status >= 300 && res.status < 400) res = { ...res, status: 404 };
  if ([401, 403, 404, 451].includes(res.status)) throw new Error(`${webBase(t)} is not found or not public. Only public repositories can be scanned by address; for a private one, clone it and scan the folder.`);
  if (res.status === 413) throw new Error('The repository archive is over 60 MB. Clone it and scan the folder instead.');
  if (res.status === 429) throw new Error(`${host} asked us to slow down. Try again in a few minutes.`);
  if (res.status !== 200) throw new Error(`${host} answered ${res.status}.`);
  if (t.host === 'azure') {
    let z;
    try { z = await unzip(new Uint8Array(res.body.buffer, res.body.byteOffset, res.body.length), (b) => inflateRawSync(b), { maxBytes: 512 * 1024 * 1024 }); }
    catch { throw new Error(`${webBase(t)} is not found or not public. Only public repositories can be scanned by address; for a private one, clone it and scan the folder.`); }
    return { files: z.files.map((f) => ({ path: f.path, data: Buffer.from(f.data.buffer, f.data.byteOffset, f.data.length) })), sha: azSha };
  }
  const gz = res.body;
  const r = untar(gunzipSync(gz, { maxOutputLength: 512 * 1024 * 1024 }));
  return { files: r.files, sha: archiveCommit(r) || t.ref || 'HEAD' };
}
