// Fix-it pull requests, the GitHub side (cc_tasks row 5965). DORMANT behind FIXIT_ENABLED (see src/api/fixit.js).
// Row 6045: runs on the one Scriptsold GitHub App (the App row 5958 created) unless separate FIXIT_APP_* secrets exist
// (src/lib/github-setup.js fixitEnv). The check's tokens stay cut down to reading (github-app.js TOKEN_PERMISSIONS);
// only Fix-it asks for contents write and pull requests write, and only for a repository whose owner turned Fix-it on.
//
// What this code may write on GitHub, and nothing else:
//   - create ONE branch, scriptsold/fix-<api>, from the default branch's head;
//   - put the changed files on THAT branch;
//   - open one pull request from that branch into the default branch;
//   - delete that branch after the owner closes the pull request without merging;
//   - row 6041: comment on THAT pull request (the repair loop says what it did or what still fails).
// Row 6041 also reads, never writes: the checks of the branch's commits and the log of a failing job (checks: read,
// actions: read), for the repair loop (src/lib/fixit-repair.js).
// It never merges, never writes the default branch, never reopens a pull request, never force-updates a ref. Every write
// goes through guardWrite(), which refuses anything else, and the tests check every request a run makes.
// Nothing here logs a token, a header, a file name or a line of code.
import { appJwt } from './github-app.js';
import { BRANCH_PREFIX } from './fixit.js';

export const FIXIT_PERMISSIONS = { contents: 'write', pull_requests: 'write', metadata: 'read', checks: 'read', actions: 'read' };
// Row 6045: the events Fix-it needs (push: plan a fix; pull_request closed: clean up; check_suite: the repair loop).
export const FIXIT_EVENTS = ['push', 'pull_request', 'check_suite'];

export const fixitConfigured = (env = {}) => env.FIXIT_ENABLED === '1' && Boolean(env.FIXIT_APP_ID && env.FIXIT_APP_PRIVATE_KEY && env.FIXIT_APP_WEBHOOK_SECRET && /^[a-z0-9-]{1,60}$/.test(String(env.FIXIT_APP_SLUG || '')));

const enc = (path) => String(path).split('/').map(encodeURIComponent).join('/');

function b64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Throws unless (method, path, body) is one of the writes listed at the top of this file. */
export function guardWrite(method, path, body, { full, branch, base, pr = null }) {
  if (method === 'GET') return;
  if (!branch.startsWith(BRANCH_PREFIX) || branch === base) throw new Error('fixit: refused, not a Fix-it branch');
  const repo = `/repos/${full}`;
  if (/\/merge(s)?(\b|$)/.test(path)) throw new Error('fixit: refused, merging is never done');
  if (method === 'POST' && path === `${repo}/git/refs` && body?.ref === `refs/heads/${branch}` && !('force' in body)) return;
  if (method === 'PUT' && path.startsWith(`${repo}/contents/`) && body?.branch === branch) return;
  if (method === 'POST' && path === `${repo}/pulls` && body?.head === branch && body?.base === base && !('state' in body)) return;
  if (method === 'DELETE' && path === `${repo}/git/refs/heads/${enc(branch)}`) return;
  if (method === 'POST' && Number.isInteger(pr) && pr > 0 && path === `${repo}/issues/${pr}/comments` && typeof body?.body === 'string' && Object.keys(body).length === 1) return;
  throw new Error(`fixit: refused write ${method}`);
}

/** An installation token of the Scriptsold App for Fix-it, cut down to FIXIT_PERMISSIONS; null unless GitHub grants both writes. */
export async function fixitToken(ctx, gh, installationId) {
  const jwt = await appJwt(ctx.env.FIXIT_APP_ID, ctx.env.FIXIT_APP_PRIVATE_KEY, Math.floor(ctx.now() / 1000));
  const r = await gh.call('POST', `/app/installations/${Number(installationId)}/access_tokens`, { token: jwt, body: { permissions: FIXIT_PERMISSIONS } });
  const p = r.data?.permissions || {};
  if (r.status !== 201 || !r.data?.token || p.contents !== 'write' || p.pull_requests !== 'write') return null;
  return r.data.token;
}

const ourPr = (pr, slug) => Boolean(pr && String(pr.head?.ref || '').startsWith(BRANCH_PREFIX) && (!slug || pr.user?.login === `${slug}[bot]`));

/**
 * Opens the pull request for a plan, or says why not. Never throws on a GitHub answer.
 * -> { opened: true, number, url } | { opened: false, why }
 */
