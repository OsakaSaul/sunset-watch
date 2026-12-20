// Scriptsold Scan v0.4.0 (row 6032, 2026-12-20): a PUBLIC GitLab project (gitlab.com, groups and subgroups) is read the same way,
// through GitLab's API (it allows any site; its /-/raw/ pages do not), so nothing passes through our server either. GitLab's
// file list has no sizes: fewer files are read (GITLAB_CODE_FILES) and each file's size is checked once it arrives.
// Scriptsold Scan v0.3.0 (row 5894, 2026-12-19): read a PUBLIC GitHub repository in this page. The browser asks GitHub
// directly (api.github.com for the file list, raw.githubusercontent.com for the files); nothing of the repository passes
// through our server. Only package names and versions found in its dependency files go to /scan/api/check and
// /scan/api/vulns, as for a pasted file. Three GitHub API calls per scan (GitHub allows 60 an hour per network address
// without sign-in); the files themselves come from raw.githubusercontent.com, which that limit does not count.
import { kindOf } from './manifests.js';

export const LIMITS = { entries: 5000, codeFiles: 800, codeBytes: 300 * 1024, manifests: 40, manifestBytes: 5 * 1024 * 1024, totalBytes: 50 * 1024 * 1024 };
const CODE_EXT = /\.(m?[jt]sx?|cjs|cts|mts|py|ipynb|sh|bash|zsh|rb|php|go|java|kt|kts|cs|swift|rs|scala|ex|exs|pl|r|lua|dart|vue|svelte|astro|html?|ya?ml|tf|ini|cfg|conf)$/i;   // no .md or .txt: a README that names an API is not a call to it
const SKIP_DIR = /(^|\/)(node_modules|vendor|bower_components|third_party|site-packages|__pycache__|\.git|\.next|\.nuxt|dist|build|out|coverage|target|Pods|DerivedData)\//i;
const SKIP_FILE = /(\.min\.(js|css)|\.map|\.lock|-lock\.json|\.snap|\.svg|\.d\.ts)$/i;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

// GitHub reads up to LIMITS.codeFiles; GitLab counts each file read against 500 requests a minute per network without sign-in,
// together with the file list pages (100 entries each), so it reads fewer.
export const GITLAB_CODE_FILES = 350;
const GL_SEG = /^[A-Za-z0-9_.-]{1,255}$/;

