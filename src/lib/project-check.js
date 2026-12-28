// Scriptsold projects (row 5919): one server-side check of a saved project, and the difference between two checks.
// A check turns the project into a list of items, each with a status:
//   api       an API from the registry that the code or a package uses       ended | scheduled | moved
//   runtime   a runtime or framework version pinned in a dependency file     ended | scheduled | ok | unknown
//   package   a package and version from a dependency file                   deprecated | behind | ok | unknown
//   library   a library, server or CMS version a website shows               ended | scheduled | deprecated | vulnerable | behind | ok | unknown
//             (also a website's certificate and, row 6589, its domain registration, by their end dates)
//   setting   a website's name servers or robots.txt (row 6589), its value in version   ok (a change is mailed)
// Nothing here stores code: a repository is read from its host's archive in memory (GitHub, GitLab, Bitbucket, Azure DevOps), the same way as the badge, and only
// dependency names and versions, the API ids found and (row 7189) for each its first places are kept in the result: the
// file path, the line number and the name that matched, never the line itself.
import { behindMajor, cycleFor, get, lookupPackage, runtimeStatus } from '../api/scan-check.js';
import { upgradeLine } from './successor.js';
import { checkAddress, scanSite } from '../api/site-scan.js';
import { validName, MAX_DOWNLOAD } from '../api/badge.js';
import { scanTarball } from '../../guard/lib/tar-scan.js';
import { makeData } from '../../guard/lib/core.js';
import { FOXAPIS_LINKS } from '../generated/foxapis-links.js';
import { kindOf, parseManifest } from '../../public/scan/manifests.js';
import { archiveIsZip, archiveUrl, ignoreFileUrl, isGitHubTarget, repoHostName } from './repo-host.js';   // rows 6032, 6046: GitHub, GitLab, Bitbucket, Azure DevOps
import { tarFromFiles, unzip } from '../../cli/archive.js';
import { COLLECT, MAX_BADGE_FILE } from '../../guard/lib/tar-scan.js';
import { shouldSkip } from '../../guard/lib/scan-core.js';
import { gameItem } from './aftergame.js';   // row 6095
import { settingItems } from './site-upkeep.js';   // row 6589
import { placesByApi, RESULT_VERSION, scriptOf } from './where-used.js';   // row 7189: where the project uses it

export const ATTENTION = new Set(['ended', 'scheduled', 'moved', 'deprecated', 'vulnerable']);
export const STATUS_ORDER = ['ended', 'scheduled', 'vulnerable', 'deprecated', 'moved', 'behind', 'unknown', 'ok'];
// Settings (wrangler.toml [vars]); the defaults are used when a value is missing or not a number.
export function projectLimits(env = {}) {
  const n = (v, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x > 0 ? x : d; };
  return {
    maxProjects: n(env.PROJECTS_MAX, 25),
    freeWatched: n(env.PROJECTS_WATCH_FREE, 1),
    recheckHours: n(env.PROJECT_RECHECK_HOURS, 24),
    siteRecheckHours: n(env.PROJECT_SITE_RECHECK_HOURS, 168),   // row 5930: site-owner mode, a site is re-scanned weekly
    packagesPerCheck: n(env.PROJECT_PACKAGES_PER_CHECK, 15),
    rescanMinutes: n(env.PROJECT_RESCAN_MINUTES, 10),
  };
}

const UA = { 'user-agent': 'scriptsold-projects/0.1 (+https://scriptsold.com/projects/)' };
const SKIP_DIRS = /(^|\/)(node_modules|vendor|\.git|third_party|bower_components|dist|build)\//;
let dataCache = null;
const guardData = (registry) => (dataCache && dataCache.registry === registry ? dataCache.data : (dataCache = { registry, data: makeData(registry, FOXAPIS_LINKS) }).data);
const apiStatus = (a) => (a.status === 'ended' ? 'ended' : a.status === 'scheduled' ? 'scheduled' : 'moved');

// A dependency file name the project check reads from a repository archive.
export const isManifestPath = (rel) => !SKIP_DIRS.test(rel) && Boolean(kindOf(rel.split('/').pop(), ''));