export async function openFixPr(ctx, gh, token, { full, plan, title, body }) {
  const db = ctx.db;
  const slug = ctx.env.FIXIT_APP_SLUG;
  const now = new Date(ctx.now()).toISOString();
  const repoInfo = await gh.call('GET', `/repos/${full}`, { token });
  const base = repoInfo.data?.default_branch;
  if (repoInfo.status !== 200 || !base) return { opened: false, why: 'repository not readable' };
  if (repoInfo.data.archived) return { opened: false, why: 'repository archived' };
  const branch = plan.branch;
  const write = (method, path, b) => { guardWrite(method, path, b, { full, branch, base }); return gh.call(method, path, { token, body: b }); };

  // Never again for an API whose pull request was closed in this repository.
  const prior = await db.prepare('SELECT state FROM fixit_prs WHERE repo = ? AND api_id = ?').bind(full.toLowerCase(), plan.apiId).first();
  if (prior && prior.state !== 'open') return { opened: false, why: `closed before (${prior.state})` };
  // One open Scriptsold pull request per repository at a time.
  const open = await gh.call('GET', `/repos/${full}/pulls?state=open&per_page=100`, { token });
  if (open.status !== 200 || !Array.isArray(open.data)) return { opened: false, why: 'pull requests not readable' };
  if (open.data.some((pr) => ourPr(pr, slug))) return { opened: false, why: 'a Scriptsold pull request is already open' };
  // A closed one on GitHub that this database does not know about (e.g. after a reset) also means never again.
  const owner = full.split('/')[0];
  const closed = await gh.call('GET', `/repos/${full}/pulls?state=closed&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=5`, { token });
  if (closed.status === 200 && Array.isArray(closed.data) && closed.data.some((pr) => ourPr(pr, slug))) {
    await db.prepare('INSERT OR REPLACE INTO fixit_prs (repo, api_id, branch, number, state, opened_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(full.toLowerCase(), plan.apiId, branch, closed.data[0].number, closed.data[0].merged_at ? 'merged' : 'closed', now, now).run();
    return { opened: false, why: 'closed before' };
  }

  const head = await gh.call('GET', `/repos/${full}/git/ref/heads/${enc(base)}`, { token });
  const sha = head.data?.object?.sha;
  if (head.status !== 200 || !/^[0-9a-f]{40}$/.test(String(sha || ''))) return { opened: false, why: 'default branch not readable' };
  const made = await write('POST', `/repos/${full}/git/refs`, { ref: `refs/heads/${branch}`, sha });
  // 422: the branch exists already (someone else's, or left over). It is not reused or overwritten.
  if (made.status !== 201) return { opened: false, why: made.status === 422 ? 'branch exists already' : 'branch not created' };

  let headSha = null;
  for (const c of plan.changes) {
    const cur = await gh.call('GET', `/repos/${full}/contents/${enc(c.path)}?ref=${encodeURIComponent(branch)}`, { token });
    const blob = cur.data?.sha;
    if (cur.status !== 200 || !blob) { await write('DELETE', `/repos/${full}/git/refs/heads/${enc(branch)}`); return { opened: false, why: 'file not readable' }; }
    const message = typeof plan.commitMessage === 'function' ? plan.commitMessage(c.path) : `Scriptsold Fix-it: replace ${plan.apiName} in ${c.path}`;
    const put = await write('PUT', `/repos/${full}/contents/${enc(c.path)}`, { message, content: b64(c.after), sha: blob, branch });
    if (put.status !== 200 && put.status !== 201) { await write('DELETE', `/repos/${full}/git/refs/heads/${enc(branch)}`); return { opened: false, why: 'file not written' }; }
    headSha = put.data?.commit?.sha || headSha;
  }
  const pr = await write('POST', `/repos/${full}/pulls`, { title, head: branch, base, body, maintainer_can_modify: true });
  if (pr.status !== 201 || !pr.data?.number) { await write('DELETE', `/repos/${full}/git/refs/heads/${enc(branch)}`); return { opened: false, why: 'pull request not opened' }; }
  // Row 6041: the commit the pull request started from (base_sha) and its head (head_sha), for the repair loop.
  await db.prepare('INSERT OR REPLACE INTO fixit_prs (repo, api_id, branch, number, state, opened_at, closed_at, kind, base_sha, head_sha, repairs) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0)').bind(full.toLowerCase(), plan.apiId, branch, pr.data.number, 'open', now, plan.kind || 'api', sha, headSha).run();
  return { opened: true, number: pr.data.number, url: pr.data.html_url || null };
}

/**
 * The owner closed (or merged) a pull request. Ours: record it; closed without merging also deletes our branch. Never
 * reopened: there is no code path that sets a pull request's state.
 */
export async function onPrClosed(ctx, gh, token, { full, pr }) {
  if (!ourPr(pr, ctx.env.FIXIT_APP_SLUG)) return { ours: false };
  const merged = Boolean(pr.merged || pr.merged_at);
  const branch = String(pr.head.ref);
  const base = String(pr.base?.ref || '');
  await ctx.db.prepare("UPDATE fixit_prs SET state = ?, closed_at = ? WHERE repo = ? AND branch = ?").bind(merged ? 'merged' : 'closed', new Date(ctx.now()).toISOString(), full.toLowerCase(), branch).run();
  if (!merged && branch !== base) {
    guardWrite('DELETE', `/repos/${full}/git/refs/heads/${enc(branch)}`, null, { full, branch, base });
    await gh.call('DELETE', `/repos/${full}/git/refs/heads/${enc(branch)}`, { token });
  }
  return { ours: true, merged };
}
