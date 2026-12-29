// Scriptsold Scan v0.5.0 (row 6046, 2026-12-20): a PUBLIC Bitbucket Cloud repository (bitbucket.org/workspace/repo) or Azure
// DevOps repository (dev.azure.com/org/project/_git/repo) too. Azure DevOps is read in the browser through its API (it allows
// any site; no sizes in its file list, so it is read like GitLab). Bitbucket allows only about 60 API requests an hour
// without sign-in and its archive cannot be read by another site, so its archive is read by our Worker
// (/scan/api/repo-files, src/api/repo-files.js): in memory, not stored, public repositories only.
// Scriptsold Scan v0.4.0 (row 6032, 2026-12-20): a PUBLIC GitLab project (gitlab.com, groups and subgroups) is read the same way,
// through GitLab's API (it allows any site; its /-/raw/ pages do not), so nothing passes through our server either. GitLab's
// file list has no sizes: fewer files are read (GITLAB_CODE_FILES) and each file's size is checked once it arrives.
// Scriptsold Scan v0.3.0 (row 5894, 2026-12-19): read a PUBLIC GitHub repository in this page. The browser asks GitHub
// directly (api.github.com for the file list, raw.githubusercontent.com for the files); nothing of the repository passes
// through our server. Only package names and versions found in its dependency files go to /scan/api/check and
// /scan/api/vulns, as for a pasted file. Three GitHub API calls per scan (GitHub allows 60 an hour per network address
// without sign-in); the files themselves come from raw.githubusercontent.com, which that limit does not count.
import { kindOf } from './manifests.js';

// Row 7124: entries 20000 (GitHub sends its whole list in one answer, so a longer look costs nothing); GitLab pages it, 100 at a time.
export const GITLAB_ENTRIES = 5000;
export const LIMITS = { entries: 20000, codeFiles: 800, codeBytes: 300 * 1024, manifests: 40, manifestBytes: 5 * 1024 * 1024, totalBytes: 50 * 1024 * 1024 };
const CODE_EXT = /\.(m?[jt]sx?|cjs|cts|mts|py|ipynb|sh|bash|zsh|rb|php|go|java|kt|kts|cs|swift|rs|scala|ex|exs|pl|r|lua|dart|vue|svelte|astro|html?|ya?ml|tf|ini|cfg|conf|toml|properties)$/i;   // no .md or .txt: a README that names an API is not a call to it
// Row 7307: settings files that name a model. Never a real .env: it holds secrets and does not belong in a repository.
export const SETTINGS_FILE = /(^|\.)env\.(example|sample|template|dist|defaults?)$|^(Dockerfile|Containerfile)(\.[\w-]+)?$|\.dockerfile$/i;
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

