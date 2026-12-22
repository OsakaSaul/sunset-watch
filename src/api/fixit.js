// Fix-it pull requests (cc_tasks row 5965, plan Phase 4A). DORMANT: off until the Worker var FIXIT_ENABLED is "1".
// Row 6045: it runs on the one Scriptsold GitHub App (src/lib/github-setup.js fixitEnv; its events come in on
// /github/webhook). Separate FIXIT_APP_* secrets and /github/fixit/webhook are used only if a second App is ever made.
// Until it is on, the webhook answers 503 and the projects page shows no Fix-it button. docs/fixit.md.
//
// Two keys, both from the repository's owner, before anything is written:
//   1. "Enable Fix-it" on scriptsold.com/projects for that repository (projects.fixit_enabled, signed in);
//   2. the Scriptsold App installed on that repository on GitHub with its write permissions accepted (contents write,
//      pull requests write; Fix-it's tokens only, the check's tokens stay read-only).
// Then, on a push to the default branch, the changed code files are read in memory; a call to a dead API that the rewrite
// engine can replace in full becomes ONE pull request (src/lib/fixit.js, src/lib/fixit-github.js). One open Scriptsold
// pull request per repository; a closed one is never reopened and its branch is deleted. Code is never stored.
import { appJwt, verifySignature, githubClient } from '../lib/github-app.js';
import { apiError, json } from '../lib/http.js';
import { planFix, prText } from '../lib/fixit.js';
import { fixitConfigured, fixitToken, guardWrite, onPrClosed, openFixPr } from '../lib/fixit-github.js';
import { BRANCH_PREFIX } from '../lib/fixit.js';
import { limitsOf, planOfId } from '../lib/plan.js';
import { impactFromFiles } from '../lib/upgrade-impact.js';   // row 6257
import { findPins, lineOf, planPackageUpgrade, planRunnerUpgrade, planRuntimeUpgrade, upgradePrText, candidates, pickPackageTarget, LOCK_FILES, withoutWorkflowFiles } from '../lib/fixit-upgrade.js';
import { repairStep } from '../lib/fixit-repair.js';
import { cycleFor, notesLink, runtimeStatus } from './scan-check.js';
import { upgradeLine } from '../lib/successor.js';
import { detect } from '../../public/scan/engine/detect.js';
import { fileRole, MAX_FILE_BYTES } from '../../cli/core.js';

export const MAX_BODY = 5 * 1024 * 1024;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_PATH = /^[^\0]{1,400}$/;
const MAX_READ = 10;

export const installLink = (env) => `https://github.com/apps/${env.FIXIT_APP_SLUG}/installations/new`;

/** Is Fix-it turned on for this repository by a signed-in owner on scriptsold.com/projects? */
export async function repoEnabled(db, full) {
  const row = await db.prepare("SELECT id FROM projects WHERE kind = 'repo' AND fixit_enabled = 1 AND lower(target) = lower(?) LIMIT 1").bind(full).first();
  return Boolean(row);
}

// The webhook event -> a job, or null.
export function fixitJobFor(event, b) {
  if (!b || !b.repository || !b.installation) return null;
  const full = String(b.repository.full_name || '');
  const installation = Number(b.installation.id);
  if (!REPO_RE.test(full) || !Number.isFinite(installation)) return null;
  const job = fixitJobKind(event, b, full, installation);
  return job && b.repository.private === true ? { ...job, private: true } : job;
}

function fixitJobKind(event, b, full, installation) {
  if (event === 'pull_request' && b.action === 'closed' && b.pull_request) return { kind: 'closed', full, installation, pr: b.pull_request };
  // Row 6041: the checks of a Fix-it branch finished: one step of the repair loop.
  if (event === 'check_suite' && b.action === 'completed' && b.check_suite) {
    const branch = String(b.check_suite.head_branch || '');
    const sha = String(b.check_suite.head_sha || '');
    if (branch.startsWith(BRANCH_PREFIX) && /^[0-9a-f]{40}$/.test(sha)) return { kind: 'checks', full, installation, branch, sha };
    return null;
  }
  const base = String(b.repository.default_branch || '');
  if (event === 'push' && base && b.ref === `refs/heads/${base}` && !b.deleted && /^[0-9a-f]{40}$/.test(String(b.after || ''))) {
    const commits = Array.isArray(b.commits) ? b.commits : [];
    const removed = new Set(commits.flatMap((c) => c.removed || []));
    const files = [...new Set(commits.flatMap((c) => [...(c.added || []), ...(c.modified || [])]))].filter((f) => !removed.has(f));
    return { kind: 'push', full, installation, sha: String(b.after), files };
  }
  return null;
}

