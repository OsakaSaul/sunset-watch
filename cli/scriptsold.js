#!/usr/bin/env node
// scriptsold: fail the build on dead APIs, ended runtimes, deprecated packages and exploited vulnerabilities (rows 5906, 6001).
//   npx scriptsold scan [path | https://github.com/o/r | https://gitlab.com/group/project | https://bitbucket.org/ws/r | https://dev.azure.com/org/project/_git/r] [--fail-on kev|ended|scheduled|deprecated] [--days 90] [--json] [--sarif FILE]
//                       [--markdown FILE] [--repo owner/name] [--offline]
//   npx scriptsold forecast [path | address | file]  Prescience (row 6067): what dies for sure, what is likely, what is safe,
//                                                with the chance for 6, 12 and 24 months (never fails the build)
//   npx scriptsold scan --files a.js b.py ...   only these files (pre-commit passes the staged file names)
//   npx scriptsold scan --staged                 only the staged copy of staged files, read through git (husky, lint-staged)
//   npx scriptsold scan --fix                    also print the rewrite for each dead API call it can replace (row 6033),
//                                                and the upgrade edits for each runtime past end of life (row 6041);
//                                                a preview: nothing is written
// Code is read here and never sent anywhere. For the end-of-life and deprecation check, only package names, versions and
// runtime versions are sent to scriptsold.com (8 at a time), as on the Scan page. --offline skips that check.
// Exit code: 0 nothing fails, 1 a finding fails the build, 2 the command could not run.
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VERSION, SITE, MAX_FILE_BYTES, IGNORE_FILES, makeIgnore, fileRole, apiFindings, readManifests, checkJobs,
  dependencyFindings, sortFindings, failsBuild, textReport, markdownReport, sarif, FAIL_ON, cliRisk, riskJson, forecastText,
} from './core.js';
import { forecastFiles } from '../public/scan/forecast-run.js';   // row 6067
import { kindOf } from '../public/scan/manifests.js';
import { rewriteFile } from '../src/lib/fixit-engine/preview.js';
import { simpleDiff } from '../src/lib/fixit-engine/diff.js';
import { planRuntimeUpgrade, planRunnerUpgrade, planEstimate, NAMES as RUNTIME_NAMES } from '../src/lib/fixit-upgrade.js';   // row 6041
import { estimateLine } from '../public/scan/estimate.js';
import { remoteTarget, fetchArchive, blobLink, repoKey } from './remote.js';   // rows 6032, 6046: scan a GitHub, GitLab, Bitbucket or Azure DevOps address

const here = dirname(fileURLToPath(import.meta.url));
const UA = `scriptsold-cli/${VERSION} (+${SITE}/scan/)`;
const MAX_FILES = 20000;

export function parseArgs(argv) {
  // Row 6032: on GitLab CI the project is gitlab.com/<CI_PROJECT_PATH> (links to its scan page and its files on GitLab)
  // Row 6046: on Bitbucket Pipelines bitbucket.org/<BITBUCKET_REPO_FULL_NAME>; on Azure Pipelines with an Azure Repos
  // repository, the repository's address (BUILD_REPOSITORY_URI)
  const e = process.env;
  const azRepo = e.TF_BUILD && e.BUILD_REPOSITORY_PROVIDER === 'TfsGit' && e.BUILD_REPOSITORY_URI ? remoteTarget(e.BUILD_REPOSITORY_URI) : null;
  const ciRepo = e.GITHUB_REPOSITORY
    || (e.GITLAB_CI && e.CI_SERVER_HOST === 'gitlab.com' && e.CI_PROJECT_PATH ? `gitlab.com/${e.CI_PROJECT_PATH}` : null)
    || (e.BITBUCKET_REPO_FULL_NAME && e.BITBUCKET_COMMIT ? `bitbucket.org/${e.BITBUCKET_REPO_FULL_NAME}` : null)
    || (azRepo ? repoKey(azRepo) : null);
  const o = { cmd: null, path: '.', failOn: 'scheduled', days: 90, json: false, sarif: null, markdown: null, repo: ciRepo, offline: false, help: false, version: false, files: null, staged: false, fix: false };
  const a = [...argv];
  while (a.length) {
    const t = a.shift();
    if (t === '--help' || t === '-h') o.help = true;
    else if (t === '--version' || t === '-v') o.version = true;
    else if (t === '--json') o.json = true;
    else if (t === '--offline') o.offline = true;
    else if (t === '--staged') o.staged = true;
    else if (t === '--fix') o.fix = true;
    else if (t === '--files') o.files = o.files || [];
    else if (t === '--fail-on') o.failOn = a.shift();
    else if (t === '--days') o.days = Number(a.shift());
    else if (t === '--sarif') o.sarif = a.shift();
    else if (t === '--markdown') o.markdown = a.shift();
    else if (t === '--repo') o.repo = a.shift();
    else if (!o.cmd) o.cmd = t;
    else if (o.files) o.files.push(t);
    else o.path = t;
  }
  if (!FAIL_ON.includes(o.failOn)) throw new Error('--fail-on takes kev, ended, scheduled or deprecated');
  if (!Number.isFinite(o.days) || o.days < 0) throw new Error('--days takes a number of days, 0 or more');
  if (o.staged && o.files) throw new Error('use --staged or --files, not both');
  // --repo also takes a full GitHub or GitLab address
  if (o.repo && remoteTarget(o.repo)) o.repo = repoKey(remoteTarget(o.repo));
  return o;
}