// [{ file, packages, runtimes }] -> one de-duplicated list of each
export function mergeManifests(list) {
  const packages = [];
  const runtimes = [];
  const seenP = new Set();
  const seenR = new Set();
  for (const m of list) {
    // Row 6041: `where` = the file the version came from (files touched, in the upgrade estimate).
    for (const p of m.packages || []) { const k = `${p.eco}:${p.name}@${p.version}`; if (!seenP.has(k)) { seenP.add(k); packages.push({ eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact), ...(m.file ? { where: m.file } : {}) }); } }
    for (const r of m.runtimes || []) { const k = `${r.product}@${r.version}`; if (!seenR.has(k)) { seenR.add(k); runtimes.push({ product: r.product, version: String(r.version || ''), ...(m.file ? { where: m.file } : {}) }); } }
  }
  return { packages, runtimes };
}

// The registry's APIs whose package names appear among these packages (npm and PyPI names are recorded in the registry).
export function apisFromPackages(packages, registry) {
  const norm = { npm: (n) => String(n).trim().toLowerCase(), pypi: (n) => String(n).trim().toLowerCase().replace(/[-_.]+/g, '-') };
  const have = { npm: new Map(), pypi: new Map() };
  for (const p of packages) if (have[p.eco]) have[p.eco].set(norm[p.eco](p.name), p.version || '');
  const out = [];
  for (const a of registry.apis) {
    if (!a.packages) continue;
    const hit = ['npm', 'pypi'].map((eco) => { const n = (a.packages[eco] || []).map(norm[eco]).find((x) => have[eco].has(x)); return n && { n, version: have[eco].get(n) }; }).find(Boolean);
    if (hit) out.push({ api: a, via: `package ${hit.n}`, version: hit.version });   // version: row 7189
  }
  return out;
}

// sites: { files, lines } where the code calls it (row 5950, for the upgrade estimate); null when found through a package.
// places (row 7189): the first few { file, line, match, how }, or { script, line, match, how } for a website.
const apiItem = (a, where, sites = null, places = []) => ({ key: `api:${a.id}`, kind: 'api', name: /\bAPIs?\b/.test(a.name) ? a.name : `${a.name} API`, version: '', status: apiStatus(a), date: a.date || '', note: a.summary || '', url: a.source?.url || '', fix: a.successor?.name ? `move to ${a.successor.name}` : '', where, ...(sites ? { sites } : {}), ...(places.length ? { places } : {}) });
const viaPackage = (hit) => ({ ...apiItem(hit.api, hit.via), ...(hit.version ? { installed: String(hit.version).slice(0, 40) } : {}) });
// Row 7189: a website item's script, from the scan's evidence (a header or a tag on the page has none).
const inScript = (evidence) => { const script = scriptOf(evidence); return script ? { where: script, places: [{ script, line: 0, match: '', how: 'script' }] } : {}; };
// Row 5950: distinct files and lines per API id among a scan's findings.
export function callSites(findings) {
  const by = new Map();
  for (const f of findings || []) {
    const s = by.get(f.id) || { files: new Set(), lines: new Set() };
    s.files.add(f.file || '');
    s.lines.add(`${f.file || ''}:${f.line || 0}`);
    by.set(f.id, s);
  }
  return new Map([...by].map(([id, s]) => [id, { files: s.files.size, lines: s.lines.size }]));
}

