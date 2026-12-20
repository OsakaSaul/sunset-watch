// POST /scan/api/check (row 5885): the dependency half of Scriptsold Scan. The page parses the files itself and sends
// only package names, versions and runtime versions, at most 8 of each per request. This looks each one up in its
// public registry and in endoflife.date, through Cloudflare's cache for a day, and answers. Nothing is stored or logged.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';
import { vulnsFor, isExactVersion } from './scan-vulns.js';
import { nextLine, packageSuccessor, upgradeLine } from '../lib/successor.js';
import { PACKAGE_REPLACEMENTS } from '../generated/package-replacements.js';

export const SCAN_CHECK_VERSION = '0.2.0';
const MAX_ITEMS = 8;
const UA = 'scriptsold-scan/0.2 (+https://scriptsold.com/scan/)';
const ECOS = new Set(['npm', 'pypi', 'gem', 'composer', 'cargo', 'maven', 'go']);
const NAME_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/:~+-]{0,213}$/;
const VERSION_RE = /^[0-9A-Za-z.+_-]{0,64}$/;
const PRODUCT_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
// 600 lookups of 8 an hour per network address, per Worker instance (a big lock file is about 50).
export const scanLimiter = createLimiter({ max: 600, windowMs: 3600 * 1000 });

export async function get(ctx, url, accept = 'application/json') {
  try {
    const r = await ctx.fetch(url, { headers: { 'user-agent': UA, accept }, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return { status: 404 };
    if (!r.ok) return { status: r.status };
    const text = await r.text();
    if (accept === 'text/plain') return { status: 200, text };
    return { status: 200, data: JSON.parse(text) };
  } catch {
    return { status: 0 };
  }
}

const nums = (v) => String(v || '').replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10));
// True when the latest stable major is ahead of the one in use (0.x compares the minor, as semver treats it).
export function behindMajor(used, latest) {
  const [a, b] = [nums(used), nums(latest)];
  if (!Number.isFinite(a[0]) || !Number.isFinite(b[0])) return false;
  if (/(alpha|beta|rc|snapshot|preview|pre|dev|canary|nightly|\bm\d)/i.test(String(latest))) return false;
  if (a[0] === 0 && b[0] === 0) return Number.isFinite(a[1]) && Number.isFinite(b[1]) && b[1] > a[1];
  return b[0] > a[0];
}

// Row 6041: the package's own release notes page, from its registry record only: a changelog link the maintainer set, or
// the releases page of a GitHub repository the record names. null when the record names neither.
export function notesLink(repoUrl, projectUrls = null) {
  for (const [k, v] of Object.entries(projectUrls || {})) if (/change ?log|release ?notes|changes|history/i.test(k) && /^https:\/\//.test(String(v))) return String(v).slice(0, 300);
  const m = /github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?].*)?$/.exec(String(repoUrl || ''));
  return m ? `https://github.com/${m[1]}/${m[2]}/releases` : null;
}

const goEscape = (path) => path.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);