function walk(root, ignore) {
  const out = [];
  const stack = [''];
  while (stack.length && out.length < MAX_FILES) {
    const rel = stack.pop();
    let names = [];
    try { names = readdirSync(join(root, rel)); } catch { continue; }
    for (const n of names) {
      const p = rel ? `${rel}/${n}` : n;
      if (ignore(p)) continue;
      let st;
      try { st = statSync(join(root, p)); } catch { continue; }
      if (st.isDirectory()) { if (!/^(node_modules|\.git|vendor|dist|build|\.venv|venv|__pycache__|target|coverage)$/.test(n)) stack.push(p); continue; }
      if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
      const role = fileRole(p);
      if (role) out.push({ path: p, role });
    }
  }
  return out;
}

// The named files a folder walk would read: same roles, same ignore rules, same skipped folders.
function pickFiles(names, ignore, root, staged) {
  const out = [];
  for (const p of [...new Set(names)].slice(0, MAX_FILES)) {
    if (ignore(p) || p.split('/').some((n) => /^(node_modules|\.git|vendor|dist|build|\.venv|venv|__pycache__|target|coverage)$/.test(n))) continue;
    if (!staged) { let st; try { st = statSync(join(root, p)); } catch { continue; } if (!st.isFile() || st.size > MAX_FILE_BYTES) continue; }
    const role = fileRole(p);
    if (role) out.push({ path: p, role });
  }
  return out;
}

