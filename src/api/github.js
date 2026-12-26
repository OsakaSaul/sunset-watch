// Row 5949: the Scriptsold GitHub App (the check reads only; row 6045: Fix-it runs on the same App, src/api/fixit.js). scriptsold.com/github/webhook takes GitHub's push and pull_request
// events; scriptsold.com/github/ is the Connect page.
// On a push or a pull request the App reads ONLY the changed files and the dependency files, in memory, runs the same
// two engines as the Scriptsold command and Action (dead or dying API calls in code; ended runtimes and deprecated
// packages in dependency files), and writes one GitHub check run with an annotation per finding. No file, file name,
// line of code or token is stored or logged; the only lasting thing is the check run on GitHub itself.
import { browserRegistry } from '../lib/browser-registry.js';
import { appConfigured, githubClient, installationToken, verifySignature } from '../lib/github-app.js';
import { apiError, htmlResponse, json } from '../lib/http.js';
import { checkItems } from './scan-check.js';
import { fixitJobFor, runFixit } from './fixit.js';   // row 6045
import { fixitConfigured } from '../lib/fixit-github.js';
import { IGNORE_FILES, MAX_FILE_BYTES, SITE, VERSION, WORD, apiFindings, checkJobs, dependencyFindings, failsBuild, fileRole, makeIgnore, readManifests, sortFindings, when } from '../../cli/core.js';

export const CHECK_NAME = 'Scriptsold';
export const MAX_BODY = 5 * 1024 * 1024;
// Per run, under the free plan's 50 outside requests: changed code files read, dependency files read, packages looked up.
export const LIMITS = { code: 20, manifests: 6, packages: 12, runtimes: 6 };
const FAIL_ON = 'scheduled';
const DAYS = 90;
const SAFE_PATH = /^[^\0]{1,400}$/;

// The webhook event -> a job, or null for events the App does nothing with.
export function jobFor(event, b) {
  if (!b || !b.repository || !b.installation) return null;
  const repo = { installation: Number(b.installation.id), full: String(b.repository.full_name), private: Boolean(b.repository.private) };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.full) || !Number.isFinite(repo.installation)) return null;
  if (event === 'pull_request' && ['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(b.action) && b.pull_request) {
    return { ...repo, kind: 'pr', sha: String(b.pull_request.head.sha), number: Number(b.pull_request.number) };
  }
  if (event === 'push' && !b.deleted && /^refs\/heads\//.test(String(b.ref || '')) && /^[0-9a-f]{40}$/.test(String(b.after || '')) && !/^0+$/.test(b.after)) {
    const commits = Array.isArray(b.commits) ? b.commits : [];
    // The payload lists up to 20 commits; more (or a new branch) means asking GitHub for the comparison.
    const listed = commits.length && commits.length < 20 ? [...new Set(commits.flatMap((c) => [...(c.added || []), ...(c.modified || [])]))] : null;
    const removed = new Set(commits.flatMap((c) => c.removed || []));
    return { ...repo, kind: 'push', sha: String(b.after), before: /^0+$/.test(String(b.before || '')) ? null : String(b.before || ''), files: listed ? listed.filter((f) => !removed.has(f)) : null };
  }
  return null;
}