// Package and runtime items. Packages are looked up packagesPerCheck at a time, in turn: the rest keep the status from the
// previous check (carried), so a big lock file is fully covered over a few days without passing the Worker's limits.
async function dependencyItems(ctx, { packages, runtimes }, prevItems, cursor, limits) {
  const items = [];
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  const prev = new Map((prevItems || []).map((i) => [i.key, i]));
  const sorted = [...packages].sort((a, b) => `${a.eco}:${a.name}`.localeCompare(`${b.eco}:${b.name}`));
  const n = Math.min(limits.packagesPerCheck, sorted.length);
  const start = sorted.length ? cursor % sorted.length : 0;
  const now = new Set(Array.from({ length: n }, (_, i) => (start + i) % sorted.length));
  const looked = await Promise.all(sorted.map((p, i) => (now.has(i) ? lookupPackage(ctx, p).catch(() => ({ error: 'lookup failed' })) : null)));
  sorted.forEach((p, i) => {
    const key = `pkg:${p.eco}:${p.name}@${p.version}`;
    const base = { key, kind: 'package', name: p.name, eco: p.eco, version: p.version, date: '', note: '', url: '', ...(p.where ? { where: p.where } : {}) };
    const r = looked[i];
    if (!r) { const old = prev.get(key); items.push(old ? { ...old, carried: true } : { ...base, status: 'unknown', note: 'Not looked up yet; checked in turn.' }); return; }
    if (r.error) { const old = prev.get(key); items.push(old ? { ...old, carried: true } : { ...base, status: 'unknown', note: r.error, url: r.url || '' }); return; }
    if (r.notes) base.notes = r.notes;
    if (r.deprecated) items.push({ ...base, ...(r.released ? { released: r.released } : {}), status: 'deprecated', date: todayIso, note: `${r.deprecated.message}${r.deprecated.replacement ? ` Suggested replacement: ${r.deprecated.replacement}.` : ''}`, url: r.deprecated.source || r.url, latest: r.latest || '', fix: r.deprecated.replacement ? `use ${r.deprecated.replacement}` : '' });
    else if (r.latest && p.version && behindMajor(p.version, r.latest)) items.push({ ...base, ...(r.released ? { released: r.released } : {}), status: 'behind', note: `Latest is ${r.latest}.`, url: r.url, latest: r.latest, fix: `update to ${r.latest}` });
    else items.push({ ...base, ...(r.released ? { released: r.released } : {}), status: 'ok', url: r.url, latest: r.latest || '' });
  });
  const products = [...new Set(runtimes.map((r) => r.product))].slice(0, 8);
  const cycles = Object.fromEntries(await Promise.all(products.map(async (prod) => [prod, await get(ctx, `https://endoflife.date/api/${prod}.json`).catch(() => ({ status: 0 }))])));
  for (const r of runtimes) {
    const key = `rt:${r.product}@${r.version}`;
    const c = cycles[r.product];
    if (!c || c.status !== 200 || !Array.isArray(c.data)) { const old = prev.get(key); items.push(old ? { ...old, carried: true } : { key, kind: 'runtime', name: r.product, version: r.version, status: 'unknown', date: '', note: 'endoflife.date did not answer.', url: `https://endoflife.date/${r.product}` }); continue; }
    const s = runtimeStatus(c.data, r.version, todayIso, r.product);
    const up = s.status === 'ended' || s.status === 'scheduled' ? upgradeLine(c.data, cycleFor(c.data, r.version), todayIso) : null;
    items.push({ key, kind: 'runtime', name: r.product, version: r.version, ...(r.where ? { where: r.where } : {}), ...(up ? { target: up.cycle, target_eol: up.eol } : {}), status: s.status === 'supported' ? 'ok' : s.status, date: s.eol || '', note: s.cycle ? `Release line ${s.cycle}${s.latestCycle && s.latestCycle !== s.cycle ? `; newest is ${s.latestCycle}` : ''}.` : '', url: s.url, fix: s.latestCycle && s.latestCycle !== s.cycle ? `move to ${r.product} ${s.latestCycle}` : '' });
  }
  return { items, nextCursor: sorted.length ? (start + n) % sorted.length : 0 };
}

// Row 6257: exported for the upgrade-impact check, which passes visit to see each code file (see guard/lib/tar-scan.js).
export async function readRepository(ctx, target, { visit = null, scan = true } = {}) {
  const host = repoHostName(target);
  let ignoreText = null;
  try {
    const ig = await ctx.fetch(ignoreFileUrl(target), { headers: UA, ...(archiveIsZip(target) ? { redirect: 'manual' } : {}), signal: AbortSignal.timeout(5000) });
    if (ig.ok) ignoreText = (await ig.text()).slice(0, 20000); else await ig.body?.cancel().catch(() => {});
  } catch { /* none */ }
  let res;
  try { res = await fetchArchive(ctx, archiveUrl(target), archiveIsZip(target)); } catch { return { error: `${host} did not answer. The next check tries again.` }; }
  // Row 6046: Azure DevOps answers a repository that is not public with a redirect to its sign-in page (not followed)
  if ([401, 403, 404, 451].includes(res.status) || (res.status >= 300 && res.status < 400)) { await res.body?.cancel().catch(() => {}); return { error: 'The repository is not found or not public.' }; }
  if (res.status === 429) { await res.body?.cancel().catch(() => {}); return { error: `${host} asked us to slow down. The next check tries again.` }; }
  if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); return { error: `${host} did not answer. The next check tries again.` }; }
  if (Number(res.headers.get('content-length') || 0) > MAX_DOWNLOAD) { await res.body.cancel().catch(() => {}); return { error: 'The repository is too large to check here.' }; }
  let body = res.body;
  if (archiveIsZip(target)) {
    const zip = await readCapped(res.body, MAX_DOWNLOAD);
    if (!zip) return { error: 'The repository is too large to check here.' };
    body = await zipAsTar(zip);
    if (!body) return { error: 'The repository is not found or not public.' };
  }
  const out = await scanTarball(body, guardData(ctx.scanRegistry || ctx.registry),   // row 6228: past model retirements too
    { today: new Date(ctx.now()).toISOString().slice(0, 10), ignoreText, collect: isManifestPath, gzipped: !archiveIsZip(target), visit, scan });   // row 6257: visit, scan
  return { out };
}