// -> { latest, deprecated: { message, replacement, source } | null, url }
// Row 6004: a deprecated package carries `successor`: the replacement its maintainer names (in the deprecation
// message, or as Packagist's abandoned-for package), else a line of the reviewed table, else null.
export async function lookupPackage(ctx, p) {
  const r = await lookupPackageRaw(ctx, p);
  if (r && r.deprecated) {
    const ab = typeof r.deprecated.replacement === 'string' && r.deprecated.replacement;
    r.deprecated.successor = ab
      ? { names: [ab], upgrade: null, said: `The maintainer names ${ab} as the replacement on Packagist`, from: 'maintainer', source: r.deprecated.source || r.url || null }
      : packageSuccessor(p.eco, p.name, r.deprecated.message, PACKAGE_REPLACEMENTS);
  }
  return r;
}
async function lookupPackageRaw(ctx, p) {
  const { eco, name, version, exact } = p;
  const e = encodeURIComponent;
  if (eco === 'npm') {
    const url = `https://www.npmjs.com/package/${name}${exact && version ? `/v/${version}` : ''}`;
    const latest = await get(ctx, `https://registry.npmjs.org/${e(name)}/latest`);
    if (latest.status !== 200) return { error: latest.status === 404 ? 'not on npm' : 'npm did not answer', url };
    let dep = latest.data.deprecated || null;
    if (exact && version && version !== latest.data.version) {
      const v = await get(ctx, `https://registry.npmjs.org/${e(name)}/${e(version)}`);
      if (v.status === 200) dep = v.data.deprecated || null;
    }
    const repo = typeof latest.data.repository === 'string' ? latest.data.repository : latest.data.repository?.url;
    return { latest: latest.data.version, deprecated: dep ? { message: String(dep).slice(0, 400), source: url } : null, url, notes: notesLink(repo) };
  }
  if (eco === 'pypi') {
    const r = await get(ctx, `https://pypi.org/pypi/${e(name)}/json`);
    const url = `https://pypi.org/project/${name}/${exact && version ? `${version}/` : ''}`;
    if (r.status !== 200) return { error: r.status === 404 ? 'not on PyPI' : 'PyPI did not answer', url };
    const info = r.data.info || {};
    let deprecated = null;
    const files = exact && version ? r.data.releases?.[version] : null;
    if (files && files.length && files.every((f) => f.yanked)) deprecated = { message: `Version ${version} was yanked by its maintainer${files[0].yanked_reason ? `: ${files[0].yanked_reason}` : '.'}`, source: url };
    else if ((info.classifiers || []).includes('Development Status :: 7 - Inactive')) deprecated = { message: 'The maintainer marks this project "Development Status :: 7 - Inactive".', source: `https://pypi.org/project/${name}/` };
    const pu = info.project_urls || {};
    // Row 6067: the day the latest release was uploaded (already in this answer), for the forecast's no-release sign.
    const released = String((r.data.urls || [])[0]?.upload_time || '').slice(0, 10) || null;
    return { latest: info.version, deprecated, url, released, notes: notesLink(Object.values(pu).find((v) => /github\.com/.test(String(v))) || info.home_page, pu) };
  }
  if (eco === 'gem') {
    const url = `https://rubygems.org/gems/${name}${exact && version ? `/versions/${version}` : ''}`;
    const latest = await get(ctx, `https://rubygems.org/api/v1/versions/${e(name)}/latest.json`);
    if (latest.status !== 200 || !latest.data.version || latest.data.version === 'unknown') return { error: 'not on RubyGems', url };
    let deprecated = null;
    if (exact && version && version !== latest.data.version) {
      const v = await get(ctx, `https://rubygems.org/api/v2/rubygems/${e(name)}/versions/${e(version)}.json`);
      if (v.status === 404) deprecated = { message: `Version ${version} is no longer on RubyGems (yanked by its owner).`, source: `https://rubygems.org/gems/${name}/versions` };
    }
    return { latest: latest.data.version, deprecated, url };
  }
  if (eco === 'composer') {
    const url = `https://packagist.org/packages/${name}`;
    const r = await get(ctx, `https://repo.packagist.org/p2/${name.split('/').map(e).join('/')}.json`);
    if (r.status !== 200) return { error: 'not on Packagist', url };
    const top = (r.data.packages?.[name] || [])[0] || {};
    const ab = top.abandoned ?? p.abandoned;
    const deprecated = ab ? { message: 'The maintainer marked this package abandoned on Packagist.', replacement: typeof ab === 'string' ? ab : null, source: url } : null;
    return { latest: String(top.version || '').replace(/^v/, ''), deprecated, url };
  }
  if (eco === 'cargo') {
    const url = `https://crates.io/crates/${name}${exact && version ? `/${version}` : ''}`;
    const r = await get(ctx, `https://crates.io/api/v1/crates/${e(name)}?include=default_version`);
    if (r.status !== 200) return { error: 'not on crates.io', url };
    let deprecated = null;
    if (exact && version) {
      const v = await get(ctx, `https://crates.io/api/v1/crates/${e(name)}/${e(version)}`);
      if (v.status === 200 && v.data.version?.yanked) deprecated = { message: `Version ${version} was yanked on crates.io.`, source: url };
    }
    return { latest: r.data.crate?.max_stable_version || r.data.crate?.default_version, deprecated, url };
  }
  if (eco === 'go') {
    const url = `https://pkg.go.dev/${name}`;
    const latest = await get(ctx, `https://proxy.golang.org/${goEscape(name)}/@latest`);
    if (latest.status !== 200) return { error: 'not on the Go module proxy', url };
    const lv = latest.data.Version;
    let deprecated = null;
    const mod = await get(ctx, `https://proxy.golang.org/${goEscape(name)}/@v/${e(lv)}.mod`, 'text/plain');
    const dm = mod.status === 200 ? /^\s*\/\/\s*Deprecated:\s*(.+)$/m.exec(mod.text) : null;
    if (dm) deprecated = { message: `Deprecated: ${dm[1].trim().slice(0, 300)}`, source: url };
    return { latest: String(lv).replace(/^v/, ''), deprecated, url };
  }
  if (eco === 'maven') {
    const [g, a] = name.split(':');
    const url = `https://central.sonatype.com/artifact/${g}/${a}`;
    if (!g || !a) return { error: 'not a group:artifact name', url };
    const r = await get(ctx, `https://search.maven.org/solrsearch/select?q=${e(`g:"${g}" AND a:"${a}"`)}&rows=1&wt=json`);
    const doc = r.status === 200 ? r.data.response?.docs?.[0] : null;
    if (!doc) return { error: 'not found on Maven Central', url };
    return { latest: doc.latestVersion, deprecated: null, url };
  }
  return { error: 'unknown ecosystem' };
}