async function loadRegistry(offline) {
  if (!offline) {
    try {
      const r = await fetch(`${SITE}/scan/registry.json`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
      if (r.ok) return { registry: await r.json(), from: 'live' };
    } catch { /* fall back to the copy shipped with the package */ }
  }
  // The copy shipped with the package (cli/registry.json), or in the sunset-watch repo the site's own public/registry.json.
  const file = [join(here, 'registry.json'), join(here, '..', 'public', 'registry.json')].find((f) => existsSync(f));
  return { registry: JSON.parse(readFileSync(file, 'utf8')), from: 'bundled' };
}

// The rewrite registry (FoxAPIs mappings), shipped next to the CLI or, in the sunset-watch repo, the Scan engine's copy.
function loadFixRegistry() {
  const file = [join(here, 'resurrect-registry.json'), join(here, '..', 'public', 'scan', 'engine', 'resurrect-registry.json')].find((f) => existsSync(f));
  try { return file ? JSON.parse(readFileSync(file, 'utf8')) : null; } catch { return null; }
}

/**
 * --fix: for each dead API found in code, the whole-file rewrite of every file where each call to it can be replaced in
 * full (the same engine and the same rule as Fix-it pull requests). A preview: nothing is written.
 * -> { fixes: [{ api, name, file, diff, notes, unfilled }], left: [{ api, name, file }] }
 */
export function fixPreview(findings, code, registry, fixRegistry) {
  const fixes = [];
  const left = [];
  const byKey = new Map();
  for (const f of findings) if (f.kind === 'api' && !byKey.has(`${f.id} ${f.file}`)) byKey.set(`${f.id} ${f.file}`, f);
  for (const f of byKey.values()) {
    const file = code.find((c) => c.path === f.file);
    const r = file ? rewriteFile(file.text, f.id, { registry, fixRegistry }) : null;
    if (!r) { left.push({ api: f.id, name: f.name, file: f.file }); continue; }
    fixes.push({ api: f.id, name: f.name, file: f.file, diff: simpleDiff(f.file, file.text, r.code), notes: r.notes, unfilled: r.unfilled });
  }
  return { fixes, left };
}

/**
 * Row 6041, --fix: the upgrade edits a Fix-it pull request would make, for each runtime past end of life (the same plan as
 * the GitHub App: pins to the lowest release line supported for 6+ months, known rewrites, TODOs) and for retired GitHub
 * runner images. A preview: nothing is written. answers: the server's runtime answers (each with .upgrade).
 * -> [{ title, estimate, diffs: [{ file, diff }] }]
 */
export function upgradePreview(answers, pinFiles, codeFiles, todayIso) {
  const out = [];
  const byProduct = new Map();
  for (const r of answers.runtimes || []) {
    if (r.status !== 'ended' || !r.upgrade?.cycle || !RUNTIME_NAMES[r.product]) continue;
    const prev = byProduct.get(r.product);
    if (!prev || String(r.version).localeCompare(String(prev.version), undefined, { numeric: true }) < 0) byProduct.set(r.product, r);
  }
  const add = (plan, title) => {
    if (!plan) return;
    const est = planEstimate(plan, todayIso);
    out.push({ title, estimate: estimateLine(est), verdict: est.verdict, diffs: plan.changes.map((c) => ({ file: c.path, diff: simpleDiff(c.path, c.before, c.after) })), todo: (plan.code || []).filter((c) => c.how === 'todo').length });
  };
  for (const r of byProduct.values()) {
    const plan = planRuntimeUpgrade(pinFiles, codeFiles, { product: r.product, version: r.version, status: r.status, eol: r.eol || null, source: r.url, target: r.upgrade.cycle, targetEol: r.upgrade.eol || null });
    add(plan, plan ? `${RUNTIME_NAMES[r.product]} ${plan.from} to ${plan.target}` : '');
  }
  add(planRunnerUpgrade(pinFiles, todayIso), 'retired GitHub runner images');
  return out;
}

function upgradeText(ups) {
  if (!ups.length) return '';
  const out = ['', `Upgrade preview (--fix): ${ups.length} upgrade${ups.length === 1 ? '' : 's'}. Nothing was written.`];
  for (const u of ups) {
    out.push('', `${u.title}`, u.estimate);
    for (const d of u.diffs) out.push(d.diff);
    if (u.todo) out.push(`${u.todo} line${u.todo === 1 ? '' : 's'} get a TODO(scriptsold) comment: only a person can change ${u.todo === 1 ? 'it' : 'them'}.`);
  }
  return out.join('\n');
}

function fixText({ fixes, left }) {
  const out = ['', `Rewrite preview (--fix): ${fixes.length} file change${fixes.length === 1 ? '' : 's'}. Nothing was written.`];
  for (const x of fixes) {
    out.push('', `${x.file}: ${x.name}`, x.diff);
    if (x.unfilled.length) out.push(`Fields the new call does not return: ${x.unfilled.join(', ')}.`);
  }
  if (left.length) {
    out.push('', 'Not rewritten (no rule for this API, or a call in the file cannot be replaced in full):');
    for (const x of left) out.push(`  ${x.file}: ${x.name}`);
  }
  return out.join('\n');
}

async function check(jobs) {
  const res = { packages: [], runtimes: [], checked_on: null, failed: 0 };
  for (const job of jobs) {
    try {
      const r = await fetch(`${SITE}/scan/api/check`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ ...job, vulns: true }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) { res.failed += job.packages.length + job.runtimes.length; continue; }
      const d = await r.json();
      res.packages.push(...(d.packages || []));
      res.runtimes.push(...(d.runtimes || []));
      res.checked_on = d.checked_on;
    } catch { res.failed += job.packages.length + job.runtimes.length; }
  }
  return res;
}

