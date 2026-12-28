// Row 5919: Scriptsold projects. Served on scriptsold.com/projects/ (and watch.scriptsold.com/projects/, same code).
//   GET    /projects/api/me                          the signed-in address, the limits and the projects
//   POST   /projects/api/signin | session | confirm | logout   the Sunset Watch sign-in, with links back to /projects/
//   POST   /projects/api/projects                    save a project { kind: repo|site|manifest, target, files, packages, runtimes }
//   POST   /projects/api/projects/<id>/rescan        check it again now (at most every PROJECT_RESCAN_MINUTES)
//   POST   /projects/api/projects/<id>/watch         { on } email when something in it changes (free plan: PROJECTS_WATCH_FREE)
//   POST   /projects/api/projects/<id>/share         { on } a public read-only link, not indexed
//   POST   /projects/api/projects/<id>/fixit         { on } Fix-it pull requests for a repository (row 5965; 404 while FIXIT_ENABLED is off)
//   POST   /projects/api/projects/<id>/runtime-key   { on } Runtime Watch key, shown once (row 6010; src/api/runtime.js)
//   DELETE /projects/api/projects/<id>
//   GET    /projects/api/projects/<id>/export.csv | export.pdf | export.cdx.json | export.spdx.json (row 6227)
//   GET    /projects/api/projects/<id>/compliance | POST: the DORA and CRA fields only the company knows (row 6227,
//          src/api/compliance.js); export.dora.xlsx | export.dora.zip: the register of information (Pro and Team)
//   GET    /projects/api/projects/<id>/dependencies | POST, export.dependencies.csv: "Everything you depend on" (row 6256,
//          src/api/dependencies.js): code, website, hand-added tools, one deduplicated list with end dates and their sources
//   GET    /projects/share/<token>  and  /projects/share/<token>/export.*   the shared page and its exports
// Pasted code is never sent here: a manifest project keeps the file names and the package names and versions only.
import { apiError, htmlResponse, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { createLimiter } from '../lib/limits.js';
import { randomToken } from '../lib/crypto.js';
import { isoDate, nowIso } from '../lib/time.js';
import { cleanVendorDomain, vendorHealthFor } from '../lib/vendor-risk.js';
import { readGameTarget } from '../lib/aftergame.js';
import { checkAddress } from './site-scan.js';
import { counts, projectLimits, ATTENTION } from '../lib/project-check.js';
import { recheckAndRecord } from '../jobs/projects.js';
import { fileBase, projectCsv, projectCycloneDx, projectPdf, projectSpdx } from '../lib/project-export.js';
import { buildExitPack } from '../lib/exit-pack.js';   // row 6137
import { REPLACEMENT_OPTIONS } from '../generated/replacement-options.js';
import { PACKAGE_REPLACEMENTS } from '../generated/package-replacements.js';
import { withEstimates, RULES, estimateLine } from '../lib/project-estimate.js';
import { esc } from '../emails/common.js';
import { setFixit } from './fixit.js';
import { parseRepoTarget, isGitHubTarget, repoHostName, repoWebUrl } from '../lib/repo-host.js';
import { fixitConfigured } from '../lib/fixit-github.js';
import { setRuntimeKey, signalsByProject } from './runtime.js';
import { projectRisk, openFindings } from '../lib/project-risk.js';
import { projectFutures, futuresHtml } from '../lib/project-futures.js';   // row 6067
import { routeFleet, brandForPdf } from './fleet.js';
import { routeAgency } from './agency.js';   // row 6258
import { routeMoves, moveFilesFor } from './moves.js';   // row 6260
import { billingStatus, changeTeam, openFix, openPortal, startCheckout, stripeWebhook } from './billing.js';
import { registerRows, registerCsv } from '../lib/exit-pack.js';
import { answersOf, lookups } from '../lib/where-used.js';   // row 7189
import { REGISTRY } from '../generated/registry.js';
import { RETIREMENTS, RETIREMENTS_PAST } from '../generated/retirements.js';
import { getCompliance, saveCompliance, packInputs, recordPack, exportRegister, exportRegisterAll } from './compliance.js';   // row 6227
import { getDependencies, saveDependencies, exportDependencies, resultWithDependencies } from './dependencies.js';   // row 6256
import { doomOf } from './doomsday.js';   // row 6177: a watched company shows its Doomsday verdict
import { PLAN_NAMES, isCompanyKind, limitsOf, planOf, planOfId, upgradeError, watchLimit } from '../lib/plan.js';   // row 6169
import { mainNav } from '../lib/main-nav.js';   // release 12-23: one menu

const upgrade = (message, need) => json(upgradeError(message, need), 403);
const kindSql = (kind) => (isCompanyKind(kind) ? "kind IN ('vendor', 'game')" : "kind NOT IN ('vendor', 'game')");

export const SHARE_ORIGIN = 'https://scriptsold.com';
// Checks that reach other sites (GitHub, registries, a website) per person per hour, per Worker instance.
export const checkLimiter = createLimiter({ max: 30, windowMs: 3600 * 1000 });
const ECOS = new Set(['npm', 'pypi', 'gem', 'composer', 'cargo', 'maven', 'go']);
const NAME_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/:~+-]{0,213}$/;
const VERSION_RE = /^[0-9A-Za-z.+_-]{0,64}$/;
const PRODUCT_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const FILE_RE = /^[^\u0000-\u001f<>]{1,200}$/;