// Row 6046: an archive download that waits once when the host says slow down (429, Retry-After up to 10 s; anonymous
// limits on Bitbucket and Azure DevOps are low), and never follows a redirect to a sign-in page.
async function fetchArchive(ctx, url, manual) {
  const get = () => ctx.fetch(url, { headers: UA, ...(manual ? { redirect: 'manual' } : {}), signal: AbortSignal.timeout(15000) });
  const res = await get();
  if (res.status !== 429) return res;
  await res.body?.cancel().catch(() => {});
  const wait = Math.min(10, Math.max(1, Number(res.headers.get('retry-after')) || 5));
  await new Promise((r) => setTimeout(r, wait * 1000));
  return get();
}
async function readCapped(stream, max) {
  const reader = stream.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const inflateRaw = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
// An Azure DevOps zip -> a plain tar stream for scanTarball (gzipped: false). Only files the scanner could read are
// inflated: dependency files (up to the collect size) and code files up to its file size; the rest, and vendored
// folders, are left packed, so a large repository costs little CPU and memory. null when it is not a zip.
export async function zipAsTar(zip) {
  let files;
  const keep = (path, size) => (isManifestPath(path) && size <= COLLECT.fileBytes) || path === '.deadapiguardignore' || (!shouldSkip(path) && size <= MAX_BADGE_FILE);
  try { ({ files } = await unzip(zip, inflateRaw, { keep, maxBytes: 40 * 1024 * 1024 })); } catch { return null; }
  return new Blob([tarFromFiles(files)]).stream();
}

// -> { result } or { error }. prev is the project's previous result (or null).
export async function checkProject(ctx, project, prev) {
  const limits = projectLimits(ctx.env);
  const checked_at = new Date(ctx.now()).toISOString();
  const notes = [];
  let items = [];
  let cursor = prev?.package_cursor || 0;
  let partial = false;
  const inputs = JSON.parse(project.inputs_json || '{}');
  if (project.kind === 'site') {
    const addr = checkAddress(project.target);
    if (addr.error) return { error: addr.error };
    const row = await ctx.db.prepare('SELECT removed FROM site_scans WHERE domain = ?').bind(addr.domain).first();
    if (row && row.removed) return { error: 'The owner of this site asked us not to scan it.' };
    const r = await scanSite(ctx, addr.url, addr.domain, { extras: true });   // row 6258: tags, store links, themes, certificate
    if (r.refused) return { error: r.message };
    for (const f of r.findings) items.push({ key: `lib:${f.id}@${f.version || ''}`, kind: 'library', name: f.name, version: f.version || '', status: f.status === 'current' ? 'ok' : f.status, date: f.eolDate || '', note: [f.deprecated, f.vulns?.count ? `${f.vulns.count} known vulnerabilit${f.vulns.count === 1 ? 'y' : 'ies'}` : '', f.guessed ? 'version guessed' : ''].filter(Boolean).join('; '), url: f.sources?.[0]?.[0] || '', npm: f.npm || null, fix: f.fixVersion ? `update to ${f.fixVersion}` : '', ...inScript(f.evidence) });
    for (const p of r.plugins || []) if (p.status !== 'unknown') items.push({ key: `plugin:${p.slug}@${p.version || ''}`, kind: 'library', name: `WordPress plugin ${p.slug}`, version: p.version || '', status: p.status === 'current' ? 'ok' : p.status, date: '', note: p.note || '', url: p.sources?.[0]?.[0] || '', fix: p.fixVersion ? `update to ${p.fixVersion}` : '', ...inScript(p.evidence) });
    // Row 7189: the dead and dying APIs the site's own scripts call (row 7124), which a saved website never showed.
    for (const c of r.calls || []) {
      const a = ctx.registry.apis.find((x) => x.id === c.id);
      if (a) items.push(apiItem(a, c.script ? `${c.script}${c.line ? `:${c.line}` : ''}` : 'the page itself', null, [{ script: c.script || '', line: c.line || 0, match: c.host || '', how: 'call' }]));
    }
    notes.push(`Read ${r.url}: ${r.assets_read} of ${r.assets_seen} scripts and stylesheets.`);
    // Row 6256: the outside tools its pages load (chat, analytics, forms, payments...) and its hosting, for "Everything
    // you depend on". Seen on the page only: no warning is looked up for them here, so their status is ok ("no warning found").
    for (const x of r.tools || []) items.push({ key: `tool:${x.id}`, kind: 'tool', name: x.name, cat: x.cat, domain: x.dom || '', version: '', status: 'ok', date: '', note: x.evidence ? `Seen on the site: ${x.evidence}` : 'Seen on the site.', url: '' });
    for (const c of (r.cdn || []).filter((x) => x.name !== 'Cloudflare')) items.push({ key: `tool:cdn-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, kind: 'tool', name: c.name, cat: 'hosting', domain: '', version: '', status: 'ok', date: '', note: `Seen in the site's answer: ${c.evidence}`, url: '' });
    if (r.extra) {
      items.push(...r.extra.items);
      if (r.plugins_more) notes.push(`${r.plugins_more} more plugins were seen on the page; the first 5 are checked each time.`);
      if (r.extra.store_unknown) notes.push(`${r.extra.store_unknown} app store link${r.extra.store_unknown === 1 ? '' : 's'} could not be checked.`);
      if (!r.extra.cert_read) notes.push('The certificate could not be read from the public certificate logs this time.');
      if (!r.extra.domain_read) notes.push('The domain registration could not be read from the domain registry this time.');
    }
    // Row 6589: name servers and robots.txt, compared with the last weekly check (a change is mailed; see diffItems).
    items.push(...settingItems({ rec: r.extra?.domain_rec, host: addr.domain, robots: r.robots_print || '' }));
  } else if (project.kind === 'repo') {
    const [owner, repo] = String(project.target).split('/');
    if (isGitHubTarget(project.target) && !validName(owner || '', repo || '')) return { error: 'That is not a GitHub repository name.' };
    const got = await readRepository(ctx, project.target);
    if (got.error) return { error: got.error };
    const { out } = got;
    if (out.partial) { partial = true; notes.push('The repository is large: only part of its code was read, so an API call may be missing.'); }
    const seen = new Set();
    const sites = callSites(out.findings);
    const places = placesByApi(out.findings);   // row 7189
    for (const f of out.findings) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const a = (ctx.scanRegistry || ctx.registry).apis.find((x) => x.id === f.id);
      if (a) items.push(apiItem(a, `${f.file}${f.line ? `:${f.line}` : ''}`, sites.get(f.id), places.get(f.id)));
    }
    const parsed = out.collected.map((c) => { try { const m = parseManifest(c.path.split('/').pop(), c.text); return m ? { file: c.path, ...m } : null; } catch { return null; } }).filter(Boolean);
    const deps = mergeManifests(parsed);
    for (const hit of apisFromPackages(deps.packages, ctx.registry)) if (!seen.has(hit.api.id)) { seen.add(hit.api.id); items.push(viaPackage(hit)); }
    const d = await dependencyItems(ctx, deps, prev?.items, cursor, limits);
    items.push(...d.items);
    cursor = d.nextCursor;
    notes.push(`${out.scannedFiles} code files and ${parsed.length} dependency file${parsed.length === 1 ? '' : 's'} read (${parsed.map((m) => m.file).slice(0, 8).join(', ')}${parsed.length > 8 ? ', ...' : ''}).`);
  } else if (project.kind === 'manifest') {
    const deps = { packages: inputs.packages || [], runtimes: inputs.runtimes || [] };
    for (const hit of apisFromPackages(deps.packages, ctx.registry)) items.push(viaPackage(hit));
    const d = await dependencyItems(ctx, deps, prev?.items, cursor, limits);
    items.push(...d.items);
    cursor = d.nextCursor;
  } else if (project.kind === 'vendor') {
    // Row 6064: a company watched on its own. Nothing to fetch: its health is the weekly vendor lookup (vendor-risk job).
    const domain = String(project.target || '');
    items.push({ key: `vendor:${domain}`, kind: 'vendor', name: `Company ${domain}`, domain, company: domain, version: '', status: 'ok', date: '', note: 'Watched for warning signs in public filings and company signals, checked weekly.', url: `https://scriptsold.com/doomsday/${domain}` });
  } else if (project.kind === 'game') {
    // Row 6095: a game watched from Aftergame. Nothing to fetch: our record and the weekly publisher page watch.
    items.push(await gameItem(ctx, project));
  } else return { error: 'Unknown project type.' };
  const pk = items.filter((i) => i.kind === 'package');
  const waiting = pk.filter((i) => i.status === 'unknown' && !i.url).length;
  if (waiting) notes.push(`${waiting} of ${pk.length} packages are not looked up yet: ${limits.packagesPerCheck} are looked up per check, in turn.`);
  items.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  return { result: { v: RESULT_VERSION, checked_at, items, notes, partial, package_cursor: cursor } };
}

// What changed between two checks, for the watch email. Only changes that matter are kept: an item reaching or leaving
// one of the ATTENTION states, a new end date, or a problem that went away. "unknown" on either side is not a change
// (a registry that did not answer once must not send an email).
// Row 6042: a website's library (kind 'library') is keyed by name and version, so a new version on the site is a new key.
// It is reported once, as 'version' (old version -> new version, with the new one's status), instead of a 'new' line plus
// a 'gone' line; and a website's library that disappeared is not mailed: the site email is only for something new.
const libBase = (i) => (i.kind === 'library' ? String(i.key).replace(/@[^@]*$/, '') : null);
export function diffItems(prevItems, nextItems) {
  const prev = new Map((prevItems || []).map((i) => [i.key, i]));
  const next = new Map((nextItems || []).map((i) => [i.key, i]));
  const out = [];
  const label = (i) => `${i.name}${i.version ? ` ${i.version}` : ''}`;
  const prevLib = new Map();
  for (const p of prev.values()) if (libBase(p) && !next.has(p.key)) prevLib.set(libBase(p), p);
  const moved = new Set();
  for (const [k, n] of next) {
    const p = prev.get(k);
    // Row 6589: a website setting (name servers, robots.txt) is never a fault; its value changing is the news. The first
    // check only sets the baseline, and a value not read this time makes no item, so it cannot send a false change.
    if (n.kind === 'setting') {
      if (p && p.kind === 'setting' && p.version && n.version && p.version !== n.version) out.push({ type: 'setting', key: k, what: n.name, from_version: p.version, version: n.version, url: n.url || '', note: n.note || '' });
      continue;
    }
    const was = !p && libBase(n) ? prevLib.get(libBase(n)) : null;
    if (was && was.version !== n.version && n.status !== 'unknown') {
      moved.add(was.key);
      out.push({ type: 'version', key: k, what: n.name, from_version: was.version || '', version: n.version || '', from: was.status, to: n.status, date: n.date || '', url: n.url || '', fix: ATTENTION.has(n.status) ? n.fix || '' : '', note: n.note || '' });
      continue;
    }
    if (!p) { if (ATTENTION.has(n.status)) out.push({ type: 'new', key: k, what: label(n), to: n.status, date: n.date || '', url: n.url || '', fix: n.fix || '', ...(n.note ? { note: n.note } : {}) }); continue; }
    if (p.status === 'unknown' || n.status === 'unknown') continue;
    if (p.status !== n.status && (ATTENTION.has(p.status) || ATTENTION.has(n.status))) out.push({ type: 'status', key: k, what: label(n), from: p.status, to: n.status, date: n.date || '', url: n.url || '', fix: ATTENTION.has(n.status) ? n.fix || '' : '' });
    // Row 7189: a deprecated package's date is the day we looked, not an end date; it changing is no news.
    else if (ATTENTION.has(n.status) && n.status !== 'deprecated' && (p.date || '') !== (n.date || '')) out.push({ type: 'date', key: k, what: label(n), to: n.status, from_date: p.date || '', date: n.date || '', url: n.url || '', fix: n.fix || '' });
  }
  for (const [k, p] of prev) if (!next.has(k) && !moved.has(k) && p.kind !== 'library' && ATTENTION.has(p.status)) out.push({ type: 'gone', key: k, what: label(p), from: p.status });
  return out;
}

export function counts(items) {
  const c = {};
  for (const i of items || []) c[i.status] = (c[i.status] || 0) + 1;
  return c;
}