const HELP = `scriptsold ${VERSION}: find dead and dying APIs, ended runtimes and deprecated packages.

  scriptsold scan [path]   scan a folder (default: here)
  scriptsold scan sbom.json           scan one file: a CycloneDX or SPDX JSON SBOM, a lockfile or any dependency file
  scriptsold scan https://github.com/owner/repo      scan a public GitHub repository without cloning it
  scriptsold scan https://gitlab.com/group/project   scan a public GitLab project (subgroups too)
  scriptsold scan https://bitbucket.org/workspace/repo          scan a public Bitbucket repository
  scriptsold scan https://dev.azure.com/org/project/_git/repo   scan a public Azure DevOps repository
  scriptsold forecast [path|address|file]   what dies for sure, what is likely and what is safe for now, with the
                                         chance for 6, 12 and 24 months and the dated source of each (exit 0)
  scriptsold scan --files a.js b.py   scan only these files (pre-commit)
  scriptsold scan --staged            scan what is staged for the next commit

  --fail-on kev|ended|scheduled|deprecated   what fails the build (default: scheduled)
                  a vulnerability on CISA's Known Exploited list fails at every level; kev fails on nothing else;
                  other known vulnerabilities fail at deprecated
  --days N        a scheduled end fails only within N days (default: 90)
  --json          print findings as JSON
  --sarif FILE    write SARIF 2.1.0 (GitHub code scanning)
  --markdown FILE write a Markdown report (job summary, PR comment)
  --repo o/name   link findings to scriptsold.com/repo/o/name (default: $GITHUB_REPOSITORY, or the repository on
                  GitLab CI, Bitbucket Pipelines or Azure Pipelines; a GitHub, GitLab, Bitbucket or Azure DevOps
                  address works too)
  --offline       skip the end-of-life and vulnerability checks (nothing is sent anywhere)
  --fix           also show the rewrite for each dead API call that can be replaced in full, and the upgrade edits for each
                  runtime past end of life and each retired GitHub runner image (a preview: nothing is written)

Code never leaves this machine (an address is downloaded from GitHub, GitLab, Bitbucket or Azure DevOps and read in memory). Only package names and versions are sent to scriptsold.com for the end-of-life and vulnerability checks.
Exit code 1 when a finding fails the build. Ignore paths in .scriptsoldignore.`;

export async function main(argv, log = console.log) {
  let o;
  try { o = parseArgs(argv); } catch (e) { log(`scriptsold: ${e.message}`); return 2; }
  if (o.version) { log(VERSION); return 0; }
  if (o.help || !['scan', 'forecast'].includes(o.cmd)) { log(HELP); return o.help ? 0 : 2; }
  const picked = o.staged || o.files;
  const remote = picked ? null : remoteTarget(o.path);
  if (remote) return scanRemote(o, remote, log);
  // Row 6042: one file (an SBOM, a lockfile, any dependency or code file) is scanned on its own.
  let one = null;
  if (!picked && existsSync(resolve(o.path)) && statSync(resolve(o.path)).isFile()) {
    one = resolve(o.path);
    const base = one.split(/[\\/]/).pop();
    let head = '';
    try { head = readFileSync(one, 'utf8').slice(0, 200000); } catch { head = ''; }
    // by its name, or by its content only when that content is an SBOM (a stray text file is not read as requirements)
    if (!fileRole(base) && kindOf(base, head) !== 'sbom') { log(`scriptsold: ${o.path} is not a dependency file, an SBOM or a code file this tool reads`); return 2; }
  }
  const root = resolve(picked ? '.' : one ? dirname(one) : o.path);
  if (!existsSync(root) || !statSync(root).isDirectory()) { log(`scriptsold: ${o.path} is not a folder${/^(https?:\/\/|git@)/i.test(o.path) ? ' (only github.com, gitlab.com, bitbucket.org and dev.azure.com addresses are read)' : ''}`); return 2; }
  const ignoreText = IGNORE_FILES.map((f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } }).join('\n');
  const ignore = makeIgnore(ignoreText);
  let names = null;
  if (o.staged) {
    try { names = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\u0000').filter(Boolean); }
    catch { log('scriptsold: --staged needs a git repository'); return 2; }
  } else if (one) names = [one.split(/[\\/]/).pop()];
  else if (o.files) names = o.files.map((f) => relative(root, resolve(f)).split('\\').join('/')).filter((f) => f && !f.startsWith('..'));
  // A single file named on the command line is read even when its name says nothing (an SBOM saved as export.json).
  // Row 6228: a named JSON file stays a dependency file (an SBOM by any name); report() reads it for model ids too.
  const list = one ? [{ path: names[0], role: fileRole(names[0]) === 'code' ? 'code' : 'manifest' }] : names ? pickFiles(names, ignore, root, o.staged) : walk(root, ignore);
  // --staged reads the staged copy (git show :path), so edits not yet added can neither hide nor add a finding.
  const readStaged = (p) => execFileSync('git', ['show', `:${p}`], { cwd: root, encoding: 'utf8', maxBuffer: MAX_FILE_BYTES * 2 });
  const read = (f) => { try { const t = o.staged ? readStaged(f.path) : readFileSync(join(root, f.path), 'utf8'); return t.length > MAX_FILE_BYTES || t.slice(0, 8000).includes('\u0000') ? null : { path: f.path, text: t }; } catch { return null; } };
  const code = list.filter((f) => f.role === 'code' || f.role === 'config').map(read).filter(Boolean);
  const mf = list.filter((f) => f.role === 'manifest').map(read).filter(Boolean);
  // Row 6041: the workflow files, for the --fix upgrade preview (node-version, python-version, runs-on).
  let wf = [];
  if (o.fix) { const d = join(root, '.github', 'workflows'); try { wf = readdirSync(d).filter((n) => /\.ya?ml$/i.test(n)).slice(0, 20).map((n) => read({ path: `.github/workflows/${n}` })).filter(Boolean); } catch { wf = []; } }
  return report(o, code, mf, log, null, wf);
}