async function signedIn(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in to see your projects.') };
}

// Row 6032: GitHub (owner/repo) or a public GitLab project (gitlab.com/<path>); row 6046: bitbucket.org/<ws>/<repo>,
// dev.azure.com/<org>/<project>/_git/<repo>; src/lib/repo-host.js
export { parseRepoTarget };

const LOOK = lookups({ apis: [...REGISTRY.apis, ...RETIREMENTS, ...RETIREMENTS_PAST] }, { apis: REPLACEMENT_OPTIONS });
export function summary(p, { full = false, fixit = false, signals, vendors } = {}) {
  const r = p.result_json ? JSON.parse(p.result_json) : null;
  const est = withEstimates(r ? r.items : [], r?.checked_at);
  const items = est.items;
  // Row 7189: next to each thing that needs a look, where this project uses it (linked), what it does there and what to do.
  const shown = (full ? items : items.filter((i) => ATTENTION.has(i.status) || i.status === 'behind')).map((i) => (ATTENTION.has(i.status) || i.status === 'behind' ? { ...i, answers: answersOf(i, p, LOOK) } : i));
  return {
    id: p.id,
    kind: p.kind,
    name: p.name,
    target: p.target,
    files: p.kind === 'manifest' ? (JSON.parse(p.inputs_json || '{}').files || []) : undefined,
    checked_at: p.checked_at,
    check_error: p.check_error,
    watched: Boolean(p.watched),
    share_url: p.share_token ? `${SHARE_ORIGIN}/projects/share/${p.share_token}` : null,
    // Row 5965: only while Fix-it is turned on for the site, and only for repositories.
    fixit: fixit && p.kind === 'repo' && isGitHubTarget(p.target) ? { on: Boolean(p.fixit_enabled) } : undefined,   // rows 6032, 6046: Fix-it opens GitHub pull requests only
    counts: counts(items),
    // Row 6042: the same risk score as the Scan page, and the findings still open, for repositories and websites alike.
    risk_score: r ? projectRisk(items).score : null,
    open_findings: r ? openFindings(items) : null,
    items_total: items.length,
    items: shown,
    notes: r ? r.notes : [],
    partial: Boolean(r && r.partial),
    estimate_total: est.total,
    estimate_rules: est.total ? RULES : undefined,
    // Row 6010: Runtime Watch, only on the owner's own page (never on a shared page).
    runtime: signals ? { has_key: Boolean(p.runtime_key_hash), signals } : undefined,
    // Row 6047: the health of the vendors behind the APIs and SDKs it calls.
    vendors: vendors || undefined,
    // Row 6067: Prescience, the chance each thing stops working within 6, 12 and 24 months (Dies for sure / Likely / Safe).
    futures: r ? projectFutures(items, { checked_at: r.checked_at || p.checked_at, vendors, signals }) : null,
  };
}

// Row 6047: Vendor health, one line per vendor (healthy / watch / at risk), the dated signs with their records, the named
// replacement. Shared page and PDF only; the owner's page draws it from summary().vendors.
const TIER_CLASS = { healthy: 'ok', watch: 'behind', at_risk: 'scheduled', unknown: 'unknown' };
export function vendorHealthHtml(vendors) {
  if (!vendors || !vendors.length) return '';
  const li = vendors.map((v) => `<li><span class="st st-${TIER_CLASS[v.tier] || 'unknown'}" title="${esc(v.tip)}">${esc(v.label)}</span> <strong>${esc(v.name)}</strong> <span class="muted">(${esc(v.domain)}${v.via ? `, ${esc(String(v.via).replace(/^package /, 'package '))}` : ''})</span>${v.signals.length ? `: ${v.signals.slice(0, 4).map((s) => `${esc(s.label)}${s.date ? ` ${esc(s.date)}` : ''}${s.url ? ` <a href="${esc(s.url)}" rel="noopener nofollow" title="The public record behind this sign">Record</a>` : ''}`).join('; ')}` : ''}${v.replacement ? `. Named replacement: ${v.replacement.url ? `<a href="${esc(v.replacement.url)}" rel="noopener nofollow">${esc(v.replacement.name)}</a>` : esc(v.replacement.name)}` : ''} <span class="muted small" title="The vendor's own price, docs, changelog and status pages, read once a week">Last checked pages: ${Number(v.pages_checked) || 0}</span></li>`).join('');
  return `<h2 id="vendor-health" title="The companies behind the APIs and SDKs this project calls, checked once a week">Vendor health</h2><ul class="vendor-health">${li}</ul><p class="muted small">From public filings and company signals, checked once a week. Signals, not an announcement: nothing here says a vendor is closing.</p>`;
}

