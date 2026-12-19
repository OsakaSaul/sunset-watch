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

// "https://github.com/o/r", "github.com/o/r/tree/dev", "o/r", "git@github.com:o/r.git" -> { owner, repo, ref } or null
export function parseRepoUrl(input) {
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
  return { owner, repo, ref };
}

export const blobUrl = (r, path, line) => `https://github.com/${r.owner}/${r.repo}/blob/${r.sha}/${path.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`;

// Which files of the tree are read, and why the others are not. Pure (tested).
export function pickFiles(tree) {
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
    if (code.length >= LIMITS.codeFiles || bytes + (t.size || 0) > LIMITS.totalBytes) { skipped.over += 1; continue; }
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

// -> { owner, repo, sha, ref, archived, pushedAt, truncated, manifests: [{path, text}], code: [{path, text}], skipped, failed }
export async function readRepo(win, target, onStatus = () => {}) {
  onStatus(`Reading ${target.owner}/${target.repo} on GitHub...`);
  const meta = await gh(win, `/repos/${target.owner}/${target.repo}`);
  if (meta.private) throw new Error('That repository is private. Only public repositories can be scanned here.');
  const ref = target.ref || meta.default_branch;
  const commit = await gh(win, `/repos/${meta.owner.login}/${meta.name}/commits/${encodeURIComponent(ref)}`);
  const r = { owner: meta.owner.login, repo: meta.name, sha: commit.sha, ref, archived: Boolean(meta.archived), pushedAt: String(commit.commit?.committer?.date || meta.pushed_at || '').slice(0, 10) };
  const tree = await gh(win, `/repos/${r.owner}/${r.repo}/git/trees/${commit.sha}?recursive=1`);
  const pick = pickFiles(tree.tree || []);
  const jobs = [...pick.manifests.map((t) => ({ t, kind: 'manifests' })), ...pick.code.map((t) => ({ t, kind: 'code' }))];
  const out = { ...r, truncated: Boolean(tree.truncated) || (tree.tree || []).length > LIMITS.entries, manifests: [], code: [], skipped: pick.skipped, failed: 0, files: jobs.length };
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const j = jobs.shift();
      const text = await raw(win, r, j.t.path);
      if (text === null) out.failed += 1; else out[j.kind].push({ path: j.t.path, text });
      done += 1;
      if (done % 20 === 0 || done === out.files) onStatus(`Read ${done} of ${out.files} files from ${r.owner}/${r.repo}...`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  out.manifests.sort((a, b) => a.path.localeCompare(b.path));
  out.code.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}