export async function githubWebhook(ctx, request) {
  if (!appConfigured(ctx.env)) return apiError(503, 'The Scriptsold GitHub App is not set up yet.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return apiError(413, 'Too large.');
  const raw = await request.text();
  if (raw.length > MAX_BODY) return apiError(413, 'Too large.');
  if (!(await verifySignature(ctx.env.GITHUB_APP_WEBHOOK_SECRET, raw, request.headers.get('x-hub-signature-256')))) return apiError(401, 'The signature does not match.');
  const event = request.headers.get('x-github-event') || '';
  if (event === 'ping') return json({ ok: true, pong: true });
  let body;
  try { body = JSON.parse(raw); } catch { return apiError(400, 'Not JSON.'); }
  const job = jobFor(event, body);
  // Row 6045: one App for the check and Fix-it. Fix-it's events (push to the default branch, a closed Fix-it pull request,
  // a finished check suite on a Fix-it branch) also go to Fix-it, which does nothing unless the repository's owner
  // turned it on in Projects.
  const fix = ctx.env.FIXIT_SAME_APP === '1' && fixitConfigured(ctx.env) ? fixitJobFor(event, body) : null;
  if (!job && !fix) return json({ ok: true, ignored: true });
  // GitHub waits 10 s for an answer; the scan runs after it.
  if (job) ctx.waitUntil(runCheck(ctx, job).catch(() => {}));
  // Row 6056: one log line per Fix-it job (repository, kind, what happened; no token, no file text) for wrangler tail.
  if (fix) ctx.waitUntil(runFixit(ctx, fix).then((r) => console.log('fixit', JSON.stringify({ full: fix.full, kind: fix.kind, ok: r?.ok, why: r?.why, api: r?.api || r?.upgrade, number: r?.number, requests: r?.requests }))).catch((e) => console.log('fixit error', fix.full, String(e?.message || e).slice(0, 200))));
  return json({ ok: true, queued: true }, 202);
}

const enc = (path) => String(path).split('/').map(encodeURIComponent).join('/');

// The changed files of a job (paths), or null when GitHub would not say.
async function changedFiles(gh, token, job) {
  if (job.kind === 'pr') {
    const out = [];
    for (let page = 1; page <= 3; page += 1) {
      const r = await gh.call('GET', `/repos/${job.full}/pulls/${job.number}/files?per_page=100&page=${page}`, { token });
      if (r.status !== 200 || !Array.isArray(r.data)) return out.length ? out : null;
      out.push(...r.data.filter((f) => f.status !== 'removed').map((f) => f.filename));
      if (r.data.length < 100) break;
    }
    return out;
  }
  if (job.files) return job.files;
  if (!job.before) {
    const r = await gh.call('GET', `/repos/${job.full}/commits/${job.sha}`, { token });
    return r.status === 200 && Array.isArray(r.data?.files) ? r.data.files.filter((f) => f.status !== 'removed').map((f) => f.filename) : null;
  }
  const r = await gh.call('GET', `/repos/${job.full}/compare/${job.before}...${job.sha}`, { token });
  return r.status === 200 && Array.isArray(r.data?.files) ? r.data.files.filter((f) => f.status !== 'removed').map((f) => f.filename) : null;
}

async function readFile(gh, token, job, path) {
  const r = await gh.call('GET', `/repos/${job.full}/contents/${enc(path)}?ref=${job.sha}`, { token, accept: 'application/vnd.github.raw+json', raw: true });
  if (r.status !== 200 || typeof r.text !== 'string' || r.text.length > MAX_FILE_BYTES || r.text.slice(0, 8000).includes('\u0000')) return null;
  return { path, text: r.text };
}

const stamp = (todayIso) => `Read on ${todayIso}`;

// One annotation per finding (GitHub takes 50 per request).
export function annotationsFor(findings, failing, todayIso) {
  return findings.slice(0, 50).map((f) => ({
    path: f.file,
    start_line: Math.max(1, Number(f.line) || 1),
    end_line: Math.max(1, Number(f.line) || 1),
    annotation_level: failing.has(f) ? 'failure' : 'warning',
    title: `${WORD[f.status] || f.status}: ${f.what}`.slice(0, 255),
    message: [
      `${f.summary || f.what} (${when(f, todayIso)})`,
      f.notice ? `Source: ${f.notice}${f.noticeRead ? ` (read ${f.noticeRead})` : ''}` : null,
      `Replacement options: ${f.more}`,
    ].filter(Boolean).join('\n').slice(0, 64000),
  }));
}

export function summaryFor(findings, failing, { todayIso, scanned, skipped }) {
  const out = [];
  if (!findings.length) out.push(`No dead or dying APIs, ended runtimes or deprecated packages in ${scanned.code} changed code file${scanned.code === 1 ? '' : 's'} and ${scanned.manifests} dependency file${scanned.manifests === 1 ? '' : 's'}.`);
  else {
    out.push(`${findings.length} finding${findings.length === 1 ? '' : 's'}, ${failing.size} failing (fails on: ended, or ending within ${DAYS} days). ${stamp(todayIso)}.`, '');
    out.push('| | What | When | Where | Source |', '|---|---|---|---|---|');
    const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    for (const f of findings.slice(0, 50)) out.push(`| ${failing.has(f) ? 'FAIL' : 'warn'} | ${WORD[f.status] || f.status}: ${cell(f.what)} | ${cell(when(f, todayIso))} | \`${cell(f.file)}:${f.line}\` | ${f.notice ? `[notice](${f.notice})` : ''} |`);
    if (findings.length > 50) out.push('', `And ${findings.length - 50} more.`);
  }
  if (skipped.length) out.push('', `Not checked this run (limit per run): ${skipped.join('; ')}.`);
  out.push('', `Scriptsold ${VERSION}. This check only reads code. Files are read in memory for this check and not stored.`);
  return out.join('\n');
}

// The whole check for one job. Never throws; the check run says what happened.
export async function runCheck(ctx, job) {
  const gh = githubClient(ctx);
  const token = await installationToken(ctx, gh, job.installation);
  if (!token) return { ok: false, why: 'no token' };
  const created = await gh.call('POST', `/repos/${job.full}/check-runs`, { token, body: { name: CHECK_NAME, head_sha: job.sha, status: 'in_progress' } });
  const checkId = created.status === 201 ? created.data?.id : null;
  const finish = (body) => (checkId
    ? gh.call('PATCH', `/repos/${job.full}/check-runs/${checkId}`, { token, body: { status: 'completed', ...body } })
    : gh.call('POST', `/repos/${job.full}/check-runs`, { token, body: { name: CHECK_NAME, head_sha: job.sha, status: 'completed', ...body } }));
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  try {
    const skipped = [];
    const changed = (await changedFiles(gh, token, job)) || [];
    const tree = await gh.call('GET', `/repos/${job.full}/git/trees/${job.sha}?recursive=1`, { token });
    const all = tree.status === 200 && Array.isArray(tree.data?.tree) ? tree.data.tree.filter((t) => t.type === 'blob').map((t) => t.path) : [];
    const ignoreTexts = await Promise.all(IGNORE_FILES.filter((f) => all.includes(f)).map((f) => readFile(gh, token, job, f)));
    const ignore = makeIgnore(ignoreTexts.filter(Boolean).map((f) => f.text).join('\n'));
    const ok = (p) => SAFE_PATH.test(p) && !ignore(p);
    const changedSet = new Set(changed);
    const codePaths = changed.filter((p) => ok(p) && (fileRole(p) === 'code' || fileRole(p) === 'config'));   // row 6228: JSON for model ids
    // Dependency files: changed ones first, then the rest of the repository's.
    const mfAll = all.filter((p) => ok(p) && fileRole(p) === 'manifest');
    const mfPaths = [...mfAll.filter((p) => changedSet.has(p)), ...mfAll.filter((p) => !changedSet.has(p))];
    if (codePaths.length > LIMITS.code) skipped.push(`${codePaths.length - LIMITS.code} changed code files`);
    if (mfPaths.length > LIMITS.manifests) skipped.push(`${mfPaths.length - LIMITS.manifests} dependency files`);
    const code = (await Promise.all(codePaths.slice(0, LIMITS.code).map((p) => readFile(gh, token, job, p)))).filter(Boolean);
    const mfFiles = (await Promise.all(mfPaths.slice(0, LIMITS.manifests).map((p) => readFile(gh, token, job, p)))).filter(Boolean);
    const manifests = readManifests(mfFiles);
    // Runtimes from every dependency file; packages only from the changed ones (each is one lookup).
    const jobs = checkJobs(manifests.map((m) => (changedSet.has(m.file) ? m : { ...m, packages: [] })), 1000, 1000);
    const pk = jobs.flatMap((j) => j.packages);
    const rt = jobs.flatMap((j) => j.runtimes);
    const room = Math.max(0, gh.left() - 2);   // 2 kept for writing the check run
    const rtUse = rt.slice(0, Math.min(LIMITS.runtimes, room));
    const pkUse = pk.slice(0, Math.min(LIMITS.packages, Math.max(0, room - new Set(rtUse.map((r) => r.product)).size)));
    if (rt.length > rtUse.length) skipped.push(`${rt.length - rtUse.length} runtimes`);
    if (pk.length > pkUse.length) skipped.push(`${pk.length - pkUse.length} packages`);
    const answers = (pkUse.length || rtUse.length) ? await checkItems({ ...ctx, fetch: gh.fetch }, pkUse, rtUse, todayIso) : { packages: [], runtimes: [] };
    const repoLink = job.private ? null : job.full;
    // Row 6228: the scan registry (every AI model retirement, past ones too); changed JSON dependency files are read for model ids.
    const changedJsonMf = mfFiles.filter((f) => changedSet.has(f.path) && /\.json$/i.test(f.path));
    const findings = sortFindings([...apiFindings([...code, ...changedJsonMf], browserRegistry(ctx.scanRegistry || ctx.registry), { repo: repoLink }), ...dependencyFindings(manifests, answers, { repo: repoLink })]);
    const failing = new Set(findings.filter((f) => failsBuild(f, FAIL_ON, DAYS, todayIso)));
    const conclusion = failing.size ? 'failure' : findings.length ? 'neutral' : 'success';
    const title = !findings.length ? 'No dead or dying APIs found' : `${failing.size || findings.length} ${failing.size ? 'failing' : 'to look at'}: ${findings[0].what}${findings.length > 1 ? ` and ${findings.length - 1} more` : ''}`;
    const r = await finish({ conclusion, output: { title: title.slice(0, 255), summary: summaryFor(findings, failing, { todayIso, scanned: { code: code.length, manifests: manifests.length }, skipped }).slice(0, 65000), annotations: annotationsFor(findings, failing, todayIso) } });
    return { ok: r.status === 200 || r.status === 201, conclusion, findings: findings.length, failing: failing.size, requests: gh.used };
  } catch {
    await finish({ conclusion: 'neutral', output: { title: 'Scriptsold could not finish this check', summary: 'Something went wrong on our side. Nothing was stored. The next push runs the check again.' } });
    return { ok: false, why: 'error' };
  }
}

// ---- scriptsold.com/github/ : the Connect page ----
// Row 6848: what happens after "Make the fix for me", what the App may do there, and when it opens nothing (docs/fixit.md).
const fixPart = (repo) => `<h1>The fix for ${repo}, as a pull request</h1>
<p>Scriptsold writes the change on a branch of its own and opens one pull request. You read it, test it and merge it. We never merge anything.</p>
<p><a class="btn" href="/projects/?fix_repo=${encodeURIComponent(repo)}" title="Saves the repository to your projects, where you press Enable Fix-it">Start with ${repo}</a></p>
<ol>
<li>Sign in with your email (no password). ${repo} is saved to your projects; you do not scan it again.</li>
<li>Press Enable Fix-it there. GitHub opens: pick this repository and accept the access. You need admin rights on it.</li>
<li>At your next push to the default branch, Fix-it looks for the fix and opens the pull request.</li>
</ol>
<h2>What it may do in ${repo}</h2>
<ul>
<li>Read its files, in memory only. Fix-it stores no code.</li>
<li>Make a branch named scriptsold/fix-..., write the changed files there, and open or comment on its own pull request.</li>
<li>It does not merge, does not write your default branch, does not force-push and does not touch workflow files.</li>
</ul>
<h2>When it opens nothing</h2>
<ul>
<li>For a dead API it reads the code files changed in that push, so the push has to include the file with the call. A call it cannot replace in full is left alone.</li>
<li>One Scriptsold pull request is open at a time.</li>
<li>Public repositories are free. Private ones need Pro or Team.</li>
</ul>
<h2>The same App also checks every push and pull request</h2>`;

const PAGE_CSP = "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
export function connectPage(ctx, request) {
  const url = new URL(request.url);
  const slug = String(ctx.env.GITHUB_APP_SLUG || '').trim();
  const ready = appConfigured(ctx.env) && /^[a-z0-9-]{1,60}$/.test(slug);
  const installed = url.searchParams.get('installation_id') && url.searchParams.get('setup_action');
  // Row 6848: /github/?repo=<owner>/<repository>, from "Make the fix for me" on a scan result. Only a name GitHub allows is shown.
  const asked = String(url.searchParams.get('repo') || '');
  const fix = ready && !installed && fixitConfigured(ctx.env) && /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(asked) ? asked : null;
  const created = ready && !installed && url.searchParams.get('created') === '1';
  const button = ready
    ? `<a class="btn" href="https://github.com/apps/${slug}/installations/new" title="Opens GitHub, where you pick the repositories the App may read">Connect GitHub</a>`
    : '<span class="btn off" title="The App is being registered with GitHub; this button turns on when it is ready">Connect GitHub (coming soon)</span>';
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect GitHub - Scriptsold</title><meta name="robots" content="noindex"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/github/github.css"></head>
<body><main class="gh">
<p><a href="/projects/" title="Back to your projects">Projects</a></p>
${fix ? fixPart(fix) : '<h1>Check every push and pull request</h1>'}
${created ? '<p class="note">The Scriptsold GitHub App is created and its keys are stored. Last step: press Connect GitHub and pick the repositories it may read.</p>' : ''}
${installed ? '<p class="note">Connected. The next push or pull request in the repositories you picked gets a Scriptsold check.</p>' : ''}
<p>The Scriptsold GitHub App reads your repositories, including private ones you pick, and adds a check to each push and pull request. A call to an API that has shut down, a runtime past its end of life, or a deprecated package shows up on the line where it is, with the dated source and the options to replace it.</p>
<p>${button}</p>
<h2>What it can and cannot do</h2>
<ul>
<li>The check reads code and repository details. On every run its access is cut down to reading, plus writing its check result on your commit or pull request. It never changes code, opens issues or pushes anything.</li>
<li>Fix-it, only if you turn it on for a repository in Projects: Scriptsold opens one pull request with the fix, on its own scriptsold/fix-... branch. It never merges, never writes your default branch and never force-pushes. GitHub shows you this extra access when you install the App or accept its new permissions.</li>
<li>On each push it reads only the files that changed and your dependency files.</li>
<li>Files are read in memory for that one check and are not stored or logged. Only package names and versions are looked up, in the public package registries and endoflife.date.</li>
<li>Remove it any time in GitHub: Settings, Applications, Scriptsold, Uninstall.</li>
</ul>
<h2>Skip files</h2>
<p>List paths in a <code>.scriptsoldignore</code> file at the top of the repository, one per line, like <code>.gitignore</code>. Add <code>dead-api-guard-ignore</code> to a line you have checked.</p>
<p class="small">Prefer to run it yourself? The same check is a <a href="${SITE}/scan/" title="The Scan page">scan page</a> and a command for CI.</p>
</main></body></html>`;
  return htmlResponse(request.method === 'HEAD' ? '' : html, 200, { 'content-security-policy': PAGE_CSP, 'x-robots-tag': 'noindex', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
}