const listProjects = async (ctx, subId) => (await ctx.db.prepare('SELECT * FROM projects WHERE subscriber_id = ? ORDER BY id DESC').bind(subId).all()).results;

// Row 6177: the same verdict and findings as the company's Doomsday page, from stored data only (no lookup is made
// here). At most DOOM_MAX companies per answer; the rest link to their page.
const DOOM_MAX = 60;
export async function doomsFor(ctx, list) {
  const out = new Map();
  for (const p of list.filter((x) => x.kind === 'vendor').slice(0, DOOM_MAX)) {
    try {
      const d = await doomOf(ctx, p.target);
      out.set(p.id, { tier: d.doom.tier, label: d.doom.label, findings: d.doom.findings.filter((f) => f.sign).slice(0, 4).map((f) => ({ text: f.text, date: f.date || null, url: f.url || null })) });
    } catch { /* the card still shows its vendor health */ }
  }
  return out;
}

export async function projectsMe(ctx, request) {
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  const plan = await planOf(ctx, s.sub);
  const pl = limitsOf(plan);
  const sig = await signalsByProject(ctx, s.sub.id);
  const list = await listProjects(ctx, s.sub.id);
  const vh = await vendorHealthFor(ctx, list, isoDate(ctx));
  const doom = await doomsFor(ctx, list);
  return json({ email: s.sub.email, plan, plan_name: PLAN_NAMES[plan], limits: { projects: pl.savedProjects, watched: pl.watchedProjects, companies: pl.watchedCompanies, exit_pack: pl.exitPack, webhook: pl.webhook }, projects: list.map((p) => ({ ...summary(p, { fixit: fixitConfigured(ctx.env), signals: sig[p.id] || [], vendors: vh[p.id] || [] }), ...(doom.has(p.id) ? { doom: doom.get(p.id) } : {}) })), ...(plan === 'team' ? { team_projects: await teamProjects(ctx, s.sub) } : {}) });
}

// Row 6169: a Team member sees the owner's projects (the shared board), read only.
async function teamProjects(ctx, sub) {
  const owners = (await ctx.db.prepare("SELECT o.id, o.email FROM team_members m JOIN subscribers o ON o.id = m.owner_id AND o.plan = 'team' WHERE m.email = ?").bind(sub.email).all()).results;
  const out = [];
  for (const o of owners) for (const p of await listProjects(ctx, o.id)) out.push({ ...summary(p), owner: o.email });
  return out;
}

// GET /projects/api/register.csv (Team): one register of every outside API, company, package and runtime across the
// account's projects (and, for a member, the team owner's), for audits and register-of-information work.
export async function registerExport(ctx, request, format = 'csv') {
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  if (await planOf(ctx, s.sub) !== 'team') return upgrade('The register export across all projects comes with Team.', 'team');
  // Row 6227: the register of information (DORA) for the whole account: this subscriber's own projects, one entity
  if (format !== 'csv') return exportRegisterAll(ctx, s.sub, (await listProjects(ctx, s.sub.id)).filter((p) => !isCompanyKind(p.kind)), format);
  const owners = (await ctx.db.prepare("SELECT o.id FROM team_members m JOIN subscribers o ON o.id = m.owner_id AND o.plan = 'team' WHERE m.email = ?").bind(s.sub.email).all()).results.map((r) => r.id);
  const rows = [];
  for (const id of [s.sub.id, ...owners]) for (const p of await listProjects(ctx, id)) {
    const r = await resultWithDependencies(ctx, p);   // row 6256: with the linked website and the hand-added tools
    for (const row of registerRows(r, { apiOptions: REPLACEMENT_OPTIONS, packageReplacements: PACKAGE_REPLACEMENTS })) rows.push({ ...row, where_used: [p.name, row.where_used].filter(Boolean).join(': ') });
  }
  const csv = registerCsv(rows, { project: 'All projects', source: '', checked_at: '', generated_at: nowIso(ctx) });
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="scriptsold-register-${isoDate(ctx)}.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
}