// Rows 6032, 6046: a public GitHub, GitLab, Bitbucket or Azure DevOps repository by address, read from its archive in memory.
async function scanRemote(o, t, log) {
  let got;
  try { got = await fetchArchive(t, { ua: UA }); } catch (e) { log(`scriptsold: ${e.message}`); return 2; }
  const byPath = new Map(got.files.map((f) => [f.path, f]));
  const ignore = makeIgnore(IGNORE_FILES.map((f) => (byPath.has(f) ? byPath.get(f).data.toString('utf8') : '')).join('\n'));
  const code = [];
  const mf = [];
  for (const f of got.files) {
    if (code.length + mf.length >= MAX_FILES) break;
    if (ignore(f.path) || f.data.length > MAX_FILE_BYTES) continue;
    const role = fileRole(f.path);
    if (!role) continue;
    const text = f.data.toString('utf8');
    if (text.slice(0, 8000).includes('\u0000')) continue;
    (role === 'manifest' ? mf : code).push({ path: f.path, text });
  }
  if (!o.repo) o.repo = repoKey(t);
  const wf = got.files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f.path) && f.data.length <= MAX_FILE_BYTES).slice(0, 20).map((f) => ({ path: f.path, text: f.data.toString('utf8') }));
  return report(o, code, mf, log, blobLink(t, got.sha), wf);
}

// Everything after the files are read: the same for a folder, --files, --staged and an address.
// Row 6067: `scriptsold forecast`, the same files read the same way, the forecast of public/scan/forecast.js.
async function forecastReport(o, code, mf, log) {
  const { registry } = await loadRegistry(o.offline);
  const today = new Date().toISOString().slice(0, 10);
  const one = async (job) => { const r = await check([job]); return r.failed ? null : { packages: r.packages, runtimes: r.runtimes, checked_on: r.checked_on }; };
  const f = await forecastFiles([...mf, ...code], { registry, today, max: 400, check: o.offline ? async () => ({ packages: [], runtimes: [], checked_on: today }) : one });
  if (o.json) log(JSON.stringify({ version: VERSION, model: f.model, checked_on: f.today, project: f.project, dies_for_sure: f.lanes.sure, likely: f.lanes.likely, safe_for_now: f.lanes.safe, no_sign: f.quiet, read: f.read }, null, 1));
  else log(forecastText(f));
  return 0;
}

