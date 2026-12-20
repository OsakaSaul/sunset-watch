// Fix-it pull requests (cc_tasks row 5965, plan Phase 4A). DORMANT: off until the Worker var FIXIT_ENABLED is "1" and the
// separate Scriptsold Fix-it App exists (secrets FIXIT_APP_ID, FIXIT_APP_PRIVATE_KEY, FIXIT_APP_WEBHOOK_SECRET, var
// FIXIT_APP_SLUG). Until then the webhook answers 503 and the projects page shows no Fix-it button. docs/fixit.md.
//
// Two keys, both from the repository's owner, before anything is written:
//   1. "Enable Fix-it" on scriptsold.com/projects for that repository (projects.fixit_enabled, signed in);
//   2. installing the Scriptsold Fix-it App (contents write, pull requests write) on that repository on GitHub.
// Then, on a push to the default branch, the changed code files are read in memory; a call to a dead API that the rewrite
// engine can replace in full becomes ONE pull request (src/lib/fixit.js, src/lib/fixit-github.js). One open Scriptsold
// pull request per repository; a closed one is never reopened and its branch is deleted. Code is never stored.
import { appJwt, verifySignature, githubClient } from '../lib/github-app.js';
import { apiError, json } from '../lib/http.js';
import { planFix, prText } from '../lib/fixit.js';
import { fixitConfigured, fixitToken, onPrClosed, openFixPr } from '../lib/fixit-github.js';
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
  if (event === 'pull_request' && b.action === 'closed' && b.pull_request) return { kind: 'closed', full, installation, pr: b.pull_request };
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

/** One webhook job. Never throws; returns what happened (for tests and the dry run). */
export async function runFixit(ctx, job) {
  if (!fixitConfigured(ctx.env)) return { ok: false, why: 'off' };
  // A closed pull request is cleaned up even after the owner turned Fix-it off.
  if (job.kind !== 'closed' && !(await repoEnabled(ctx.db, job.full))) return { ok: false, why: 'not enabled for this repository' };
  const gh = githubClient(ctx);
  const token = await fixitToken(ctx, gh, job.installation);
  if (!token) return { ok: false, why: 'no write token' };
  if (job.kind === 'closed') return { ok: true, ...(await onPrClosed(ctx, gh, token, job)) };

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
  return { ok: true, why: apis.length ? 'no call the engine can rewrite in full' : 'no dead API in the changed files', requests: gh.used };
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
  if (inst.status !== 200 || !Number.isFinite(installation)) return { ok: false, why: 'the Fix-it App is not installed on this repository' };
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