function readManifestInputs(v) {
  const files = Array.isArray(v.files) ? v.files : [];
  const packages = Array.isArray(v.packages) ? v.packages : [];
  const runtimes = Array.isArray(v.runtimes) ? v.runtimes : [];
  if (!files.length || files.length > 40 || files.some((f) => typeof f !== 'string' || !FILE_RE.test(f))) return { error: 'Choose 1 to 40 dependency files.' };
  if (packages.length > 400 || runtimes.length > 50) return { error: 'At most 400 packages and 50 runtimes in one project.' };
  if (!packages.length && !runtimes.length) return { error: 'No packages or runtimes were read from those files.' };
  for (const p of packages) if (!p || !ECOS.has(p.eco) || typeof p.name !== 'string' || !NAME_RE.test(p.name) || !VERSION_RE.test(String(p.version ?? ''))) return { error: 'One package name is not readable.' };
  for (const r of runtimes) if (!r || typeof r.product !== 'string' || !PRODUCT_RE.test(r.product) || !VERSION_RE.test(String(r.version ?? ''))) return { error: 'One runtime is not readable.' };
  return {
    files: [...new Set(files)],
    packages: packages.map((p) => ({ eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact) })),
    runtimes: runtimes.map((r) => ({ product: r.product, version: String(r.version || '') })),
  };
}

export async function createProject(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const s = await signedIn(ctx, request);
  if (s.response) return s.response;
  const body = await readJson(request, 60000);
  if (body.response) return body.response;
  const v = body.value;
  const plan = await planOf(ctx, s.sub);
  const saved = limitsOf(plan).savedProjects;
  const have = Number(await ctx.db.prepare('SELECT count(*) AS n FROM projects WHERE subscriber_id = ?').bind(s.sub.id).first('n'));
  if (have >= saved) return plan === 'team' ? apiError(403, `An account keeps up to ${saved} projects. Delete one to add another.`) : upgrade(`${PLAN_NAMES[plan]} keeps up to ${saved} projects. Delete one, or upgrade to keep more.`, plan === 'pro' ? 'team' : 'pro');
  let kind = v.kind;
  let name;
  let target;
  let inputs = {};
  if (kind === 'repo') {
    target = parseRepoTarget(v.target);
    if (!target) return apiError(400, 'Enter a public GitHub, GitLab, Bitbucket or Azure DevOps repository, for example https://github.com/owner/repository, https://bitbucket.org/workspace/repository or https://dev.azure.com/org/project/_git/repository.');
    name = target;
  } else if (kind === 'site') {
    const addr = checkAddress(v.target);
    if (addr.error) return apiError(400, addr.error);
    target = addr.url.toString();
    name = addr.domain;
  } else if (kind === 'manifest') {
    inputs = readManifestInputs(v);
    if (inputs.error) return apiError(400, inputs.error);
    target = '';
    const n = typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 120) : inputs.files.join(', ');
    name = n.length > 120 ? `${n.slice(0, 117)}...` : n;
  } else if (kind === 'vendor') {
    // Row 6064: "Watch this company" from the Doomsday Check: the company's domain, watched for vendor-health signs.
    target = cleanVendorDomain(v.target);
    if (!target) return apiError(400, 'Enter the company\'s website, for example stripe.com.');
    name = target;
  } else if (kind === 'game') {
    // Row 6095: "Warn me before the servers close" from Aftergame: a game we list (its slug) or one with its publisher's site.
    const g = await readGameTarget(ctx, v);
    if (g.error) return apiError(400, g.error);
    ({ target, name, inputs } = g);
  } else return apiError(400, 'Choose what to save: a GitHub, GitLab, Bitbucket or Azure DevOps repository, a website or dependency files.');
  if (kind !== 'manifest') {
    const dup = await ctx.db.prepare('SELECT id FROM projects WHERE subscriber_id = ? AND kind = ? AND target = ?').bind(s.sub.id, kind, target).first();
    if (dup) return apiError(409, 'This is already one of your projects.');
  }
  if (!checkLimiter.hit(`sub:${s.sub.id}`, ctx.now())) return apiError(429, 'Too many checks this hour. Try again later.', { 'retry-after': '3600' });
  const iso = nowIso(ctx);
  const r = await ctx.db.prepare('INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *').bind(s.sub.id, kind, name, target, JSON.stringify(inputs), iso, iso).all();
  const project = r.results[0];
  // Row 6042: "Watch this website" (or repository) when saving: the same free-plan limit as the Watch button.
  let watchNote;
  if (v.watch === true) {
    const w = watchLimit(plan, kind);
    const others = Number(await ctx.db.prepare(`SELECT count(*) AS n FROM projects WHERE subscriber_id = ? AND watched = 1 AND ${kindSql(kind)}`).bind(s.sub.id).first('n'));
    if (others >= w.max) watchNote = `Saved, but not watched: ${PLAN_NAMES[plan]} has ${w.what}. Turn Watch off on another one first${plan === 'team' ? '' : ', or upgrade'}.`;
    else { await ctx.db.prepare('UPDATE projects SET watched = 1 WHERE id = ?').bind(project.id).run(); project.watched = 1; }
  }
  await recheckAndRecord(ctx, project);
  const fresh = await ctx.db.prepare('SELECT * FROM projects WHERE id = ?').bind(project.id).first();
  return json({ ok: true, project: summary(fresh), ...(watchNote ? { watch_note: watchNote, ...(plan === 'team' ? {} : { upgrade: upgradeError('', watchLimit(plan, kind).need).upgrade }) } : {}) }, 201);
}