async function report(o, code, mf, log, remoteLink, workflows = []) {
  if (o.cmd === 'forecast') return forecastReport(o, code, mf, log);
  const { registry } = await loadRegistry(o.offline);
  const todayIso = new Date().toISOString().slice(0, 10);
  const manifests = readManifests(mf);
  const answers = o.offline ? { packages: [], runtimes: [] } : await check(checkJobs(manifests));
  // Row 6228: JSON dependency files (package.json) are also read for AI model ids, like any JSON file.
  const findings = sortFindings([...apiFindings([...code, ...mf.filter((f) => /\.json$/i.test(f.path))], registry, { repo: o.repo }), ...dependencyFindings(manifests, answers, { repo: o.repo })]);
  const failing = new Set(findings.filter((f) => failsBuild(f, o.failOn, o.days, todayIso)));
  const risk = cliRisk(findings, manifests, answers);
  const scanned = { code: code.length, manifests: manifests.length };
  const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
  // On a pull request GITHUB_SHA is a temporary merge commit; the Action passes the head commit so links keep working.
  const sha = process.env.SCRIPTSOLD_SHA || process.env.GITHUB_SHA;
  // Row 6032: an address scan links to the scanned commit; GitLab CI to <server>/<project>/-/blob/<sha>/...
  const enc = (file) => file.split('/').map(encodeURIComponent).join('/');
  const gitlabCi = Boolean(!process.env.GITHUB_ACTIONS && process.env.GITLAB_CI && process.env.CI_PROJECT_PATH && process.env.CI_COMMIT_SHA);
  // Row 6046: Bitbucket Pipelines and Azure Pipelines (Azure Repos) link to the built commit on their host
  const e = process.env;
  const bbCi = Boolean(!e.GITHUB_ACTIONS && e.BITBUCKET_REPO_FULL_NAME && e.BITBUCKET_COMMIT);
  const azT = !e.GITHUB_ACTIONS && e.TF_BUILD && e.BUILD_REPOSITORY_PROVIDER === 'TfsGit' && e.BUILD_SOURCEVERSION && e.BUILD_REPOSITORY_URI ? remoteTarget(e.BUILD_REPOSITORY_URI) : null;
  const fileLink = remoteLink
    || (gitlabCi ? (file, line) => `${process.env.CI_SERVER_URL || 'https://gitlab.com'}/${process.env.CI_PROJECT_PATH}/-/blob/${process.env.CI_COMMIT_SHA}/${enc(file)}#L${line}`
      : bbCi ? blobLink({ host: 'bitbucket', path: e.BITBUCKET_REPO_FULL_NAME }, e.BITBUCKET_COMMIT)
        : azT && azT.host === 'azure' ? blobLink(azT, e.BUILD_SOURCEVERSION)
          : o.repo && sha && !/^(gitlab\.com|bitbucket\.org|dev\.azure\.com)\//.test(o.repo) ? (file, line) => `${server}/${o.repo}/blob/${sha}/${enc(file)}#L${line}` : () => null);
  if (o.sarif) writeFileSync(o.sarif, JSON.stringify(sarif(findings, { failing, todayIso, risk }), null, 1));
  if (o.markdown) writeFileSync(o.markdown, `${markdownReport(findings, { failing, todayIso, scanned, fileLink, failOn: o.failOn, days: o.days, risk })}\n`);
  const fix = o.fix ? fixPreview(findings, code, registry, loadFixRegistry()) : null;
  const ups = o.fix ? upgradePreview(answers, [...mf, ...workflows], code, todayIso) : [];
  if (o.json) log(JSON.stringify({ version: VERSION, checked_on: todayIso, scanned, failing: failing.size, unchecked: answers.failed || 0, risk_score: riskJson(risk), findings: findings.map((f) => ({ ...f, fails: failing.has(f) })), ...(fix ? { fix_preview: fix, upgrade_preview: ups } : {}) }, null, 1));
  else {
    log(textReport(findings, { failing, todayIso, scanned, risk }));
    if (answers.failed) log(`(${answers.failed} packages or runtimes could not be checked this time.)`);
    if (fix) log(fixText(fix));
    if (ups.length) log(upgradeText(ups));
  }
  return failing.size ? 1 : 0;
}