// The release cycle a version belongs to: the longest cycle name it starts with, or a codename it equals.
export function cycleFor(cycles, version) {
  const v = String(version || '').toLowerCase();
  let best = null;
  for (const c of cycles) {
    const name = String(c.cycle).toLowerCase();
    const hit = v === name || v.startsWith(`${name}.`) || (c.codename && v === String(c.codename).toLowerCase());
    if (hit && (!best || name.length > String(best.cycle).length)) best = c;
  }
  return best;
}

// -> { status: ended | scheduled | supported | unknown, cycle, eol, latest, url, link }
export function runtimeStatus(cycles, version, todayIso, product) {
  const url = `https://endoflife.date/${product}`;
  const c = cycleFor(cycles, version);
  if (!c) return { status: 'unknown', url };
  const base = { cycle: String(c.cycle), latest: c.latest || null, url, link: c.link || null, latestCycle: String(cycles[0]?.cycle ?? '') };
  // Row 6004: an ended or ending line names the line to move to (newest LTS, or newest supported), from the same list.
  const withNext = (o) => ({ ...o, next: nextLine(cycles, c, todayIso) });
  if (c.eol === true) return withNext({ ...base, status: 'ended', eol: null });
  if (typeof c.eol === 'string') {
    if (c.eol <= todayIso) return withNext({ ...base, status: 'ended', eol: c.eol });
    const days = (Date.parse(c.eol) - Date.parse(todayIso)) / 86400000;
    return days <= 365 ? withNext({ ...base, status: 'scheduled', eol: c.eol }) : { ...base, status: 'supported', eol: c.eol };
  }
  return { ...base, status: 'supported', eol: null };
}

// Row 5971: the VS Code extension sends the same request (names and versions only) as scriptsold-vscode/N.
export const isCli = (request) => request.headers.get('origin') === null && /^scriptsold-(cli|vscode)\/\d/.test(request.headers.get('user-agent') || '');