async function ownProject(ctx, request, id, { write = true } = {}) {
  if (write && !sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const s = await signedIn(ctx, request);
  if (s.response) return s;
  const p = await ctx.db.prepare('SELECT * FROM projects WHERE id = ? AND subscriber_id = ?').bind(Number(id), s.sub.id).first();
  return p ? { sub: s.sub, p } : { response: apiError(404, 'There is no such project in your account.') };
}

export async function rescanProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  const limits = projectLimits(ctx.env);
  if (o.p.checked_at && Date.parse(o.p.checked_at) > ctx.now() - limits.rescanMinutes * 60000) return apiError(429, `This project was checked less than ${limits.rescanMinutes} minutes ago. Try again a little later.`);
  if (!checkLimiter.hit(`sub:${o.sub.id}`, ctx.now())) return apiError(429, 'Too many checks this hour. Try again later.', { 'retry-after': '3600' });
  const r = await recheckAndRecord(ctx, o.p);
  const fresh = await ctx.db.prepare('SELECT * FROM projects WHERE id = ?').bind(o.p.id).first();
  return json({ ok: !r.error, error: r.error || undefined, changes: r.changes, project: summary(fresh) }, r.error ? 422 : 200);
}

export async function watchProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const on = body.value.on === true;
  if (on && !o.p.watched) {
    const plan = await planOf(ctx, o.sub);
    const w = watchLimit(plan, o.p.kind);
    const others = (await ctx.db.prepare(`SELECT name FROM projects WHERE subscriber_id = ? AND watched = 1 AND id != ? AND ${kindSql(o.p.kind)}`).bind(o.sub.id, o.p.id).all()).results;
    if (others.length >= w.max) {
      const msg = `${PLAN_NAMES[plan]} has ${w.what}. Turn Watch off on ${others.slice(0, 5).map((x) => x.name).join(', ')}${others.length > 5 ? ' or another' : ''} first${plan === 'team' ? '' : ', or upgrade'}.`;
      return plan === 'team' ? apiError(403, msg) : upgrade(msg, w.need);
    }
  }
  await ctx.db.prepare('UPDATE projects SET watched = ?, updated_at = ? WHERE id = ?').bind(on ? 1 : 0, nowIso(ctx), o.p.id).run();
  return json({ ok: true, project: summary({ ...o.p, watched: on ? 1 : 0 }) });
}

export async function shareProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const token = body.value.on === true ? (o.p.share_token || randomToken()) : null;
  await ctx.db.prepare('UPDATE projects SET share_token = ?, updated_at = ? WHERE id = ?').bind(token, nowIso(ctx), o.p.id).run();
  return json({ ok: true, project: summary({ ...o.p, share_token: token }) });
}

export async function fixitProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const on = body.value.on === true;
  if (!isGitHubTarget(o.p.target)) return apiError(400, `Fix-it opens pull requests on GitHub only. ${/^[AEIOU]/.test(repoHostName(o.p.target)) ? 'An' : 'A'} ${repoHostName(o.p.target)} repository is checked and watched, without Fix-it.`);   // rows 6032, 6046
  const r = await setFixit(ctx, o.p, on, nowIso(ctx));
  if (r.error) return apiError(r.error[0], r.error[1]);
  return json({ ok: true, install_url: r.install_url, project: summary({ ...o.p, fixit_enabled: on ? 1 : 0 }, { fixit: true }) });
}

export async function runtimeKeyProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const r = await setRuntimeKey(ctx, o.p, body.value.on === true);
  return json({ ok: true, key: r.key, project: summary({ ...o.p, runtime_key_hash: r.key ? 'set' : null }, { fixit: fixitConfigured(ctx.env), signals: (await signalsByProject(ctx, o.sub.id))[o.p.id] || [] }) }, 200, { 'cache-control': 'no-store' });
}

export async function deleteProject(ctx, request, id) {
  const o = await ownProject(ctx, request, id);
  if (o.response) return o.response;
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM projects WHERE id = ?').bind(o.p.id),
    ctx.db.prepare('DELETE FROM project_changes WHERE project_id = ? AND outbox_id IS NULL').bind(o.p.id),
    ctx.db.prepare('DELETE FROM runtime_signals WHERE project_id = ?').bind(o.p.id),
    ctx.db.prepare("DELETE FROM vendor_notice_reach WHERE kind = 'project' AND ref_id = ?").bind(o.p.id),   // row 6225
    ctx.db.prepare('DELETE FROM compliance_fields WHERE project_id = ?').bind(o.p.id),   // row 6227
    ctx.db.prepare('DELETE FROM compliance_packs WHERE project_id = ?').bind(o.p.id),
  ]);
  return json({ ok: true });
}