// ---- Row 6046: Bitbucket Cloud and Azure DevOps addresses ----
export const BB_HOST = /^(git@bitbucket\.org:|(https?:\/\/)?([^@/\s]+@)?(www\.)?bitbucket\.org\/)/i;
const BB_SEG = /^[A-Za-z0-9_.-]{1,100}$/;
// "https://bitbucket.org/ws/repo", "bitbucket.org/ws/repo/src/dev/", "git@bitbucket.org:ws/repo.git", "https://me@bitbucket.org/ws/repo.git"
//   -> { host: 'bitbucket', path: 'ws/repo', owner: 'ws', repo: 'repo', ref } or null
export function parseBitbucketUrl(input) {
  const s = String(input || '').trim();
  if (!BB_HOST.test(s)) return null;
  const [path] = s.replace(BB_HOST, '').split(/[?#]/);
  const parts = path.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!BB_SEG.test(owner) || !BB_SEG.test(repo) || owner.startsWith('.') || repo.startsWith('.')) return null;
  const ref = (parts[2] === 'src' || parts[2] === 'branch') && parts[3] ? decodeURIComponent(parts[3]) : null;
  return { host: 'bitbucket', path: `${owner}/${repo}`, owner, repo, ref: ref && /^[A-Za-z0-9_./-]{1,200}$/.test(ref) ? ref : null };
}

export const AZ_HOST = /^(git@ssh\.dev\.azure\.com:v3\/|(https?:\/\/)?([^@/\s]+@)?dev\.azure\.com\/|(https?:\/\/)?([^@/\s]+@)?[a-z0-9-]+\.visualstudio\.com\/)/i;
const AZ_ORG = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;
const AZ_NAME = /^[A-Za-z0-9_()][A-Za-z0-9 _.()-]{0,63}$/;
const dc = (x) => { try { return decodeURIComponent(x); } catch { return null; } };
// "https://dev.azure.com/org/project/_git/repo", "?version=GBdev", "dev.azure.com/org/_git/repo" (repo named like its project),
// "https://org.visualstudio.com/project/_git/repo", "git@ssh.dev.azure.com:v3/org/project/repo"
//   -> { host: 'azure', org, project, repo, owner: org, path: 'org/project/repo', ref } or null
export function parseAzureUrl(input) {
  const s = String(input || '').trim();
  if (!AZ_HOST.test(s)) return null;
  const vs = /^(https?:\/\/)?([^@/\s]+@)?([a-z0-9-]+)\.visualstudio\.com\//i.exec(s);
  const ssh = /^git@ssh\.dev\.azure\.com:v3\//i.test(s);
  const [path, query = ''] = s.replace(AZ_HOST, '').split('?');
  let parts = path.split('#')[0].split('/').filter(Boolean).map(dc);
  if (parts.includes(null)) return null;
  if (vs) parts = [vs[3], ...parts.filter((x, i) => !(i === 0 && /^DefaultCollection$/i.test(x)))];
  let org; let project; let repo;
  if (ssh) [org, project, repo] = parts;
  else {
    const g = parts.indexOf('_git');
    if (g < 1 || !parts[g + 1]) return null;
    org = parts[0];
    project = g >= 2 ? parts[1] : parts[g + 1];
    repo = parts[g + 1];
  }
  repo = String(repo || '').replace(/\.git$/i, '');
  if (!AZ_ORG.test(org || '') || !AZ_NAME.test(project || '') || !AZ_NAME.test(repo)) return null;
  const v = new URLSearchParams(query).get('version');
  const ref = v && /^GB.{1,200}$/.test(v) && /^[A-Za-z0-9_./-]+$/.test(v.slice(2)) ? v.slice(2) : null;
  return { host: 'azure', org, project, repo, owner: org, path: `${org}/${project}/${repo}`, ref };
}

// "https://github.com/o/r", "github.com/o/r/tree/dev", "o/r", "git@github.com:o/r.git" -> { host: 'github', owner, repo, ref };
// a gitlab.com, bitbucket.org or Azure DevOps address -> its own parser; anything else -> null
export function parseRepoUrl(input) {
  // A gitlab.com address is GitLab's or nothing (never read as a GitHub owner/repo); the same for the other hosts
  if (/^(git@gitlab\.com:|(https?:\/\/)?(www\.)?gitlab\.com\/)/i.test(String(input || '').trim())) return parseGitLabUrl(input);
  if (BB_HOST.test(String(input || '').trim())) return parseBitbucketUrl(input);
  if (AZ_HOST.test(String(input || '').trim())) return parseAzureUrl(input);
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
const E = encodeURIComponent;
export const HOST_NAMES = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', azure: 'Azure DevOps' };
export const hostName = (r) => HOST_NAMES[r && r.host] || 'GitHub';
// "owner/repo", "group/sub/project", "workspace/repo" or "org/project/repo": how the scanned repository is named on the page
export const repoLabel = (r) => (r.host && r.host !== 'github' ? r.path : `${r.owner}/${r.repo}`);
// An Azure DevOps repository's web address (row 6046)
export const azureWeb = (r) => `https://dev.azure.com/${E(r.org)}/${E(r.project)}/_git/${E(r.repo)}`;
export function blobUrl(r, path, line) {
  if (isGitLab(r)) return `https://gitlab.com/${r.path}/-/blob/${r.sha}/${encPath(path)}${line ? `#L${line}` : ''}`;
  if (r.host === 'bitbucket') return `https://bitbucket.org/${r.path}/src/${r.sha}/${encPath(path)}${line ? `#lines-${line}` : ''}`;
  if (r.host === 'azure') return `${azureWeb(r)}?path=${E(`/${path}`)}&version=GC${r.sha}${line ? `&line=${line}&lineEnd=${line + 1}&lineStartColumn=1&lineEndColumn=1&lineStyle=plain` : ''}&_a=contents`;
  return `https://github.com/${r.owner}/${r.repo}/blob/${r.sha}/${encPath(path)}${line ? `#L${line}` : ''}`;
}
export function treeUrl(r) {
  if (isGitLab(r)) return `https://gitlab.com/${r.path}/-/tree/${r.sha}`;
  if (r.host === 'bitbucket') return `https://bitbucket.org/${r.path}/src/${r.sha}/`;
  if (r.host === 'azure') return `${azureWeb(r)}?version=GC${r.sha}`;
  return `https://github.com/${r.owner}/${r.repo}/tree/${r.sha}`;
}
// What a saved project stores as its target (src/lib/repo-host.js parseRepoTarget reads them all):
// "owner/repo" (GitHub), "gitlab.com/<path>", "bitbucket.org/<ws>/<repo>", "dev.azure.com/<org>/<project>/_git/<repo>"
export function projectTarget(r) {
  if (isGitLab(r)) return `gitlab.com/${r.path}`;
  if (r.host === 'bitbucket') return `bitbucket.org/${r.path}`;
  if (r.host === 'azure') return `dev.azure.com/${E(r.org)}/${E(r.project)}/_git/${E(r.repo)}`;
  return `${r.owner}/${r.repo}`;
}
// The share link that runs the scan again: /repo/<owner>/<repo> for GitHub, /scan/?repo=<target> for the other hosts
export const shareUrl = (r) => (r.host && r.host !== 'github' ? `/scan/?repo=${E(projectTarget(r))}` : `/repo/${r.owner}/${r.repo}`);

// Row 7124: when a repository holds more code files than one scan reads, the files most likely to call an outside service
// come first: a vendor in the path, then the words such files usually carry; tests, samples and generated code come last.
// It was the first ones by name, so a call in pkg/tools/web_search.go or .../Search/Google/SearchClient.cs was never read.
const VENDOR_PATH = /google|bing|openai|anthropic|claude|gemini|gpt|cohere|mistral|aws|amazon|azure|twitter|facebook|instagram|linkedin|pinterest|youtube|clearbit|crunchbase|proxycurl|fullcontact|lusha|stripe|paypal|shopify|slack|twilio|sendgrid|mailchimp|hubspot|salesforce|firebase|heroku|yahoo|alexa/i;
const OUTSIDE_PATH = /search|client|api|provider|integration|connector|adapter|gateway|webhook|http|fetch|sdk|external|remote|service|llm|model|analytics|tracking|enrich|scrap|crawl/i;
const ASIDE_PATH = /(^|[/._-])(tests?|specs?|__tests__|__mocks__|mocks?|fixtures?|testdata|e2e|examples?|samples?|demos?|benchmarks?|docs?|generated|migrations?|locales?|i18n|translations?)([/._-]|$)|\.(g|designer|pb|generated)\.[a-z]+$/i;
const TESTS_NAME = /[a-z0-9]Tests?[./]/;   // FooTests.cs, FooTest/; capital T, so not "latest/"
// Somebody else's code kept inside the repository: a libraries folder, or a folder named with a full version (awsphpsdk_3_356_37).
const LIBRARY_PATH = /(^|\/)(librar(y|ies)|libs|externals?|3rdparty)\/|[-_]v?\d+([._]\d+)+\//i;
export function readRank(path) {
  if (LIBRARY_PATH.test(path)) return 4;
  if (ASIDE_PATH.test(path) || TESTS_NAME.test(path)) return 3;
  const near = path.split('/').slice(-3).join('/');   // the file and its two folders: the project's own name does not count
  return VENDOR_PATH.test(near) ? 0 : OUTSIDE_PATH.test(near) ? 1 : 2;
}

// Which files of the tree are read, and why the others are not. Pure (tested).
export function pickFiles(tree, { codeFiles = LIMITS.codeFiles, totalBytes = LIMITS.totalBytes, settings = false } = {}) {
  const manifests = [];
  const code = [];
  let found = [];
  const json = [];
  const locks = [];   // row 6848: which package tool the repository uses, from names alone (pnpm and Bun lock files are not read)
  const skipped = { big: 0, vendored: 0, over: 0 };
  let bytes = 0;
  for (const t of tree.slice(0, LIMITS.entries)) {
    if (t.type !== 'blob' || typeof t.path !== 'string') continue;
    const base = t.path.split('/').pop();
    if (SKIP_DIR.test(t.path)) { if (kindOf(base, '') || CODE_EXT.test(base)) skipped.vendored += 1; continue; }
    if (/^(pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|package-lock\.json)$/.test(base) && locks.length < 50) locks.push(t.path);
    if (kindOf(base, '')) {
      if ((t.size || 0) > LIMITS.manifestBytes) { skipped.big += 1; continue; }
      if (manifests.length >= LIMITS.manifests) { skipped.over += 1; continue; }
      manifests.push(t);
      bytes += t.size || 0;
      continue;
    }
    // Row 6228: a JSON file (config, n8n workflow) is read too, after the code and only in the room code leaves; the Scan
    // page matches it for AI model ids only.
    if (/\.json$/i.test(base) && !SKIP_FILE.test(base)) { if ((t.size || 0) <= LIMITS.codeBytes) json.push(t); continue; }
    if (!(CODE_EXT.test(base) || (settings && SETTINGS_FILE.test(base))) || SKIP_FILE.test(base)) continue;
    if ((t.size || 0) > LIMITS.codeBytes) { skipped.big += 1; continue; }
    found.push(t);
  }
  if (found.length > codeFiles) {   // row 7124
    const all = found.map((t, i) => ({ t, i, r: readRank(t.path) })).sort((a, b) => a.r - b.r || a.i - b.i);
    // Names are a hint, no proof: at least a quarter of the room is for the ordinary files, in the order of the list.
    const likely = all.filter((x) => x.r < 2);
    const room = Math.max(codeFiles - all.filter((x) => x.r === 2).length, Math.ceil(codeFiles * 0.75));
    found = [...likely.slice(0, room), ...all.filter((x) => x.r === 2), ...likely.slice(room), ...all.filter((x) => x.r > 2)].map((x) => x.t);
  }
  for (const t of found) {
    if (code.length >= codeFiles || bytes + (t.size || 0) > totalBytes) { skipped.over += 1; continue; }
    code.push(t);
    bytes += t.size || 0;
  }
  for (const t of json) {
    if (code.length >= codeFiles || bytes + (t.size || 0) > totalBytes) break;
    code.push(t);
    bytes += t.size || 0;
  }
  return { manifests, code, skipped, bytes, locks };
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
// The whole file list, 100 entries a page (keyset pages), up to GITLAB_ENTRIES.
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
    if (out.length >= GITLAB_ENTRIES) { more = Boolean(url); url = null; }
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
async function readGitLab(win, target, onStatus, opts) {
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
  const pick = pickFiles(tree, { ...opts, codeFiles: GITLAB_CODE_FILES });
  return { r, pick, truncated, read: (p) => glRaw(win, id, r.sha, p), concurrency: 8 };
}

// ---- Azure DevOps (row 6046): its REST API allows any site and needs no sign-in for a public project ----
// Its file list has no sizes (read like GitLab: AZURE_CODE_FILES, sizes checked once read). Without sign-in Azure DevOps
// slows a client down with 429 and Retry-After: one wait, then a sentence. A project that is not public answers with a
// redirect to its sign-in page: not followed (redirect: 'manual'), it reads as "not public".
export const AZURE_CODE_FILES = 350;
const AZ_API = '7.1';
const azBase = (t) => `https://dev.azure.com/${E(t.org)}/${E(t.project)}/_apis/git/repositories/${E(t.repo)}`;
// accept: a file's content needs "application/octet-stream"; with "application/json" Azure DevOps answers its metadata
async function azFetch(win, url, retried = false, accept = 'application/json') {
  let res;
  try {
    res = await win.fetch(url, { headers: { accept }, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual' });
  } catch {
    throw new Error('Azure DevOps could not be reached. Check your connection and try again.');
  }
  if (res.status === 429 && !retried) {
    const wait = Math.min(20, Math.max(1, Number(res.headers.get('retry-after')) || 10));
    await sleep(win, wait * 1000);
    return azFetch(win, url, true, accept);
  }
  return res;
}
async function az(win, url) {
  const res = await azFetch(win, url);
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) || [401, 403, 404].includes(res.status)) throw new Error('No public repository at that address on Azure DevOps. Private repositories cannot be scanned here.');
  if (res.status === 429) throw new Error('Azure DevOps is slowing down requests from your network. Try again in a few minutes.');
  if (!res.ok) throw new Error('Azure DevOps did not answer. Try again in a minute.');
  return res.json();
}
async function azRaw(win, t, sha, path) {
  try {
    const res = await azFetch(win, `${azBase(t)}/items?path=${E(`/${path}`)}&versionDescriptor.version=${sha}&versionDescriptor.versionType=commit&%24format=octetStream&api-version=${AZ_API}`, false, 'application/octet-stream');
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
async function readAzure(win, target, onStatus, opts) {
  onStatus(`Reading ${target.path} on Azure DevOps...`);
  const meta = await az(win, `${azBase(target)}?api-version=${AZ_API}`);
  if (meta.project && meta.project.visibility && meta.project.visibility !== 'public') throw new Error('That repository is not public. Only public repositories can be scanned here.');
  if (meta.isDisabled) throw new Error('That repository is disabled by its owner.');
  if (!meta.defaultBranch && !target.ref) throw new Error('That repository has no code yet.');
  const ref = target.ref || String(meta.defaultBranch).replace(/^refs\/heads\//, '');
  const commits = await az(win, `${azBase(target)}/commits?searchCriteria.itemVersion.version=${E(ref)}&searchCriteria.itemVersion.versionType=branch&searchCriteria.$top=1&api-version=${AZ_API}`);
  const c = (commits.value || [])[0];
  if (!c) throw new Error('That repository has no code yet.');
  const t = { ...target, project: meta.project?.name || target.project, repo: meta.name || target.repo };
  const r = { host: 'azure', org: t.org, project: t.project, repo: t.repo, owner: t.org, path: `${t.org}/${t.project}/${t.repo}`, sha: c.commitId, ref, archived: false, pushedAt: String(c.committer?.date || '').slice(0, 10) };
  const list = await az(win, `${azBase(t)}/items?scopePath=%2F&recursionLevel=Full&versionDescriptor.version=${c.commitId}&versionDescriptor.versionType=commit&api-version=${AZ_API}`);
  const tree = (list.value || []).filter((x) => x.gitObjectType === 'blob' && typeof x.path === 'string').map((x) => ({ type: 'blob', path: x.path.replace(/^\//, '') }));
  const pick = pickFiles(tree, { ...opts, codeFiles: AZURE_CODE_FILES });
  return { r, pick, truncated: tree.length > LIMITS.entries, read: (p) => azRaw(win, t, c.commitId, p), concurrency: 6 };
}

// ---- Bitbucket (row 6046): read by our Worker from Bitbucket's archive (see the top of this file) ----
async function readBitbucket(win, target) {
  let res;
  try {
    res = await win.fetch(`/scan/api/repo-files?repo=${E(projectTarget(target))}${target.ref ? `&ref=${E(target.ref)}` : ''}`, { headers: { accept: 'application/json' }, credentials: 'omit' });
  } catch {
    throw new Error('Scriptsold could not be reached. Check your connection and try again.');
  }
  let j = null;
  try { j = await res.json(); } catch { j = null; }
  if (!res.ok || !j || !j.sha) throw new Error((j && j.error) || 'Bitbucket did not answer. Try again in a minute.');
  return { ...j, failed: 0, files: j.manifests.length + j.code.length };
}

// -> { host, owner, repo, path?, sha, ref, archived, pushedAt, truncated, manifests: [{path, text}], code: [{path, text}], skipped, failed }
// opts.settings: also .env.example files and Dockerfiles (not on Bitbucket, which our Worker reads)
export async function readRepo(win, target, onStatus = () => {}, opts = {}) {
  if (target.host === 'bitbucket') { onStatus(`Reading ${target.path} on Bitbucket (through scriptsold.com; nothing is kept)...`); return readBitbucket(win, target); }
  const src = target.host === 'gitlab' ? await readGitLab(win, target, onStatus, opts) : target.host === 'azure' ? await readAzure(win, target, onStatus, opts) : await readGitHub(win, target, onStatus, opts);
  const { r, pick } = src;
  const jobs = [...pick.manifests.map((t) => ({ t, kind: 'manifests' })), ...pick.code.map((t) => ({ t, kind: 'code' }))];
  const out = { ...r, truncated: src.truncated, manifests: [], code: [], skipped: pick.skipped, locks: pick.locks || [], failed: 0, files: jobs.length };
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

async function readGitHub(win, target, onStatus, opts) {
  onStatus(`Reading ${target.owner}/${target.repo} on GitHub...`);
  const meta = await gh(win, `/repos/${target.owner}/${target.repo}`);
  if (meta.private) throw new Error('That repository is private. Only public repositories can be scanned here.');
  const ref = target.ref || meta.default_branch;
  const commit = await gh(win, `/repos/${meta.owner.login}/${meta.name}/commits/${encodeURIComponent(ref)}`);
  const r = { host: 'github', owner: meta.owner.login, repo: meta.name, sha: commit.sha, ref, archived: Boolean(meta.archived), pushedAt: String(commit.commit?.committer?.date || meta.pushed_at || '').slice(0, 10) };
  const tree = await gh(win, `/repos/${r.owner}/${r.repo}/git/trees/${commit.sha}?recursive=1`);
  const pick = pickFiles(tree.tree || [], opts);
  return { r, pick, truncated: Boolean(tree.truncated) || (tree.tree || []).length > LIMITS.entries, read: (p) => raw(win, r, p), concurrency: 12 };
}