export async function fixitWebhook(ctx, request) {
  if (!fixitConfigured(ctx.env)) return apiError(503, 'Scriptsold Fix-it is not turned on.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return apiError(413, 'Too large.');
  const raw = await request.text();
  if (raw.length > MAX_BODY) return apiError(413, 'Too large.');
  if (!(await verifySignature(ctx.env.FIXIT_APP_WEBHOOK_SECRET, raw, request.headers.get('x-hub-signature-256')))) return apiError(401, 'The signature does not match.');
  const event = request.headers.get('x-github-event') || '';
  if (event === 'ping') return json({ ok: true, pong: true });
  let body;
  try { body = JSON.parse(raw); } catch { return apiError(400, 'Not JSON.'); }
  const job = fixitJobFor(event, body);
  if (!job) return json({ ok: true, ignored: true });
  ctx.waitUntil(runFixit(ctx, job).catch(() => {}));
  return json({ ok: true, queued: true }, 202);
}

/** Does any account that turned Fix-it on for this repository have a plan with Fix-it on private repositories? */
export async function privateAllowed(ctx, full) {
  const owners = (await ctx.db.prepare("SELECT DISTINCT subscriber_id FROM projects WHERE kind = 'repo' AND fixit_enabled = 1 AND lower(target) = lower(?)").bind(full).all()).results;
  for (const o of owners) if (limitsOf(await planOfId(ctx, o.subscriber_id)).privateFixit) return true;
  return false;
}

/** One webhook job. Never throws; returns what happened (for tests and the dry run). */
export async function runFixit(ctx, job) {
  if (!fixitConfigured(ctx.env)) return { ok: false, why: 'off' };
  // A closed pull request is cleaned up even after the owner turned Fix-it off.
  if (job.kind !== 'closed' && !(await repoEnabled(ctx.db, job.full))) return { ok: false, why: 'not enabled for this repository' };
  // Row 6169: Fix-it pull requests on a private repository come with Pro and Team (an owner who turned it on has one).
  if (job.kind !== 'closed' && job.private && !(await privateAllowed(ctx, job.full))) return { ok: false, why: 'private repository needs Pro or Team' };
  const gh = githubClient(ctx, { max: 90 });   // row 6041: upgrade plans read a few more files
  const token = await fixitToken(ctx, gh, job.installation);
  if (!token) return { ok: false, why: 'no write token' };
  if (job.kind === 'closed') return { ok: true, ...(await onPrClosed(ctx, gh, token, job)) };
  if (job.kind === 'checks') return { ok: true, ...(await runRepair(ctx, gh, token, job)), requests: gh.used };

  const paths = job.files.filter((p) => SAFE_PATH.test(p) && fileRole(p) === 'code').slice(0, MAX_READ);
  const files = [];
  for (const p of paths) {
    const r = await gh.call('GET', `/repos/${job.full}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${job.sha}`, { token, accept: 'application/vnd.github.raw+json', raw: true });
    if (r.status === 200 && typeof r.text === 'string' && r.text.length <= MAX_FILE_BYTES && !r.text.slice(0, 8000).includes('\u0000')) files.push({ path: p, text: r.text });
  }
  // The APIs found, ended ones first; the first one the engine can rewrite becomes the pull request.
  const registry = ctx.registry;
  const order = { ended: 0, scheduled: 1, moved: 2 };
  const found = new Map();
  for (const f of files) {
    let hits = [];
    try { hits = detect(f.text, registry); } catch { hits = []; }
    for (const h of hits) { if (!found.has(h.apiId)) found.set(h.apiId, []); if (!found.get(h.apiId).includes(f)) found.get(h.apiId).push(f); }
  }
  const apis = [...found.keys()].sort((a, b) => (order[registry.apis.find((x) => x.id === a)?.status] ?? 9) - (order[registry.apis.find((x) => x.id === b)?.status] ?? 9));
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  for (const apiId of apis) {
    const plan = planFix(found.get(apiId), apiId, { registry });
    if (!plan) continue;
    const { title, body } = prText(plan, { todayIso });
    const r = await openFixPr(ctx, gh, token, { full: job.full, plan, title, body });
    return { ok: r.opened, api: apiId, ...r, requests: gh.used };
  }
  // Row 6041: no dead-API pull request: an end-of-life runtime, a retired runner image or one old package.
  const up = await runUpgrades(ctx, gh, token, job, todayIso);
  if (up) return { ...up, requests: gh.used };
  return { ok: true, why: apis.length ? 'no call the engine can rewrite in full' : 'no dead API in the changed files, and nothing to upgrade', requests: gh.used };
}

// ── Row 6041: upgrade pull requests and the repair loop ────────────────────────────────────────────────────────────
const PIN_FILE = (p) => /^(\.nvmrc|\.node-version|\.python-version|package\.json|pyproject\.toml|requirements[^/]*\.txt)$/.test(p) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p) || /(^|\/)(Dockerfile|[^/]+\.dockerfile|Dockerfile\.[^/]+)$/i.test(p) && !/node_modules|vendor\//.test(p);
const CODE_FILE = { python: (p) => /\.py$/.test(p) && !/(^|\/)(\.?venv|site-packages|node_modules|build|dist)\//.test(p), nodejs: (p) => /\.(c|m)?js$/.test(p) && !/(^|\/)(node_modules|dist|build|vendor)\//.test(p) && !/\.min\.js$/.test(p) };
const raw = (gh, token, full, path, ref) => gh.call('GET', `/repos/${full}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`, { token, accept: 'application/vnd.github.raw+json', raw: true });

async function readFiles(gh, token, full, paths, ref) {
  const out = [];
  for (const p of paths) {
    const r = await raw(gh, token, full, p, ref);
    if (r.status === 200 && typeof r.text === 'string' && r.text.length <= MAX_FILE_BYTES && !r.text.slice(0, 8000).includes('\u0000')) out.push({ path: p, text: r.text });
  }
  return out;
}

/** The upgrade plans for a repository at a commit, best first. Reads only. -> { plans, paths } */
export async function upgradePlans(ctx, gh, token, full, sha, todayIso) {
  const tree = await gh.call('GET', `/repos/${full}/git/trees/${sha}?recursive=1`, { token });
  const paths = (tree.data?.tree || []).filter((t) => t.type === 'blob').map((t) => t.path);
  const pinPaths = paths.filter(PIN_FILE).slice(0, 14);
  const pinFiles = await readFiles(gh, token, full, pinPaths, sha);
  const plans = [];
  for (const product of ['nodejs', 'python']) {
    const pins = findPins(pinFiles, product);
    if (!pins.length) continue;
    const lines = [...new Set(pins.map((p) => lineOf(product, p.version)).filter(Boolean))];
    if (!lines.length) continue;
    const cy = await gh.fetch(`https://endoflife.date/api/${product}.json`, { headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!Array.isArray(cy)) continue;
    // The oldest pinned line decides: it is the one that has to move.
    const oldest = lines.sort((a, b) => (Number(a.split('.')[0]) - Number(b.split('.')[0])) || (Number(a.split('.')[1] || 0) - Number(b.split('.')[1] || 0)))[0];
    const st = runtimeStatus(cy, oldest, todayIso, product);
    if (st.status !== 'ended') continue;
    const target = upgradeLine(cy, cycleFor(cy, oldest), todayIso);
    if (!target) continue;
    const codePaths = paths.filter(CODE_FILE[product]).slice(0, 20);
    const codeFiles = await readFiles(gh, token, full, codePaths, sha);
    const plan = planRuntimeUpgrade(pinFiles, codeFiles, { product, version: oldest, status: st.status, eol: st.eol, source: st.url, target: target.cycle, targetEol: target.eol });
    // Row 6257: the upgrade check's answer for the code files read, in the pull request text
    if (plan) plan.impact = impactFromFiles({ eco: 'runtime', name: product, from: oldest, to: target.cycle }, codeFiles, `Fix-it read ${codeFiles.length} of the repository's code files (at most 20); the upgrade check at https://scriptsold.com/scan/upgrade/ reads all of them.`);
    if (plan) plans.push(plan);
  }
  const runner = planRunnerUpgrade(pinFiles, todayIso);
  if (runner) plans.push(runner);
  return { plans, paths, pinFiles };
}

/** A package to move: a deprecated one first, then a major behind; its target checked on OSV.dev. -> plan | null */
export async function packagePlan(ctx, gh, pinFiles, paths, todayIso, src = null) {   // src { token, full, sha }: row 6257
  if (paths.some((p) => LOCK_FILES.includes(p.split('/').pop().toLowerCase()))) return null;
  const pkgFile = pinFiles.find((f) => f.path === 'package.json');
  const reqFile = pinFiles.find((f) => /^requirements[^/]*\.txt$/.test(f.path));
  const wanted = [];
  try { if (pkgFile) { const j = JSON.parse(pkgFile.text); for (const [n, v] of Object.entries({ ...(j.dependencies || {}), ...(j.devDependencies || {}) })) { const m = /^[\^~]?(\d+\.\d+\.\d+)$/.exec(String(v)); if (m) wanted.push({ eco: 'npm', name: n, version: m[1] }); } } } catch { /* not JSON */ }
  if (reqFile) for (const l of reqFile.text.split('\n')) { const m = /^\s*([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?\s*==\s*(\d+\.\d+\.\d+)\s*(?:#.*)?$/.exec(l); if (m) wanted.push({ eco: 'pypi', name: m[1], version: m[2] }); }
  for (const p of wanted.slice(0, 6)) {
    const reg = p.eco === 'npm' ? `https://registry.npmjs.org/${encodeURIComponent(p.name)}` : `https://pypi.org/pypi/${encodeURIComponent(p.name)}/json`;
    const data = await gh.fetch(reg, { headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!data) continue;
    const versions = p.eco === 'npm' ? Object.keys(data.versions || {}) : Object.keys(data.releases || {}).filter((v) => (data.releases[v] || []).length && !(data.releases[v] || []).every((f) => f.yanked));
    const deprecated = new Set(p.eco === 'npm' ? Object.entries(data.versions || {}).filter(([, v]) => v.deprecated).map(([k]) => k) : []);
    const curDeprecated = deprecated.has(p.version);
    const major = (v) => Number(String(v).split('.')[0]);
    const top = Math.max(...versions.map(major).filter(Number.isFinite));
    if (!curDeprecated && !(top > major(p.version))) continue;
    const vulnerable = new Set();
    for (const v of candidates(versions, p.version, 4)) {
      const q = await gh.fetch('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: v, package: { name: p.name, ecosystem: p.eco === 'npm' ? 'npm' : 'PyPI' } }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (q === null) break;   // OSV.dev did not answer: no unchecked version is picked
      if ((q.vulns || []).length) vulnerable.add(v); else { break; }
    }
    const t = pickPackageTarget(versions, { current: p.version, deprecated, vulnerable });
    if (!t) continue;
    const repo = p.eco === 'npm' ? (typeof data.repository === 'string' ? data.repository : data.repository?.url) : Object.values(data.info?.project_urls || {}).find((u) => /github\.com/.test(String(u)));
    const plan = planPackageUpgrade([pkgFile, reqFile].filter(Boolean), paths, { ...p, target: t.version, status: curDeprecated ? 'deprecated' : 'behind', why: curDeprecated ? String(data.versions?.[p.version]?.deprecated || '').slice(0, 300) : `the newest major line is ${top}`, url: p.eco === 'npm' ? `https://www.npmjs.com/package/${p.name}` : `https://pypi.org/project/${p.name}/`, notes: notesLink(repo, data.info?.project_urls) });
    if (plan && !plan.refused) {
      // Row 6257: the code files that may use the package (at most 20), for the upgrade check's answer in the text
      const codePaths = paths.filter(p.eco === 'npm' ? (x) => /\.(c|m)?[jt]sx?$/.test(x) && !/(^|\/)(node_modules|dist|build|vendor)\//.test(x) && !/\.min\.js$/.test(x) : CODE_FILE.python).slice(0, 20);
      const codeFiles = src ? await readFiles(gh, src.token, src.full, codePaths, src.sha).catch(() => []) : [];
      plan.impact = impactFromFiles({ eco: p.eco, name: p.name, from: p.version, to: t.version }, codeFiles, `Fix-it read ${codeFiles.length} of the repository's code files (at most 20); the upgrade check at https://scriptsold.com/scan/upgrade/ reads all of them.`);
      return plan;
    }
  }
  return null;
}

async function runUpgrades(ctx, gh, token, job, todayIso) {
  const { plans, paths, pinFiles } = await upgradePlans(ctx, gh, token, job.full, job.sha, todayIso);
  const pkg = plans.length ? null : await packagePlan(ctx, gh, pinFiles, paths, todayIso, { token, full: job.full, sha: job.sha });
  // Row 6056: workflow files are left to the owner (no Workflows permission), and when no pull request opens the last
  // reason is returned instead of "nothing to upgrade".
  let last = null;
  for (const raw of [...plans, ...(pkg ? [pkg] : [])]) {
    const plan = withoutWorkflowFiles(raw);
    if (!plan) { last = { ok: false, upgrade: raw.apiId, why: 'only workflow files would change, and Scriptsold does not ask for the Workflows permission' }; continue; }
    const { title, body } = upgradePrText(plan, { todayIso });
    const r = await openFixPr(ctx, gh, token, { full: job.full, plan, title, body });
    if (r.opened || r.why === 'a Scriptsold pull request is already open') return { ok: r.opened, upgrade: plan.apiId, ...r };
    last = { ok: false, upgrade: plan.apiId, ...r };
  }
  return last;
}

async function runRepair(ctx, gh, token, job) {
  const row = await ctx.db.prepare('SELECT number FROM fixit_prs WHERE repo = ? AND branch = ?').bind(job.full.toLowerCase(), job.branch).first();
  const repo = await gh.call('GET', `/repos/${job.full}`, { token });
  const base = String(repo.data?.default_branch || '');
  if (!base) return { state: 'none', why: 'repository not readable' };
  const pr = Number(row?.number) || null;
  const write = (method, path, b) => { guardWrite(method, path, b, { full: job.full, branch: job.branch, base, pr }); return gh.call(method, path, { token, body: b }); };
  return repairStep(ctx, gh, token, { full: job.full, branch: job.branch, sha: job.sha, write });
}

/**
 * Row 6010: a deprecation seen in a repository's live traffic (Runtime Watch) for a listed API. Finds, with the Fix-it
 * App's own token, up to MAX_READ code files on the default branch that name one of the API's hosts, and runs them through
 * the same pipeline as a push. Same two keys (Fix-it on for the repository, the App installed on it); reads only.
 */
export async function runtimeFixit(ctx, project, apiId, hosts) {
  if (!fixitConfigured(ctx.env)) return { ok: false, why: 'off' };
  const full = String(project.target || '');
  if (project.kind !== 'repo' || !REPO_RE.test(full) || !(await repoEnabled(ctx.db, full))) return { ok: false, why: 'not enabled for this repository' };
  const gh = githubClient(ctx);
  const jwt = await appJwt(ctx.env.FIXIT_APP_ID, ctx.env.FIXIT_APP_PRIVATE_KEY, Math.floor(ctx.now() / 1000));
  const inst = await gh.call('GET', `/repos/${full}/installation`, { token: jwt });
  const installation = Number(inst.data?.id);
  if (inst.status !== 200 || !Number.isFinite(installation)) return { ok: false, why: 'the Scriptsold App is not installed on this repository' };
  const token = await fixitToken(ctx, gh, installation);
  if (!token) return { ok: false, why: 'no write token' };
  const repo = await gh.call('GET', `/repos/${full}`, { token });
  const base = String(repo.data?.default_branch || '');
  const head = base ? await gh.call('GET', `/repos/${full}/commits/${encodeURIComponent(base)}`, { token }) : null;
  const sha = String(head?.data?.sha || '');
  if (!/^[0-9a-f]{40}$/.test(sha)) return { ok: false, why: 'no default branch' };
  const files = new Set();
  for (const h of (hosts || []).slice(0, 2)) {
    const q = encodeURIComponent(`"${h}" repo:${full}`);
    const s = await gh.call('GET', `/search/code?q=${q}&per_page=${MAX_READ}`, { token });
    for (const it of s.data?.items || []) if (typeof it.path === 'string') files.add(it.path);
  }
  if (!files.size) return { ok: true, why: 'no file names this host', api: apiId };
  return runFixit(ctx, { kind: 'push', full, installation, sha, files: [...files].slice(0, MAX_READ) });
}

/** POST /projects/api/projects/<id>/fixit { on }: the owner's switch (key 1 of 2). Called by src/api/projects.js. */
export async function setFixit(ctx, p, on, nowIso) {
  if (!fixitConfigured(ctx.env)) return { error: [404, 'Fix-it is not available yet.'] };
  if (p.kind !== 'repo') return { error: [400, 'Fix-it works on GitHub repositories only.'] };
  await ctx.db.prepare('UPDATE projects SET fixit_enabled = ?, updated_at = ? WHERE id = ?').bind(on ? 1 : 0, nowIso, p.id).run();
  return { install_url: on ? installLink(ctx.env) : null };
}