export function exportResponse(p, format, brand = null, vendors = null, owner = null, { extraFiles = [] } = {}) {
  const r = p.result_json ? JSON.parse(p.result_json) : { items: [], notes: [], checked_at: null };
  const base = fileBase(p);
  const common = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' };
  if (format === 'csv') return new Response(projectCsv(p, r), { headers: { ...common, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${base}.csv"` } });
  if (format === 'cdx.json') return new Response(JSON.stringify(projectCycloneDx(p, r), null, 2), { headers: { ...common, 'content-type': 'application/vnd.cyclonedx+json; charset=utf-8', 'content-disposition': `attachment; filename="${base}.cdx.json"` } });
  if (format === 'spdx.json') return new Response(JSON.stringify(projectSpdx(p, r), null, 2), { headers: { ...common, 'content-type': 'application/spdx+json; charset=utf-8', 'content-disposition': `attachment; filename="${base}.spdx.json"` } });
  if (format === 'pdf') return new Response(projectPdf(p, r, brand, vendors), { headers: { ...common, 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${base}.pdf"` } });
  if (format === 'exit-pack.zip') return exitPackResponse(p, r, base, common, owner, extraFiles);
  return apiError(404, 'There is no such export.');
}

// Row 6137: the exit-plan evidence pack (register, exit plans, SHA-256 manifest and hash chain), one zip.
// Row 6227: the owner's pack (owner = { ctx, sub }) also carries the DORA register, the CRA file and the supplier
// evidence from the fields the company saved, chained to the previous quarter's pack. A shared link's pack never
// does: those fields (LEI, contracts, costs) stay with the account.
// Row 6260: extraFiles (moves.json) go into the pack, its manifest and hash chain.
async function exitPackResponse(p, r, base, common, owner = null, extraFiles = []) {
  const generatedAt = owner ? nowIso(owner.ctx) : new Date().toISOString();
  const compliance = owner ? await packInputs(owner.ctx, owner.sub.id, p, generatedAt) : null;
  // Row 6256: the owner's register and exit plans read "Everything you depend on": the linked website and the tools
  // added by hand too. A shared link's pack keeps the checked items only (hand-added costs and owners stay private).
  if (owner) r = await resultWithDependencies(owner.ctx, p, r);
  const pack = await buildExitPack(p, r, { generatedAt, apiOptions: REPLACEMENT_OPTIONS, packageReplacements: PACKAGE_REPLACEMENTS, extraFiles, ...(compliance ? { compliance, previousPack: compliance.previous?.pack_hash || null } : {}) });
  if (compliance) await recordPack(owner.ctx, p.id, pack, compliance.previous);
  return new Response(pack.zip, { headers: { ...common, 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${base}-exit-pack.zip"`, 'x-pack-hash': pack.pack_hash, ...(pack.quarter ? { 'x-pack-quarter': pack.quarter } : {}) } });
}

export async function exportProject(ctx, request, id, format) {
  const o = await ownProject(ctx, request, id, { write: false });
  if (o.response) return o.response;
  if (format === 'exit-pack.zip' && !limitsOf(await planOf(ctx, o.sub)).exitPack) return upgrade('The exit-plan evidence pack comes with Pro and Team.', 'pro');
  if (format === 'dependencies.csv') return isCompanyKind(o.p.kind) ? apiError(404, 'There is no such export.') : exportDependencies(ctx, o, fileBase(o.p));   // row 6256: every plan
  if (format.startsWith('dora.')) {
    if (isCompanyKind(o.p.kind)) return apiError(404, 'There is no such export.');   // row 6227: the register of information, with the exit-plan pack's plans
    if (!limitsOf(await planOf(ctx, o.sub)).exitPack) return upgrade('The register of information export comes with Pro and Team, with the exit-plan pack.', 'pro');
    return exportRegister(ctx, o, format, fileBase(o.p));
  }
  if (format === 'exit-pack.zip' && !isCompanyKind(o.p.kind)) return exportResponse(o.p, format, null, null, { ctx, sub: o.sub }, { extraFiles: await moveFilesFor(ctx, o.p) });
  // Row 6043: the PDF carries the account's white-label settings when it has any.
  // Row 6260: the pack carries moves.json, the dated records of the finished moves this project was part of.
  return exportResponse(o.p, format, format === 'pdf' ? await brandForPdf(ctx, o.sub.id) : null, format === 'pdf' ? (await vendorHealthFor(ctx, [o.p], isoDate(ctx)))[o.p.id] : null, null, { extraFiles: format === 'exit-pack.zip' ? await moveFilesFor(ctx, o.p) : [] });
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const STATUS_WORDS = { ended: 'Ended', scheduled: 'Ending', moved: 'Moved', deprecated: 'Deprecated', vulnerable: 'Vulnerable', behind: 'Behind', ok: 'OK', unknown: 'Not checked' };

// Row 7189: the same three answers on the shared page.
const extA = (href, text) => (href ? `<a href="${esc(href)}" rel="noopener nofollow">${esc(text)}</a>` : esc(text));
function answersHtml({ answers: a }) {
  if (!a) return '';
  const where = a.places.length ? ` <span class="muted">Where: ${a.places.map((x) => extA(x.href, x.text)).join('; ')}${a.more > 0 ? ` and ${a.more} more` : ''}.${a.does ? ` ${esc(a.does)}` : ''}</span>` : '';
  return `${where}${a.advice ? ` What to do: ${a.advice.text ? `${esc(a.advice.text)} ` : ''}${a.advice.href ? `${extA(a.advice.href, a.advice.label)}.` : ''}` : ''}`;
}
export function renderSharePage(p, token, vendors = null) {
  const s = summary(p, { full: true, vendors });   // row 6067: vendor health feeds the futures too
  const rows = s.items.filter((i) => i.status !== 'ok' && i.status !== 'unknown');
  const fine = s.items.length - rows.length;
  const where = p.kind === 'vendor' ? esc(p.target) : p.kind === 'game' ? esc(p.name) : p.kind === 'repo' ? `<a href="${esc(repoWebUrl(p.target))}" rel="noopener nofollow">${esc(repoWebUrl(p.target).replace(/^https:\/\//, ''))}</a>` : p.kind === 'site' ? esc(p.target) : esc((s.files || []).join(', '));
  const exp = (f, label) => `<a class="btn-quiet" href="/projects/share/${token}/export.${f}" download title="Download this report as ${label}">${label}</a>`;
  const table = rows.length
    ? `<div class="table-wrap"><table class="deps-table"><thead><tr><th scope="col">Status</th><th scope="col">What</th><th scope="col">Date</th><th scope="col">Detail</th><th scope="col"><abbr title="${esc(RULES)}">Estimated work</abbr></th></tr></thead><tbody>${rows.map((i) => `<tr><td><span class="st st-${esc(i.status)}">${esc(STATUS_WORDS[i.status] || i.status)}</span></td><td>${esc(i.name)}${i.version ? ` ${esc(i.version)}` : ''}</td><td>${esc(i.date || '')}</td><td>${esc(i.note || '')}${answersHtml(i)}${i.url ? ` <a href="${esc(i.url)}" rel="noopener nofollow">Source</a>` : ''}</td><td>${i.estimate ? `<span title="${esc(estimateLine(i.estimate))}">${esc(`${i.estimate.verdict}: ${i.estimate.effort}`)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : '<p>Nothing ended, ending, moved, deprecated, vulnerable or behind its latest major among what was checked.</p>';
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(p.name)}: Scriptsold report</title>
<link rel="stylesheet" href="/scan/styles.css"><link rel="stylesheet" href="/scan/scan.css"><link rel="stylesheet" href="/projects/projects.css"></head>
<body><header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('projects')}</div></header>
<main id="main-content"><h1>${esc(p.name)}</h1>
<p class="sub">${where}. Checked ${esc(s.checked_at ? `${s.checked_at.slice(0, 16).replace('T', ' ')} UTC` : 'not yet')}. ${rows.length} finding${rows.length === 1 ? '' : 's'}, ${fine} item${fine === 1 ? '' : 's'} fine or not checked.</p>
${s.estimate_total ? `<p class="estimate-total" title="${esc(RULES)}">${esc(s.estimate_total.text)}</p>` : ''}
<p class="actions">${exp('pdf', 'PDF')} ${exp('csv', 'CSV')} ${exp('cdx.json', 'CycloneDX SBOM')} ${exp('exit-pack.zip', 'Exit-plan pack')}</p>
${table}
${futuresHtml(s.futures)}
${vendorHealthHtml(vendors)}
${(s.notes || []).map((n) => `<p class="muted small">${esc(n)}</p>`).join('')}
<p class="muted small">A read-only page its owner shared. Statuses come from vendor notices, package registries, endoflife.date and OSV.dev, as linked. <a href="/scan/">Scan your own code</a>.</p>
</main></body></html>`;
  return htmlResponse(body, 200, { 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
}

export async function sharedProject(ctx, request, token, format) {
  if (!TOKEN_RE.test(token)) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const p = await ctx.db.prepare('SELECT * FROM projects WHERE share_token = ?').bind(token).first();
  if (!p) return htmlResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not shared</title></head><body><p>This link is not shared any more, or never was.</p></body></html>', 404, { 'x-robots-tag': 'noindex' });
  const vendors = !format || format === 'pdf' ? (await vendorHealthFor(ctx, [p], isoDate(ctx)))[p.id] : null;
  if (format === 'exit-pack.zip' && !limitsOf(await planOfId(ctx, p.subscriber_id)).exitPack) return new Response('The exit-plan evidence pack comes with Pro and Team.', { status: 403, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  return format ? exportResponse(p, format, format === 'pdf' ? await brandForPdf(ctx, p.subscriber_id) : null, vendors) : renderSharePage(p, token, vendors);
}

// Path dispatch for /projects/api/* and /projects/share/*. -> a Response, or null when the path is not one of these.
export async function routeProjects(ctx, request, path, account) {
  const m = request.method;
  if (path === '/projects/api/me' && m === 'GET') return projectsMe(ctx, request);
  if (path === '/projects/api/signin' && m === 'POST') return account.signin(ctx, request);
  if (path === '/projects/api/session' && m === 'POST') return account.createSessionFromLink(ctx, request);
  if (path === '/projects/api/confirm' && m === 'POST') return account.confirm(ctx, request);
  if (path === '/projects/api/logout' && m === 'POST') return account.logout(ctx, request);
  if (path === '/projects/api/projects' && m === 'POST') return createProject(ctx, request);
  // Row 6169: plans and billing (src/api/billing.js), and Team's register export across every project.
  if (path === '/projects/api/billing' && m === 'GET') return billingStatus(ctx, request);
  if (path === '/projects/api/billing/checkout' && m === 'POST') return startCheckout(ctx, request);
  if (path === '/projects/api/billing/portal' && m === 'POST') return openPortal(ctx, request);
  if (path === '/projects/api/billing/fix' && m === 'POST') return openFix(ctx, request);   // row 7315
  if (path === '/projects/api/billing/team' && m === 'POST') return changeTeam(ctx, request);
  if (path === '/projects/api/billing/stripe-webhook' && m === 'POST') return stripeWebhook(ctx, request);
  if (path === '/projects/api/register.csv' && m === 'GET') return registerExport(ctx, request);
  if ((path === '/projects/api/register.dora.xlsx' || path === '/projects/api/register.dora.zip') && m === 'GET') return registerExport(ctx, request, path.slice(23));   // row 6227
  // Row 6260: the move tracker (src/api/moves.js), Team.
  const mv = await routeMoves(ctx, request, path);
  if (mv) return mv;
  let x = /^\/projects\/api\/projects\/(\d{1,12})(?:\/(rescan|watch|share|fixit|runtime-key|compliance|dependencies|export\.dependencies\.csv|export\.csv|export\.pdf|export\.cdx\.json|export\.spdx\.json|export\.dora\.xlsx|export\.dora\.zip|export\.exit-pack\.zip))?$/.exec(path);
  if (x) {
    const [, id, action] = x;
    if (!action && m === 'DELETE') return deleteProject(ctx, request, id);
    if (action === 'rescan' && m === 'POST') return rescanProject(ctx, request, id);
    if (action === 'watch' && m === 'POST') return watchProject(ctx, request, id);
    if (action === 'share' && m === 'POST') return shareProject(ctx, request, id);
    if (action === 'fixit' && m === 'POST') return fixitProject(ctx, request, id);
    if (action === 'runtime-key' && m === 'POST') return runtimeKeyProject(ctx, request, id);
    if (action === 'compliance' && (m === 'GET' || m === 'POST')) {   // row 6227
      const o = await ownProject(ctx, request, id, { write: m === 'POST' });
      if (o.response) return o.response;
      return m === 'GET' ? getCompliance(ctx, o) : saveCompliance(ctx, request, o);
    }
    if (action === 'dependencies' && (m === 'GET' || m === 'POST')) {   // row 6256
      const o = await ownProject(ctx, request, id, { write: m === 'POST' });
      if (o.response) return o.response;
      if (isCompanyKind(o.p.kind)) return apiError(404, 'A watched company has no dependency list; open it from a code or website project.');
      return m === 'GET' ? getDependencies(ctx, o) : saveDependencies(ctx, request, o);
    }
    if (action && action.startsWith('export.') && m === 'GET') return exportProject(ctx, request, id, action.slice(7));
    return apiError(405, 'That method is not allowed here.');
  }
  x = /^\/projects\/share\/([^/]+)(?:\/export\.(csv|pdf|cdx\.json|spdx\.json|exit-pack\.zip))?\/?$/.exec(path);
  if (x && (m === 'GET' || m === 'HEAD')) return sharedProject(ctx, request, x[1], x[2] || null);
  // Row 6043: the Fleet report, white-label settings and the fleet share link (src/api/fleet.js).
  const f = await routeFleet(ctx, request, path);
  if (f) return f;
  // Row 6258: the agency view (client sites, shared problems, one PDF per client, a pasted list of sites).
  const ag = await routeAgency(ctx, request, path);
  if (ag) return ag;
  if (path.startsWith('/projects/api/')) return apiError(404, 'There is no such address.');
  return null;
}