export async function scanCheck(ctx, request) {
  // Row 5906: the scriptsold command (CI, a terminal) sends no Origin and says who it is. A browser always sends Origin on a
  // cross-site POST, so another site's page still cannot use this. Same limit per network.
  if (!sameOrigin(request) && !isCli(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.scanLimiter || scanLimiter).hit(ip, ctx.now())) return apiError(429, 'Too many checks from this network. Try again in an hour.', { 'retry-after': '3600' });
  const body = await readJson(request, 8000);
  if (body.response) return body.response;
  const pk = Array.isArray(body.value.packages) ? body.value.packages : [];
  const rt = Array.isArray(body.value.runtimes) ? body.value.runtimes : [];
  if (pk.length > MAX_ITEMS || rt.length > MAX_ITEMS) return apiError(400, `Send at most ${MAX_ITEMS} packages and ${MAX_ITEMS} runtimes at a time.`);
  for (const p of pk) {
    if (!p || !ECOS.has(p.eco) || typeof p.name !== 'string' || !NAME_RE.test(p.name) || !VERSION_RE.test(String(p.version ?? ''))) return apiError(400, 'One package name is not readable.');
  }
  for (const r of rt) if (!r || typeof r.product !== 'string' || !PRODUCT_RE.test(r.product) || !VERSION_RE.test(String(r.version ?? ''))) return apiError(400, 'One runtime is not readable.');
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  const out = await checkItems(ctx, pk, rt, todayIso);
  // Row 6001: the scriptsold command asks for known vulnerabilities too (vulns: true); the Scan page uses /scan/api/vulns.
  if (body.value.vulns === true) await addVulns(ctx, out, pk.length + rt.length);
  return json(out);
}

// Known vulnerabilities of the exact versions in one check, joined to CISA KEV. Per-advisory reads take what is left of
// the 50-subrequest budget after this check's package and runtime reads.
export async function addVulns(ctx, out, used) {
  const exact = out.packages.filter((p) => isExactVersion(p.version));
  if (!exact.length) { out.vulns_checked = 0; return out; }
  const vr = await vulnsFor(ctx, exact, { maxDetails: Math.min(30, 50 - used - 4) });
  if (!vr) { out.vulns_checked = 0; out.vulns_error = 'The vulnerability database did not answer.'; return out; }
  const byKey = new Map(vr.packages.map((v) => [`${v.eco}:${v.name}@${v.version}`, v.vulns]));
  for (const p of out.packages) {
    const list = byKey.get(`${p.eco}:${p.name}@${p.version}`);
    if (list && list.length) p.vulns = list.map((v) => ({ id: v.id, cve: v.cve, severity: v.severity, fixed: v.fixed, kev: v.kev, url: v.url }));
  }
  out.vulns_checked = exact.length;
  out.kev_loaded = vr.kev_loaded;
  return out;
}

// Row 5949: the checking half, shared with the GitHub App (which passes a ctx whose fetch counts its requests).
// pk: [{ eco, name, version, exact, abandoned }], rt: [{ product, version }] -> { checked_on, packages, runtimes }
export async function checkItems(ctx, pk, rt, todayIso) {
  const packages = await Promise.all(pk.map(async (p) => {
    const r = await lookupPackage(ctx, { eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact), abandoned: p.abandoned });
    return { eco: p.eco, name: p.name, version: String(p.version || ''), ...r, behindMajor: Boolean(r.latest && p.version && behindMajor(p.version, r.latest)) };
  }));
  const products = [...new Set(rt.map((r) => r.product))];
  const cycles = Object.fromEntries(await Promise.all(products.map(async (prod) => [prod, await get(ctx, `https://endoflife.date/api/${prod}.json`)])));
  const runtimes = rt.map((r) => {
    const c = cycles[r.product];
    if (c.status !== 200 || !Array.isArray(c.data)) return { product: r.product, version: String(r.version), status: 'unknown', url: `https://endoflife.date/${r.product}` };
    const s = runtimeStatus(c.data, String(r.version), todayIso, r.product);
    // Row 6041: the line an upgrade moves to (lowest one supported for 6+ months), for the estimate's breaking changes.
    const up = s.status === 'ended' || s.status === 'scheduled' ? upgradeLine(c.data, cycleFor(c.data, String(r.version)), todayIso) : null;
    return { product: r.product, version: String(r.version), ...s, ...(up ? { upgrade: up } : {}) };
  });
  return { checked_on: todayIso, packages, runtimes };
}