// "https://gitlab.com/group/sub/project", "gitlab.com/g/p/-/tree/dev", "git@gitlab.com:g/p.git"
//   -> { host: 'gitlab', path: 'g/sub/project', owner: 'g', repo: 'project', ref } or null
export function parseGitLabUrl(input) {
  let s = String(input || '').trim();
  if (!/^(git@gitlab\.com:|(https?:\/\/)?(www\.)?gitlab\.com\/)/i.test(s)) return null;
  s = s.replace(/^git@gitlab\.com:/i, '').replace(/^(https?:\/\/)?(www\.)?gitlab\.com\//i, '');
  const [path] = s.split(/[?#]/);
  const [project, rest] = path.split('/-/');
  const parts = project.split('/').filter(Boolean);
  if (parts.length < 2 || parts.length > 20) return null;
  parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  if (!parts.every((x) => GL_SEG.test(x) && !x.startsWith('.') && !x.endsWith('.'))) return null;
  const m = rest ? /^tree\/(.+?)\/?$/.exec(rest) : null;
  return { host: 'gitlab', path: parts.join('/'), owner: parts[0], repo: parts[parts.length - 1], ref: m ? m[1] : null };
}

// "https://github.com/o/r", "github.com/o/r/tree/dev", "o/r", "git@github.com:o/r.git" -> { host: 'github', owner, repo, ref };
// a gitlab.com address -> parseGitLabUrl; anything else -> null
export function parseRepoUrl(input) {
  // A gitlab.com address is GitLab's or nothing (never read as a GitHub owner/repo)
  if (/^(git@gitlab\.com:|(https?:\/\/)?(www\.)?gitlab\.com\/)/i.test(String(input || '').trim())) return parseGitLabUrl(input);
  let s = String(input || '').trim();
  if (!s) return null;
  s = s.replace(/^git@github\.com:/i, 'https://github.com/').replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '');
  if (/^[a-z]+:\/\//i.test(s)) return null;   // another host
  const [path] = s.split(/[?#]/);
  const parts = path.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!NAME.test(owner) || !NAME.test(repo) || owner.startsWith('.') || repo === '.' || repo === '..') return null;
  const ref = parts[2] === 'tree' && parts.length > 3 ? parts.slice(3).join('/') : null;
  return { host: 'github', owner, repo, ref };
}

const encPath = (path) => path.split('/').map(encodeURIComponent).join('/');
const isGitLab = (r) => r && r.host === 'gitlab';
export const hostName = (r) => (isGitLab(r) ? 'GitLab' : 'GitHub');
// "owner/repo" or "group/sub/project": how the scanned repository is named on the page
export const repoLabel = (r) => (isGitLab(r) ? r.path : `${r.owner}/${r.repo}`);
export const blobUrl = (r, path, line) => (isGitLab(r)
  ? `https://gitlab.com/${r.path}/-/blob/${r.sha}/${encPath(path)}${line ? `#L${line}` : ''}`
  : `https://github.com/${r.owner}/${r.repo}/blob/${r.sha}/${encPath(path)}${line ? `#L${line}` : ''}`);
export const treeUrl = (r) => (isGitLab(r) ? `https://gitlab.com/${r.path}/-/tree/${r.sha}` : `https://github.com/${r.owner}/${r.repo}/tree/${r.sha}`);
// The share link that runs the scan again: /repo/<owner>/<repo> for GitHub, /scan/?repo=gitlab.com/<path> for GitLab
export const shareUrl = (r) => (isGitLab(r) ? `/scan/?repo=${encodeURIComponent(`gitlab.com/${r.path}`)}` : `/repo/${r.owner}/${r.repo}`);
// What a saved project stores as its target (src/api/projects.js parseRepoTarget reads both)
export const projectTarget = (r) => (isGitLab(r) ? `gitlab.com/${r.path}` : `${r.owner}/${r.repo}`);

// Which files of the tree are read, and why the others are not. Pure (tested).
export function pickFiles(tree, { codeFiles = LIMITS.codeFiles } = {}) {
  const manifests = [];
  const code = [];
  const skipped = { big: 0, vendored: 0, over: 0 };
  let bytes = 0;
  for (const t of tree.slice(0, LIMITS.entries)) {
    if (t.type !== 'blob' || typeof t.path !== 'string') continue;
    const base = t.path.split('/').pop();
    if (SKIP_DIR.test(t.path)) { if (kindOf(base, '') || CODE_EXT.test(base)) skipped.vendored += 1; continue; }
    if (kindOf(base, '')) {
      if ((t.size || 0) > LIMITS.manifestBytes) { skipped.big += 1; continue; }
      if (manifests.length >= LIMITS.manifests) { skipped.over += 1; continue; }
      manifests.push(t);
      bytes += t.size || 0;
      continue;
    }
    if (!CODE_EXT.test(base) || SKIP_FILE.test(base)) continue;
    if ((t.size || 0) > LIMITS.codeBytes) { skipped.big += 1; continue; }
    if (code.length >= codeFiles || bytes + (t.size || 0) > LIMITS.totalBytes) { skipped.over += 1; continue; }
    code.push(t);
    bytes += t.size || 0;
  }
  return { manifests, code, skipped, bytes };
}

async function gh(win, path) {
  let res;
  try {
    res = await win.fetch(`https://api.github.com${path}`, { headers: { accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('GitHub could not be reached. Check your connection and try again.');
  }
  if (res.status === 404) throw new Error('No public repository at that address. Private repositories cannot be scanned here.');
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const when = Number.isFinite(reset) && reset > 0 ? ` after ${new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' in an hour';
    throw new Error(`GitHub allows about 20 repository scans an hour from one network without sign-in. Try again${when}.`);
  }
  if (!res.ok) throw new Error('GitHub did not answer. Try again in a minute.');
  return res.json();
}

async function raw(win, r, path) {
  try {
    const res = await win.fetch(`https://raw.githubusercontent.com/${r.owner}/${r.repo}/${r.sha}/${path.split('/').map(encodeURIComponent).join('/')}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

// ---- GitLab (row 6032) ----
const GL = 'https://gitlab.com/api/v4';
const sleep = (win, ms) => new Promise((r) => (win.setTimeout || setTimeout)(r, ms));
async function glFetch(win, url, retried = false) {
  let res;
  try {
    res = await win.fetch(url, { headers: { accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('GitLab could not be reached. Check your connection and try again.');
  }
  if (res.status === 429 && !retried) {
    const wait = Math.min(20, Math.max(1, Number(res.headers.get('retry-after')) || 10));
    await sleep(win, wait * 1000);
    return glFetch(win, url, true);
  }
  return res;
}
async function gl(win, path) {
  const res = await glFetch(win, `${GL}${path}`);
  if (res.status === 404 || res.status === 401 || res.status === 403) throw new Error('No public project at that address on GitLab. Private projects cannot be scanned here.');
  if (res.status === 429) throw new Error('GitLab allows about 500 requests a minute from one network without sign-in. Try again in a minute.');
  if (!res.ok) throw new Error('GitLab did not answer. Try again in a minute.');
  return res;
}
// The whole file list, 100 entries a page (keyset pages), up to LIMITS.entries.
async function glTree(win, id, sha, onStatus, label) {
  const out = [];
  let url = `/projects/${id}/repository/tree?recursive=true&per_page=100&pagination=keyset&ref=${encodeURIComponent(sha)}`;
  let more = false;
  while (url) {
    const res = await gl(win, url);
    const page = await res.json();
    for (const t of Array.isArray(page) ? page : []) out.push({ type: t.type, path: t.path });
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '');
    url = next ? next[1].replace(GL, '') : null;
    if (out.length >= LIMITS.entries) { more = Boolean(url); url = null; }
    if (url && out.length % 1000 === 0) onStatus(`Listed ${out.length} files of ${label}...`);
  }
  return { tree: out, truncated: more };
}
async function glRaw(win, id, sha, path) {
  try {
    const res = await glFetch(win, `${GL}/projects/${id}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(sha)}`);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
async function readGitLab(win, target, onStatus) {
  onStatus(`Reading ${target.path} on GitLab...`);
  const id = encodeURIComponent(target.path);
  const meta = await (await gl(win, `/projects/${id}`)).json();
  if (meta.visibility && meta.visibility !== 'public') throw new Error('That project is not public. Only public projects can be scanned here.');
  if (!meta.default_branch && !target.ref) throw new Error('That project has no code yet.');
  const ref = target.ref || meta.default_branch;
  const commit = await (await gl(win, `/projects/${id}/repository/commits/${encodeURIComponent(ref)}`)).json();
  const path = meta.path_with_namespace || target.path;
  const r = { host: 'gitlab', path, owner: path.split('/')[0], repo: path.split('/').pop(), sha: commit.id, ref, archived: Boolean(meta.archived), pushedAt: String(commit.committed_date || meta.last_activity_at || '').slice(0, 10) };
  const { tree, truncated } = await glTree(win, id, r.sha, onStatus, path);
  const pick = pickFiles(tree, { codeFiles: GITLAB_CODE_FILES });
  return { r, pick, truncated, read: (p) => glRaw(win, id, r.sha, p), concurrency: 8 };
}

// -> { host, owner, repo, path?, sha, ref, archived, pushedAt, truncated, manifests: [{path, text}], code: [{path, text}], skipped, failed }
export async function readRepo(win, target, onStatus = () => {}) {
  const src = target.host === 'gitlab' ? await readGitLab(win, target, onStatus) : await readGitHub(win, target, onStatus);
  const { r, pick } = src;
  const jobs = [...pick.manifests.map((t) => ({ t, kind: 'manifests' })), ...pick.code.map((t) => ({ t, kind: 'code' }))];
  const out = { ...r, truncated: src.truncated, manifests: [], code: [], skipped: pick.skipped, failed: 0, files: jobs.length };
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const j = jobs.shift();
      const text = await src.read(j.t.path);
      // GitLab gives no sizes up front: a file over the limit is dropped once read (GitHub's never get here)
      const max = j.kind === 'code' ? LIMITS.codeBytes : LIMITS.manifestBytes;
      if (text === null) out.failed += 1; else if (text.length > max) out.skipped.big += 1; else out[j.kind].push({ path: j.t.path, text });
      done += 1;
      if (done % 20 === 0 || done === out.files) onStatus(`Read ${done} of ${out.files} files from ${repoLabel(r)}...`);
    }
  };
  await Promise.all(Array.from({ length: src.concurrency }, worker));
  out.manifests.sort((a, b) => a.path.localeCompare(b.path));
  out.code.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

async function readGitHub(win, target, onStatus) {
  onStatus(`Reading ${target.owner}/${target.repo} on GitHub...`);
  const meta = await gh(win, `/repos/${target.owner}/${target.repo}`);
  if (meta.private) throw new Error('That repository is private. Only public repositories can be scanned here.');
  const ref = target.ref || meta.default_branch;
  const commit = await gh(win, `/repos/${meta.owner.login}/${meta.name}/commits/${encodeURIComponent(ref)}`);
  const r = { host: 'github', owner: meta.owner.login, repo: meta.name, sha: commit.sha, ref, archived: Boolean(meta.archived), pushedAt: String(commit.commit?.committer?.date || meta.pushed_at || '').slice(0, 10) };
  const tree = await gh(win, `/repos/${r.owner}/${r.repo}/git/trees/${commit.sha}?recursive=1`);
  const pick = pickFiles(tree.tree || []);
  return { r, pick, truncated: Boolean(tree.truncated) || (tree.tree || []).length > LIMITS.entries, read: (p) => raw(win, r, p), concurrency: 12 };
}
