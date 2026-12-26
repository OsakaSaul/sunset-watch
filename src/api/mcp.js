// POST /mcp (row 5905): the Scriptsold MCP server for coding agents. Streamable HTTP, stateless: each POST carries one
// JSON-RPC message (or a batch) and gets JSON back; there is no session and no stream. No key: free, limited per network
// address. Seven tools on the same engines and data as scriptsold.com/scan:
//   api_status         is this API, endpoint, host or SDK shut down, scheduled to end, moved or deprecated?
//   get_replacement    what replaces it: options with the fields each covers and misses, and the effort to switch
//   rewrite_call       old call in, replacement code out (JavaScript, Python or curl); reads only the snippet sent
//   scan_dependencies  a dependency file's text in, end-of-life runtimes and old or deprecated packages out
//   watch              an email address and API ids in; a confirmation email starts Sunset Watch alerts for them
//   scan_repository    a public GitHub, GitLab, Bitbucket or Azure DevOps repository address in (row 6046 adds the last two); its dead APIs, end-of-life runtimes and old or
//                      deprecated packages out, with the risk score (row 6032; the same check as a saved project)
//   scan_sbom          a CycloneDX or SPDX JSON SBOM in; every component through the same checks as scan_dependencies (row 6042)
// Nothing here logs a request, a body, an address or code. Code sent to rewrite_call is read, never run or stored.
import { withEstimates } from '../lib/project-estimate.js';
import { timelineOn, vendorTimeline } from '../lib/vendor-archive.js';   // row 6222
import { priceChanges } from './price-changes.js';   // row 6259
import { browserRegistry } from '../lib/browser-registry.js';   // row 6225
import { estimateFields } from '../../public/scan/estimate.js';
import { detect } from '../../public/scan/engine/detect.js';
import { emitJs, emitPy, emitCurl } from '../../public/scan/engine/emit.js';
import { parseManifest, transitiveNote, lookupCounts, kindOf } from '../../public/scan/manifests.js';
import { projectRisk } from '../lib/project-risk.js';
import { riskScore, itemsFromAnswers, FORMULA } from '../../public/scan/score.js';
import { lookupPackage, runtimeStatus, behindMajor, get } from './scan-check.js';
import { vulnsFor, isExactVersion } from './scan-vulns.js';
import { subscribe } from './links.js';
import { createLimiter } from '../lib/limits.js';
import { cleanVendorDomain, healthOf, replacementFor, replacementOptions, vendorRiskLimits, VENDOR_PACKAGES } from '../lib/vendor-risk.js';
import { vendorPageInfo } from '../lib/vendor-pages.js';
import { lookupAndStore } from '../jobs/vendor-risk.js';
import { isoDate, minusHours } from '../lib/time.js';
import { checkProject } from '../lib/project-check.js';
import { parseRepoTarget, repoWebUrl, scanPageUrl } from '../lib/repo-host.js';
import { forecast, fromProject, METHOD, pct } from '../../public/scan/forecast.js';   // row 6067
import { upgradeImpact } from '../lib/upgrade-impact.js';   // row 6257
import { readRepository } from '../lib/project-check.js';

export const MCP_VERSION = '0.7.0';   // release 12-23: price_changes (row 6259); row 6257: upgrade_impact   // row 6067: forecast (Prescience); row 6032: scan_repository; row 6041: upgrade estimates in its answer; row 6042: scan_sbom; row 6047: vendor_health; row 6046: Bitbucket and Azure DevOps
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 200_000;
const MAX_CODE = 100_000;
const MAX_LOOKUPS = 40;
// 300 tool calls an hour per network address, per Worker instance.
export const mcpLimiter = createLimiter({ max: 300, windowMs: 3600 * 1000 });
// Row 6032: a repository scan downloads a whole archive: 30 an hour per network address, inside the 300.
export const repoScanLimiter = createLimiter({ max: 30, windowMs: 3600 * 1000 });

const STATUS_WORDS = {
  ended: 'Ended: the vendor shut it down',
  scheduled: 'Scheduled: the vendor announced an end date',
  moved: 'Moved: the vendor moved it into another product',
  deprecated: 'Deprecated: still answers, marked for removal',
};

const tools = [
  {
    name: 'api_status',
    title: 'Is this API still alive?',
    description:
      'Checks a third-party API against the Scriptsold list of shut-down, retiring, moved and deprecated APIs. Send a URL, a host (api.example.com), an endpoint path, an SDK import line, a package name or an API name. Answers with the status, the date, a one-line summary and the link to the vendor\'s own notice. An API that is not on the list is reported as not listed, which is not proof that it works.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A URL, host, endpoint path, SDK import, package name or API name', maxLength: 2000 } },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_replacement',
    title: 'What replaces this API?',
    description:
      'Lists the replacement options for a listed API: FoxAPIs (with a free trial key link and the endpoint), the vendor\'s own successor, other vendors and open-source libraries. Each option says what it covers, which old fields it cannot fill and why, and the effort to switch (drop-in, small change or rewrite). Send the API id from api_status, or its name or host.',
    inputSchema: {
      type: 'object',
      properties: { api: { type: 'string', description: 'The API id from api_status (for example proxycurl), or its name or host', maxLength: 200 } },
      required: ['api'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'rewrite_call',
    title: 'Rewrite a dead API call',
    description:
      'Finds calls to listed dead or retiring APIs in the code snippet you send and writes the replacement call (JavaScript, Python or curl) with the field mapping and the fields that cannot be filled. Only the snippet you send is read; it is not run, stored or logged, and nothing else in your project is touched. Snippets up to 100,000 characters.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'The code that makes the old call', maxLength: MAX_CODE },
        language: { type: 'string', enum: ['js', 'py', 'curl'], description: 'The language to write the replacement in (default js)' },
      },
      required: ['code'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'scan_dependencies',
    title: 'Scan a dependency file',
    description:
      'Reads the text of one dependency file (package.json, package-lock.json, requirements.txt, pyproject.toml, Pipfile.lock, poetry.lock, Gemfile.lock, composer.json, composer.lock, go.mod, Cargo.toml, Cargo.lock, pom.xml, build.gradle, Dockerfile, .nvmrc, .python-version or a CycloneDX/SPDX SBOM) and lists runtimes and frameworks past end of life, packages marked deprecated, packages a major version or more behind (a runtime past or near its end names the release line to move to in next; a deprecated package names the replacement its maintainer gives in deprecated.successor, or null when none is named), and known vulnerabilities in exact versions (the ones on the US government list of vulnerabilities attackers are known to use are marked kev and listed first). Lockfiles are read whole: a transitive package says which direct dependency pulls it in. Gives one risk score, 0 to 100 (100 = nothing to fix), with the points of each finding in fix-first order. Only package names and versions are looked up; the file is not stored. At most 40 lookups a call.',
    inputSchema: {
      type: 'object',
      properties: {
        file_name: { type: 'string', description: 'The file name, for example package.json', maxLength: 200 },
        text: { type: 'string', description: 'The file contents', maxLength: MAX_BODY - 10_000 },
      },
      required: ['file_name', 'text'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'watch',
    title: 'Email me before these APIs change',
    description:
      'Starts Sunset Watch alerts for listed APIs (ids from api_status) at an email address. Nothing starts until the person opens the confirmation link sent to that address; an address already watching gets a sign-in link instead. Use it only with the address of the person you are working for, and only when they ask.',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'The email address to alert', maxLength: 254 },
        apis: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 100, description: 'API ids from api_status' },
      },
      required: ['email', 'apis'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'scan_repository',
    title: 'Scan a public repository',
    description:
      'Reads a public GitHub repository, GitLab project (gitlab.com, groups and subgroups too), Bitbucket Cloud repository (bitbucket.org/workspace/repository) or Azure DevOps repository (dev.azure.com/org/project/_git/repository) from its default branch, in memory, and lists the listed dead, retiring and moved APIs its code calls (with file and line), runtimes and frameworks past or near end of life, and deprecated packages or packages a major version behind from its dependency files, with one risk score, 0 to 100 (100 = nothing to fix), in fix-first order, and for each finding an upgrade estimate: its size (small, medium or large) with hours, the files it touches, the breaking changes with links to the release notes, and "Upgrade now" or "Can wait until <date>". Send the address, for example https://github.com/owner/repository or https://gitlab.com/group/project. The code is not stored; only the findings come back. Up to 15 packages are looked up per call (the rest are named as not looked up); known vulnerabilities are not checked here: send a lock file to scan_dependencies, or open scan_page, which checks every package and its vulnerabilities in the browser. A very large repository is read in part, and the answer says so. 30 repository scans an hour per network.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'A public GitHub, GitLab, Bitbucket or Azure DevOps repository address', maxLength: 500 } },
      required: ['url'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'scan_sbom',
    title: 'Scan an SBOM',
    description:
      'Reads a software bill of materials (CycloneDX JSON or SPDX JSON, sent as text) and puts every component through the same checks as scan_dependencies: runtimes and frameworks past or near end of life with the release line to move to, packages marked deprecated with the replacement their maintainer names, packages a major version or more behind, and known vulnerabilities in exact versions (the ones on the US government list of vulnerabilities attackers are known to use are marked kev and listed first). Gives one risk score, 0 to 100 (100 = nothing to fix), with the points of each finding in fix-first order. Only component names and versions are looked up; the SBOM is not stored. At most 40 lookups a call: send a smaller SBOM, or open scan_page, which checks every component in the browser.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The SBOM: CycloneDX JSON or SPDX JSON', maxLength: MAX_BODY - 10_000 },
        file_name: { type: 'string', description: 'Optional: its file name, for example bom.cdx.json', maxLength: 200 },
      },
      required: ['text'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'vendor_health',
    title: 'Is this API vendor healthy?',
    description:
      'Early warning on the company behind an API or SDK, before any official notice. Send the vendor\'s domain (stripe.com, or any address on it). Answers healthy (no warning sign), watch (one sign; healthy companies show these too) or at risk (two or more at once), with each sign dated and linked to its public record: layoff notices, funding gone quiet, executive departures, an acquisition, a changelog gone silent, the domain registration about to end. Adds the named replacement when the Scriptsold graveyard has one. From public filings and company signals; each vendor is looked up at most once a week and answered from that result in between. These are signals, not an announcement: the answer never says a vendor is closing.',
    inputSchema: {
      type: 'object',
      properties: { domain: { type: 'string', description: 'The vendor\'s domain, for example stripe.com (a URL or a subdomain is cut to the domain)', maxLength: 300 } },
      required: ['domain'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    // Row 6222: the dated evidence archive. Listed and callable only while VENDOR_TIMELINE is "1".
    name: 'vendor_timeline',
    title: 'What a vendor\'s own pages said, and when',
    description:
      'The dated record of a vendor\'s own pricing page, terms, changelog, deprecation docs and status page, read once a week by Scriptsold since late December 2026. Send the vendor\'s domain (stripe.com). Answers the changes found, newest first, each dated and linked to the page: price up or down, free plan cut, plan removed, an API or feature being retired (with its date when the page gives one), terms changed, and a changelog with no new dated entry for 60 or 120 days. Each reading is stored with its SHA-256 and chained to the one before, so the record cannot be changed later; chain says whether it checks out. Only changes found with medium or high confidence are listed.',
    inputSchema: {
      type: 'object',
      properties: { domain: { type: 'string', description: 'The vendor\'s domain, for example stripe.com (a URL or a subdomain is cut to the domain)', maxLength: 300 } },
      required: ['domain'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    on: timelineOn,
  },
  {
    // Row 6259: price and plan changes, two readings in agreement before and after.
    name: 'price_changes',
    title: 'Price and plan changes on a vendor\'s pricing page',
    description:
      'Price rises and cuts, removed plans, cut free plans, lowered limits and changed billing units, read from vendors\' own pricing pages once a week. A change is listed only when the page read the same twice before and twice after it, so a page in another currency, a monthly price beside a yearly one or a test version is never listed. Send a vendor domain (stripe.com) for its changes, or nothing for the newest across all vendors. Each change has the date it was last seen before, the date it was first seen after, the date it was read again, and the pricing page.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'A vendor\'s domain, for example stripe.com; leave out for every vendor', maxLength: 300 },
        limit: { type: 'number', description: 'At most this many changes (1 to 100, default 20)' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'forecast',
    title: 'What dies first (Prescience)',
    description:
      'Forecasts what in a project stops working or stops being supported, and when. Send a public repository address in repo (GitHub, GitLab, Bitbucket or Azure DevOps), or a dependency file or SBOM in text with its file_name. Every API, runtime and package found gets the chance it breaks within 6, 12 and 24 months, in three lanes: dies_for_sure (a published end date inside 24 months, or already ended), likely (no date yet, but the signs put the 24-month chance at 30% or more) and safe_for_now, sorted by what breaks first, each with its reasons, their dates and source links, and the fix. Things with no sign are counted, not listed. The rules and their weights are in method; nothing is guessed. The code is not stored. Repository forecasts share the 30-an-hour limit of scan_repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'A public GitHub, GitLab, Bitbucket or Azure DevOps repository address', maxLength: 500 },
        file_name: { type: 'string', description: 'With text: the file name, for example package.json or bom.json', maxLength: 200 },
        text: { type: 'string', description: 'A dependency file or a CycloneDX or SPDX JSON SBOM', maxLength: MAX_BODY - 10_000 },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    // Row 6257
    name: 'upgrade_impact',
    title: 'What breaks if I upgrade?',
    description:
      'Before moving one package (npm or PyPI) or runtime (nodejs or python) to a newer version: which of the breaking changes its maintainers published for the versions crossed touch this code, with file and line, what to write instead, how long it usually takes, and which tested Scriptsold recipe covers it. Send a public repository address in repo (GitHub, GitLab, Bitbucket or Azure DevOps), or up to 50 files, 190 KB together, in files ([{ path, text }]: the files that use the package, plus package.json or requirements.txt). kind is npm, pypi or runtime; name the package (or nodejs / python); from is the version used now (read from the dependency files when left out); to is the version to move to (the newest when left out, for packages). The answer is one of three: "These N places need a change" (places, each with its source), "Nothing we know of breaks here" (said only when every version crossed has a complete record of ours and the whole repository was read), or "We cannot tell, read this" (cannot_tell gives the reasons; sources links the maintainer\'s migration guide, release notes and changelog). check_by_hand lists changes in behaviour code does not show. Covered so far: express, react, react-dom, react-router-dom, vue, next, eslint, jest, mongoose, mongodb, glob, uuid, chalk and other packages that became ES modules only, pydantic, numpy, pandas, SQLAlchemy, Django, Flask, urllib3, the Python library of an AI vendor, and Node.js and Python release lines; for other npm packages, the names the new version no longer exports (from its type definitions). The code is not stored. Shares the 30-an-hour limit of scan_repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'A public GitHub, GitLab, Bitbucket or Azure DevOps repository address', maxLength: 500 },
        files: { type: 'array', maxItems: 50, items: { type: 'object', properties: { path: { type: 'string', maxLength: 300 }, text: { type: 'string', maxLength: MAX_BODY - 10_000 } }, required: ['path', 'text'] }, description: 'Instead of repo: the files to check, each with its path' },
        kind: { type: 'string', enum: ['npm', 'pypi', 'runtime'], description: 'npm, pypi, or runtime (Node.js or Python itself)' },
        name: { type: 'string', description: 'The package name, or nodejs / python for a runtime', maxLength: 214 },
        from: { type: 'string', description: 'The version used now, for example 4.18.2 (optional with repo: read from the dependency files)', maxLength: 40 },
        to: { type: 'string', description: 'The version to move to, for example 5.1.0 or 3.13 (optional for packages: the newest)', maxLength: 40 },
      },
      required: ['kind', 'name'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

// ── data, read once per Worker instance from the site's own published files ────────────────────────────────────────
let cache = null;
// Row 6225: notices posted by vendors live in ctx.registry (merged per request), not in the built /registry.json. They
// are added to the browser-form list here, and a vendor's status and date replace those of a listed API it posted about.
let withNotices = { reg: null, base: null, out: null };
export function addVendorNotices(watchReg, registry) {
  const posted = ((registry && registry.apis) || []).filter((a) => a.source && a.source.vendor_posted);
  if (!posted.length) return watchReg;
  const view = browserRegistry({ copied: registry.copied || { baseline_ids: [] }, apis: posted }).apis;
  const byId = new Map(view.map((a) => [a.id, a]));
  const apis = watchReg.apis.map((a) => (byId.has(a.id) ? { ...a, status: byId.get(a.id).status, date: byId.get(a.id).date, summary: byId.get(a.id).summary, quote: byId.get(a.id).quote, source: byId.get(a.id).source } : a));
  const have = new Set(watchReg.apis.map((a) => a.id));
  return { ...watchReg, apis: [...apis, ...view.filter((a) => !have.has(a.id))] };
}
export async function data(ctx) {
  const base = await baseData(ctx);
  if (!ctx.registry) return base;
  if (withNotices.reg !== ctx.registry || withNotices.base !== base) withNotices = { reg: ctx.registry, base, out: { ...base, watchReg: addVendorNotices(base.watchReg, ctx.registry) } };
  return withNotices.out;
}
async function baseData(ctx) {
  if (cache) return cache;
  const read = async (path) => {
    const r = await ctx.env.ASSETS.fetch(new Request(`https://assets.local${path}`));
    if (!r.ok) throw new Error(`asset ${path} ${r.status}`);
    return r.json();
  };
  const [watchReg, fixReg, options] = await Promise.all([read('/registry.json'), read('/scan/engine/resurrect-registry.json'), read('/scan/replacements.json')]);
  // The APIs with a graveyard page (not every listed API has one).
  const pages = new Set();
  await Promise.all(watchReg.apis.filter((a) => !a.retirement).map(async (a) => {   // row 5992: model retirements have no graveyard page
    try { if ((await ctx.env.ASSETS.fetch(new Request(`https://assets.local/graveyard/${a.id}/`))).ok) pages.add(a.id); } catch { /* no page */ }
  }));
  cache = { watchReg, fixReg, options, pages };
  pageIds = pages;
  return cache;
}

const norm = (s) => String(s || '').trim().toLowerCase();
const statusLine = (api) => STATUS_WORDS[api.status] || api.status;

let pageIds = new Set();
export function apiCard(api) {
  return {
    id: api.id,
    name: api.name,
    status: api.status,
    status_label: statusLine(api),
    date: api.date || null,
    summary: api.summary || '',
    vendor_notice: api.source?.url || null,
    page: pageIds.has(api.id) ? `https://watch.scriptsold.com/graveyard/${api.id}/` : null,
  };
}

/** Listed APIs a free-text query names: detector hits (URLs, paths, SDK imports), then id, name, host and package matches. */
export function findApis(query, reg) {
  const q = norm(query);
  const out = new Map();
  let hits = [];
  try { hits = detect(String(query), reg); } catch { hits = []; }
  for (const h of hits) {
    const api = reg.apis.find((a) => a.id === h.apiId);
    if (!api) continue;
    const row = out.get(api.id) || { api, endpoints: new Set(), evidence: [] };
    if (h.endpointId) row.endpoints.add(h.endpointId);
    for (const e of h.evidence || []) if (!row.evidence.includes(e)) row.evidence.push(e);
    out.set(api.id, row);
  }
  if (!out.size && q) {
    for (const api of reg.apis) {
      const names = [api.id, api.name, ...(api.hosts || []), ...Object.values(api.packages || {}).flat()].map(norm);
      if (names.some((n) => n && (n === q || (q.length >= 4 && (n.includes(q) || q.includes(n)))))) out.set(api.id, { api, endpoints: new Set(), evidence: ['name'] });
    }
    // Row 6003: an exact match ("gpt-4o" -> OpenAI gpt-4o, not gpt-4o-audio-preview) comes first; the order is otherwise kept.
    const exact = (api) => [api.id, api.name, ...(api.aliases || [])].map(norm).some((n) => n === q || n.endsWith(` ${q}`) || n.endsWith(`-${q}`));
    return [...out.values()].sort((a, b) => (exact(b.api) ? 1 : 0) - (exact(a.api) ? 1 : 0));
  }
  return [...out.values()];
}

export function text(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], structuredContent: obj };
}
export function toolError(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

// ── the tools ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function apiStatus(ctx, args) {
  const query = String(args.query || '').slice(0, 2000);
  if (!query.trim()) return toolError('Send a URL, host, endpoint path, SDK import, package name or API name in query.');
  const { watchReg } = await data(ctx);
  const found = findApis(query, watchReg);
  if (!found.length) {
    return text({ query, listed: false, message: `Not on the Scriptsold list of ${watchReg.apis.length} shut-down, retiring, moved or deprecated APIs. That is not proof it works: check the vendor's status page and changelog.` });
  }
  return text({
    query,
    listed: true,
    apis: found.map(({ api, endpoints, evidence }) => ({
      ...apiCard(api),
      matched_on: evidence,
      endpoints: (api.endpoints || []).filter((e) => endpoints.has(e.id)).map((e) => ({ id: e.id, name: e.name, method: e.method || null, path: e.oldPath || null })),
      next: 'Call get_replacement with this id for what replaces it, or rewrite_call with the code that calls it.',
    })),
  });
}

async function getReplacement(ctx, args) {
  const { watchReg, options } = await data(ctx);
  const found = findApis(String(args.api || ''), watchReg);
  if (!found.length) return toolError('That API is not on the Scriptsold list. Call api_status first to find its id.');
  return text({
    apis: found.map(({ api }) => ({
      ...apiCard(api),
      free_trial_key: watchReg.foxapis_key_url || 'https://foxapis.com/trial',
      options: (options.apis?.[api.id] || []).map((o) => ({
        kind: o.kind,
        name: o.name,
        url: o.url,
        covers: o.covers || '',
        input: o.input || '',
        fields: o.fields || [],
        cannot_fill: (o.missing || []).map((m) => ({ field: m.field, why: m.why || '' })),
        effort: o.effort || null,
        effort_why: o.effort_why || '',
        endpoint: o.endpoint || null,
        checked_on: o.checked || null,
      })),
    })),
  });
}

async function rewriteCall(ctx, args) {
  const code = String(args.code || '');
  if (!code.trim()) return toolError('Send the code that makes the old call in code.');
  if (code.length > MAX_CODE) return toolError('That snippet is longer than 100,000 characters. Send the part that makes the call.');
  const language = ['js', 'py', 'curl'].includes(args.language) ? args.language : 'js';
  const { watchReg, fixReg, options } = await data(ctx);
  let hits = [];
  try { hits = detect(code, watchReg); } catch { hits = []; }
  if (!hits.length) return text({ found: [], message: 'No call to a listed dead or retiring API was found in this snippet.' });
  const byApi = new Map();
  for (const h of hits) {
    const g = byApi.get(h.apiId) || { lines: new Set(), endpoints: new Set() };
    if (h.line !== undefined && h.line !== null) g.lines.add(Number(h.line) + 1);
    if (h.endpointId) g.endpoints.add(h.endpointId);
    byApi.set(h.apiId, g);
  }
  const emit = { js: emitJs, py: emitPy, curl: emitCurl }[language];
  const found = [];
  for (const [apiId, g] of byApi) {
    const api = watchReg.apis.find((a) => a.id === apiId);
    const fixApi = (fixReg.apis || []).find((a) => a.id === apiId);
    const eps = (fixApi?.endpoints || []).filter((e) => e.mapping && (g.endpoints.size === 0 || g.endpoints.has(e.id)));
    const rewrites = [];
    for (const ep of eps) {
      let out = null;
      try { out = emit(fixApi, ep); } catch { out = null; }
      rewrites.push({
        endpoint: ep.name,
        new_call: ep.mapping.foxapis ? `${ep.mapping.foxapis.method || 'POST'} https://api.foxapis.com${ep.mapping.foxapis.path}` : null,
        code: out,
        cannot_fill: (ep.mapping.result?.fieldMap || []).filter((r) => r.rule === 'null').map((r) => ({ field: r.old, why: r.reason || r.note || '' })),
      });
    }
    // Row 5992: an AI model retirement: the sentence, the notice and the model id to change to.
    if (api && api.retirement) {
      const h = hits.find((x) => x.apiId === apiId && x.finding);
      found.push({ ...apiCard(api), lines: [...g.lines].sort((a, b) => a - b), finding: h ? h.finding : api.summary, notice: api.source?.url || null, notice_read_on: api.source?.read_on || null, replace_with: (api.retirement.replacement || []).map((id) => ({ kind: 'model', name: id, url: api.source?.url || null })), rewrites: [], page: api.status === 'scheduled' ? `https://watch.scriptsold.com/calendar/${api.id}/` : null, watch: api.status === 'scheduled' ? `https://watch.scriptsold.com/#watch=${api.id}` : null, note: 'Change the model id in the request to the replacement, then run your tests before the date.' });
      continue;
    }
    found.push({
      ...(api ? apiCard(api) : { id: apiId }),
      lines: [...g.lines].sort((a, b) => a - b),
      rewrites,
      // Row 5918: with no drop-in code, name what replaces it (the vendor's successor first) so the agent can move on.
      ...(rewrites.length ? {} : { replace_with: (options.apis?.[apiId] || []).map((o) => ({ kind: o.kind, name: o.name, url: o.url, effort: o.effort || null })) }),
      note: rewrites.length ? 'The code needs FOXAPIS_KEY in the environment; a free key: https://foxapis.com/trial' : 'No drop-in code for this one yet: replace_with lists what replaces it; get_replacement gives the fields each covers.',
    });
  }
  return text({ language, found });
}

const SUBREQUESTS = 50;
const MIN_DETAILS = 6;   // advisory reads kept for the vulnerability check (severity, fixed version)

// Row 6002: say how many were not checked, direct and transitive apart (direct ones are always checked first).
function notCheckedNote(parsed, pk) {
  const total = parsed.packagesInFile ?? parsed.packages.length;
  const c = lookupCounts(parsed.packages, pk);
  const left = total - pk.length;
  const split = parsed.packages.some((p) => p.direct === false) ? ` (${c.direct - c.checked_direct} direct, ${left - (c.direct - c.checked_direct)} transitive)` : '';
  return `${left} of the ${total} packages were not checked${split}: one call has room for ${pk.length} lookups (at most ${MAX_LOOKUPS}), direct dependencies first. Send the rest in another call, or scan the whole repository at https://scriptsold.com/scan/`;
}

async function scanDependencies(ctx, args) {
  const fileName = String(args.file_name || '').split(/[\\/]/).pop();
  const body = String(args.text || '');
  if (!fileName || !body.trim()) return toolError('Send file_name (for example package.json) and the file contents in text.');
  let parsed = null;
  try { parsed = parseManifest(fileName, body); } catch { parsed = null; }
  if (!parsed) return toolError(`${fileName} is not a dependency file this tool reads. Send one of: package.json, package-lock.json, requirements.txt, pyproject.toml, Pipfile.lock, poetry.lock, Gemfile.lock, composer.json, composer.lock, go.mod, Cargo.toml, Cargo.lock, pom.xml, build.gradle, Dockerfile, .nvmrc, .python-version, or an SBOM.`);
  if (!parsed.packages.length && !parsed.runtimes.length) return toolError(`No packages or runtime versions were found in ${fileName}.`);
  const rt = parsed.runtimes.slice(0, 10);
  const products = [...new Set(rt.map((r) => r.product))];
  // Row 6005: one call may make 50 subrequests on this plan. A package lookup takes up to 2 (latest, then its own exact
  // version), each runtime product 1, and the vulnerability check 2 (OSV, the CISA list) plus some advisory reads. Before,
  // 40 lockfile lookups could use the whole budget and the vulnerability check then failed; now lookups stop where the
  // budget ends (at most MAX_LOOKUPS), direct dependencies first, and the note says how many were left.
  const anyExact = parsed.packages.some((p) => isExactVersion(p.version));
  const room = SUBREQUESTS - 2 - products.length - (anyExact ? 2 + MIN_DETAILS : 0);
  const pk = [];
  let reserved = 0;
  for (const p of parsed.packages) {
    const cost = p.exact && p.version ? 2 : 1;
    if (pk.length >= MAX_LOOKUPS || reserved + cost > room) break;
    reserved += cost;
    pk.push(p);
  }
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  const packages = await Promise.all(pk.map(async (p) => {
    const r = await lookupPackage(ctx, { eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact), abandoned: p.abandoned });
    const where = p.direct === undefined ? {} : { direct: p.direct, ...(p.direct === false ? { pulled_in_by: p.via || null, parent: p.parent || null, note: transitiveNote(p) } : {}) };
    return { eco: p.eco, name: p.name, version: String(p.version || ''), ...where, ...r, behind_major: Boolean(r.latest && p.version && behindMajor(p.version, r.latest)) };
  }));
  const cycles = Object.fromEntries(await Promise.all(products.map(async (prod) => [prod, await get(ctx, `https://endoflife.date/api/${prod}.json`)])));
  const runtimes = rt.map((r) => {
    const c = cycles[r.product];
    if (!c || c.status !== 200 || !Array.isArray(c.data)) return { product: r.product, version: String(r.version), status: 'unknown' };
    return { product: r.product, version: String(r.version), ...runtimeStatus(c.data, String(r.version), todayIso, r.product) };
  });
  // Row 6001: known vulnerabilities (OSV) for the exact versions, each marked when CISA lists it as exploited (KEV).
  // Per-advisory reads take what is left of the 50-subrequest budget after the package and runtime reads.
  const exact = packages.filter((p) => isExactVersion(p.version));
  const vulnBudget = Math.max(MIN_DETAILS, Math.min(30, SUBREQUESTS - 2 - reserved - products.length - 2));
  const vr = exact.length ? await vulnsFor(ctx, exact, { maxDetails: vulnBudget }) : null;
  if (vr) {
    const byKey = new Map(vr.packages.map((v) => [`${v.eco}:${v.name}@${v.version}`, v.vulns]));
    for (const p of packages) {
      const list = byKey.get(`${p.eco}:${p.name}@${p.version}`);
      if (!list || !list.length) continue;
      p.vulns = list.map((v) => ({ id: v.id, cve: v.cve, severity: v.severity, fixed: v.fixed, kev: v.kev, url: v.url }));
      p.kev = list.some((v) => v.kev);
    }
  }
  const flagged = (p) => p.deprecated || p.behind_major || (p.vulns && p.vulns.length) || (p.status && !['ok', 'current', 'unknown'].includes(p.status));
  // Row 6005: one 0-100 score from these findings (public/scan/score.js, the same function as the CLI and the Scan page).
  const risk = riskScore(itemsFromAnswers({ packages, runtimes }));
  const inFile = parsed.packagesInFile ?? parsed.packages.length;
  const riskOut = { score: risk.score, points: risk.points, fix_first: risk.lines.slice(0, 10), ...(risk.lines.length > 10 ? { more_lines: risk.lines.length - 10 } : {}), formula: FORMULA, ...(inFile > pk.length ? { covers: `the ${pk.length} of ${inFile} packages checked in this call` } : {}) };
  const flaggedList = packages.filter(flagged).sort((a, b) => (b.kev ? 1 : 0) - (a.kev ? 1 : 0));
  return text({
    file: fileName,
    kind: parsed.kind,
    checked_on: todayIso,
    packages_in_file: parsed.packagesInFile ?? parsed.packages.length,
    packages_checked: pk.length,
    ...(parsed.packages.some((p) => p.direct !== undefined) ? { lookups: lookupCounts(parsed.packages, pk) } : {}),
    risk_score: riskOut,
    runtimes,
    packages_flagged: flaggedList,
    vulnerabilities: vr ? { checked: exact.length, source: 'https://osv.dev', exploited_list: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', kev_loaded: vr.kev_loaded, ...(vr.details_capped ? { note: 'Some advisories were not read in full (CVE, severity, fixed version may be missing); scan the repository on https://scriptsold.com/scan/ for all of them.' } : {}) } : { checked: 0, note: exact.length ? 'The vulnerability database did not answer this time.' : 'No exact versions in this file (a lock file or SBOM has them), so no vulnerability check.' },
    packages_ok: packages.filter((p) => !flagged(p)).map((p) => `${p.name}@${p.version}`),
    ...((parsed.packagesInFile ?? parsed.packages.length) > pk.length ? { note: notCheckedNote(parsed, pk) } : {}),
  });
}

async function watch(ctx, args, request) {
  const email = String(args.email || '').trim();
  const apis = Array.isArray(args.apis) ? args.apis.map(String) : [];
  if (!apis.length) return toolError('Send at least one API id from api_status in apis.');
  // The same path as the "Watch this" button (double opt-in, per-address and per-network limits), called from this site.
  const origin = ctx.env.PUBLIC_ORIGIN || 'https://watch.scriptsold.com';
  const inner = new Request(`${origin}/api/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'cf-connecting-ip': request.headers.get('cf-connecting-ip') || 'unknown' },
    body: JSON.stringify({ email, services: apis }),
  });
  const r = await subscribe(ctx, inner);
  let j = {};
  try { j = await r.json(); } catch { j = {}; }
  if (!r.ok) return toolError(j.error || 'The watch could not be started. Try again later.');
  return text({ started: false, confirmation_sent_to: email, apis, message: `If ${email} can receive alerts, a link is on its way. Nothing starts until that link is opened; an address already watching gets a sign-in link to change its list.` });
}

// Row 6032: the saved-project check (src/lib/project-check.js) on a repository address, with the risk score of score.js.
// Row 6042: the mapping moved to src/lib/project-risk.js, shared with the Projects page (websites too).
export const repoRisk = (items) => projectRisk(items);
async function scanRepository(ctx, args, request) {
  const target = parseRepoTarget(args.url);
  if (!target) return toolError('That is not a public GitHub, GitLab, Bitbucket or Azure DevOps repository address. Send https://github.com/owner/repository, https://gitlab.com/group/project, https://bitbucket.org/workspace/repository or https://dev.azure.com/org/project/_git/repository.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.repoScanLimiter || repoScanLimiter).hit(ip, ctx.now())) return toolError('30 repository scans an hour from one network. Try again in an hour.');
  const r = await checkProject(ctx, { kind: 'repo', target, inputs_json: '{}' }, null);
  if (r.error) return toolError(r.error);
  // Row 6041: every finding carries its upgrade estimate (size and hours, files touched, breaking changes from the release
  // notes, "Upgrade now" or "Can wait until <date>"), and the answer the project total.
  const est = withEstimates(r.result.items, r.result.checked_at.slice(0, 10));
  const items = est.items;
  const pick = (kind, st) => items.filter((i) => i.kind === kind && (!st || st.includes(i.status)));
  const e = (i) => (i.estimate ? { upgrade_estimate: estimateFields(i.estimate) } : {});
  const risk = repoRisk(items);
  return text({
    repository: repoWebUrl(target),
    checked_on: r.result.checked_at.slice(0, 10),
    risk_score: { score: risk.score, points: risk.points, fix_first: risk.lines.slice(0, 10), ...(risk.lines.length > 10 ? { more_lines: risk.lines.length - 10 } : {}), formula: FORMULA, covers: 'APIs, runtimes and the packages looked up in this call; vulnerabilities are not counted here' },
    apis: pick('api').map((i) => ({ id: i.key.slice(4), name: i.name, status: i.status, date: i.date || null, found_in: i.where, notice: i.url || null, fix: i.fix || null, ...e(i) })),
    runtimes: pick('runtime', ['ended', 'scheduled', 'unknown']).map((i) => ({ name: i.name, version: i.version, status: i.status, end_of_life: i.date || null, note: i.note || null, fix: i.fix || null, ...(i.target ? { upgrade_to: i.target } : {}), ...e(i) })),
    packages_flagged: pick('package', ['deprecated', 'behind']).map((i) => ({ eco: i.eco, name: i.name, version: i.version, status: i.status, latest: i.latest || null, note: i.note || null, fix: i.fix || null, ...e(i) })),
    upgrade_estimate_total: est.total ? est.total.text : null,
    packages_ok: pick('package', ['ok']).length,
    packages_not_looked_up: pick('package', ['unknown']).length,
    partial: Boolean(r.result.partial),
    notes: r.result.notes,
    scan_page: scanPageUrl(target),
  });
}

// Row 6042: scan_sbom. The same checks as scan_dependencies, for an SBOM only, with the format and the component count.
async function scanSbom(ctx, args) {
  const body = String(args.text || '');
  if (!body.trim()) return toolError('Send the SBOM (CycloneDX JSON or SPDX JSON) in text.');
  let obj = null;
  try { obj = JSON.parse(body); } catch { obj = null; }
  if (!obj || kindOf('', body) !== 'sbom') return toolError('This is not a CycloneDX JSON or SPDX JSON SBOM. CycloneDX has "bomFormat": "CycloneDX"; SPDX has "spdxVersion". For other dependency files use scan_dependencies.');
  const name = String(args.file_name || '').split(/[\\/]/).pop() || 'bom.json';
  const r = await scanDependencies(ctx, { file_name: name, text: body });
  if (r.isError || !r.structuredContent) return r;
  const format = obj.bomFormat === 'CycloneDX' ? `CycloneDX ${obj.specVersion || ''}`.trim() : String(obj.spdxVersion);
  const components = obj.bomFormat === 'CycloneDX' ? (obj.components || []).length : (obj.packages || []).length;
  return text({ sbom: { format, components }, ...r.structuredContent });
}

// Row 6047: vendor_health. Answered from the stored weekly lookup when it is fresh; otherwise one new lookup on our own
// internal FoxAPIs account, inside its own daily cap (VENDOR_HEALTH_MCP_DAILY_MAX, default 20) and 5 an hour per network.
export const vendorLookupLimiter = createLimiter({ max: 5, windowMs: 3600 * 1000 });
export { cleanVendorDomain };   // row 6064: moved to src/lib/vendor-risk.js (the Doomsday Check uses it too)
async function vendorHealth(ctx, args, request) {
  const domain = cleanVendorDomain(args.domain);
  if (!domain) return toolError('Send the vendor\'s domain in domain, for example stripe.com.');
  const lim = vendorRiskLimits(ctx.env);
  // Not data(ctx): on a fresh instance it reads every graveyard page (100+ asset reads) and the lookup then hits the
  // 50-subrequest limit. The registry bundled in the Worker and one read of the replacement options are enough.
  const watchReg = ctx.registry || { apis: [] };
  const options = await replacementOptions(ctx);
  const known = [...Object.values(VENDOR_PACKAGES.npm), ...Object.values(VENDOR_PACKAGES.pypi)].find((v) => v.domain === domain);
  const api = (watchReg.apis || []).find((a) => (a.hosts || []).some((h) => cleanVendorDomain(h) === domain));
  const vendor = { domain, name: known?.name || api?.name || domain };
  let row = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(domain).first();
  // a failed lookup is not an answer: it may be tried again (inside the same caps)
  const fresh = row && !row.error && row.checked_at >= minusHours(ctx, lim.days * 24);
  let note = null;
  if (!fresh) {
    const ip = request?.headers?.get('cf-connecting-ip') || 'unknown';
    const cap = Math.max(0, Math.floor(Number(ctx.env.VENDOR_HEALTH_MCP_DAILY_MAX)) || 20);
    const used = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_risk_calls WHERE source = 'mcp' AND created_at > ?").bind(minusHours(ctx, 24)).first('n')) || 0;
    if (!ctx.env.FOXAPIS_INTERNAL_KEY) note = 'This vendor has not been looked up yet, and new lookups are not available right now.';
    else if (used >= cap) note = 'This vendor has not been looked up this week, and today\'s budget of new lookups is spent. Try again tomorrow.';
    else if (!(ctx.vendorLookupLimiter || vendorLookupLimiter).hit(ip, ctx.now())) note = 'Five new vendor lookups an hour from one network. Vendors already looked up this week still answer.';
    else row = (await lookupAndStore(ctx, vendor, 'mcp')).row;
  }
  if (row && row.error && row.warning_signs == null) note = note || (row.error === 'company not identified' ? 'The company could not be identified from this domain alone.' : 'The lookup could not be finished just now.');
  const h = healthOf(vendor, row && row.warning_signs != null ? row : null, { today: isoDate(ctx), replacement: replacementFor(domain, watchReg, options), pages: (await vendorPageInfo(ctx, [domain])).get(domain) || null });   // row 6055: the vendor's own pages
  return text({
    domain,
    vendor: vendor.name,
    tier: h.tier,
    label: h.label,
    meaning: h.tip,
    warning_signs: h.signs,
    checks_run: h.checks_run,
    checked_on: h.checked_on,
    pages_checked: h.pages_checked,   // row 6055: the vendor's own pricing, docs, changelog and status pages read this week
    signals: h.signals.map((s) => ({ sign: s.label, date: s.date || null, record: s.url || null, ...(s.snippet ? { changed_line: s.snippet } : {}) })),
    named_replacement: h.replacement ? { name: h.replacement.name, url: h.replacement.url, for_api: h.replacement.for } : null,
    line: h.line,
    note: note || 'Signals, not an announcement: nothing here says the vendor is closing. From public filings and company signals; each vendor is looked up at most once a week.',
  });
}

// Row 6067: Prescience. The saved-project check (a repository, or a dependency file as a 'manifest' project) and the
// forecast of public/scan/forecast.js, the same as the project page, the Fleet report and scriptsold.com/prescience.
const forecastOut = (i) => ({ name: i.name, ...(i.version ? { version: i.version } : {}), kind: i.kind, chance: { m6: i.m6, m12: i.m12, m24: i.m24, text: `${pct(i.m6)} in 6 months, ${pct(i.m12)} in 12, ${pct(i.m24)} in 24` }, breaks_on: i.breaks_on || null, reasons: i.reasons, fix: i.fix || null, ...(i.where ? { found_in: i.where } : {}) });
// Row 6257: upgrade_impact. The same answer as /api/upgrade-impact and the upgrade page (src/lib/upgrade-impact.js).
async function upgradeImpactTool(ctx, args, request) {
  let source;
  if (Array.isArray(args.files) && args.files.length) {
    const total = args.files.reduce((n, f) => n + String(f?.text || '').length, 0);
    if (total > MAX_BODY) return toolError('The files are too large together: send the files that use the package, or a repository address.');
    source = { files: args.files.slice(0, 50).map((f) => ({ path: String(f?.path || 'file').slice(0, 300), text: String(f?.text || '') })) };
  } else {
    const target = parseRepoTarget(args.repo);
    if (!target) return toolError('Send a public repository address in repo, or the files in files.');
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    if (!(ctx.repoScanLimiter || repoScanLimiter).hit(ip, ctx.now())) return toolError('30 repository scans an hour from one network. Try again in an hour.');
    source = { repo: target };
  }
  const deps = ctx.impactDeps || { readRepository, lookupPackage, parseManifest };
  const r = await upgradeImpact(ctx, { eco: args.kind, name: args.name, from: args.from, to: args.to }, source, deps);
  if (r.error) return toolError(r.error);
  return text({ ...(source.repo ? { repository: repoWebUrl(source.repo) } : {}), ...r.result, page: `https://scriptsold.com/scan/upgrade/?${new URLSearchParams({ ...(source.repo ? { repo: source.repo } : {}), kind: r.result.upgrade.kind, name: args.name, from: r.result.upgrade.from, to: r.result.upgrade.to })}` });
}

async function forecastTool(ctx, args, request) {
  const repoArg = String(args.repo || '').trim();
  const body = String(args.text || '');
  let r;
  let source;
  if (repoArg) {
    const target = parseRepoTarget(repoArg);
    if (!target) return toolError('That is not a public GitHub, GitLab, Bitbucket or Azure DevOps repository address. Send https://github.com/owner/repository, https://gitlab.com/group/project, https://bitbucket.org/workspace/repository or https://dev.azure.com/org/project/_git/repository.');
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    if (!(ctx.repoScanLimiter || repoScanLimiter).hit(ip, ctx.now())) return toolError('30 repository scans an hour from one network. Try again in an hour.');
    r = await checkProject(ctx, { kind: 'repo', target, inputs_json: '{}' }, null);
    source = { repository: repoWebUrl(target) };
  } else if (body.trim()) {
    const fileName = String(args.file_name || '').split(/[\\/]/).pop() || (/^\s*\{/.test(body) ? 'bom.json' : '');
    let parsed = null;
    try { parsed = parseManifest(fileName, body); } catch { parsed = null; }
    if (!parsed) return toolError('Send file_name with text (for example package.json, requirements.txt, go.mod or bom.json), or a repository address in repo.');
    if (!parsed.packages.length && !parsed.runtimes.length) return toolError(`No packages or runtime versions were found in ${fileName}.`);
    r = await checkProject(ctx, { kind: 'manifest', target: fileName, inputs_json: JSON.stringify({ packages: parsed.packages, runtimes: parsed.runtimes }) }, null);
    source = { file: fileName, kind: parsed.kind };
  } else return toolError('Send a repository address in repo, or a dependency file or SBOM in text with its file_name.');
  if (r.error) return toolError(r.error);
  const today = r.result.checked_at.slice(0, 10);
  const est = withEstimates(r.result.items, today);
  const f = forecast(fromProject({ items: est.items, checked_at: r.result.checked_at }), { today });
  return text({
    ...source,
    checked_on: today,
    model: f.model,
    project: { m6: f.project.m6, m12: f.project.m12, m24: f.project.m24, text: `Chance something here stops working or stops being supported: ${pct(f.project.m6)} in 6 months, ${pct(f.project.m12)} in 12, ${pct(f.project.m24)} in 24` },
    dies_for_sure: f.lanes.sure.map(forecastOut),
    likely: f.lanes.likely.map(forecastOut),
    safe_for_now: f.lanes.safe.slice(0, 25).map(forecastOut),
    ...(f.lanes.safe.length > 25 ? { safe_for_now_more: f.lanes.safe.length - 25 } : {}),
    no_sign: f.quiet,
    notes: r.result.notes,
    method: METHOD,
    page: 'https://scriptsold.com/prescience',
  });
}

// Row 6259: price_changes, read from the archive only.
async function priceChangesTool(ctx, args) {
  const domain = args.domain ? cleanVendorDomain(args.domain) : null;
  if (args.domain && !domain) return toolError('Send a vendor domain in domain, for example stripe.com, or leave it out.');
  const changes = await priceChanges(ctx, { domain, limit: Math.max(1, Math.min(100, Number(args.limit) || 20)) });
  return text({ domain, count: changes.length, changes, note: changes.length ? 'Each change was read twice before and twice after on the vendor\'s own pricing page.' : `No confirmed price or plan change${domain ? ` for ${domain}` : ''} yet. Pricing pages are read once a week; a change needs two readings in agreement before it is listed.` });
}

// Row 6222: vendor_timeline, read from the archive only (no lookup, nothing spent).
async function vendorTimelineTool(ctx, args) {
  const domain = cleanVendorDomain(args.domain);
  if (!domain) return toolError('Send the vendor\'s domain in domain, for example stripe.com.');
  const t = await vendorTimeline(ctx, domain, { max: 50 });
  if (!t.records) return text({ ...t, note: `${domain} is not in the archive yet. About 1,600 well-known vendors are read once a week; others are added when a watched project uses them.` });
  return text(t);
}

const HANDLERS = { price_changes: priceChangesTool, upgrade_impact: upgradeImpactTool, vendor_timeline: vendorTimelineTool, api_status: apiStatus, get_replacement: getReplacement, rewrite_call: rewriteCall, scan_dependencies: scanDependencies, watch, scan_repository: scanRepository, scan_sbom: scanSbom, vendor_health: vendorHealth, forecast: forecastTool };

// ── JSON-RPC ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

async function handleMessage(ctx, msg, request, spec) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid request');
  const isNote = msg.id === undefined || msg.id === null;
  if (isNote) return null;   // notifications (initialized, cancelled) need no answer
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: spec.serverInfo,
        instructions: spec.instructions,
      });
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: spec.tools.filter((t) => !t.on || t.on(ctx.env)) });   // row 6222: a tool with on(env) only when on
    case 'tools/call': {
      const off = spec.tools.find((t) => t.name === p.name && t.on && !t.on(ctx.env));
      const h = off ? null : spec.handlers[p.name];
      if (!h) return rpcError(msg.id, -32602, `Unknown tool: ${String(p.name).slice(0, 60)}`);
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      // Row 6823: a server may count in its own way (the ChatGPT and Codex plugin counts people, not the shared address).
      const ok = spec.allow ? spec.allow(ctx, request, p) : (ctx.mcpLimiter || spec.limiter).hit(ip, ctx.now());
      if (!ok) return rpcResult(msg.id, toolError('Too many calls from this network. Try again in an hour.'));
      try {
        return rpcResult(msg.id, await h(ctx, p.arguments || {}, request));
      } catch {
        return rpcResult(msg.id, toolError('That check could not be finished just now. Try again in a minute.'));
      }
    }
    case 'resources/list':
      return rpcResult(msg.id, { resources: [] });
    case 'prompts/list':
      return rpcResult(msg.id, { prompts: [] });
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method.slice(0, 60)}`);
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id',
};
const reply = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), {
  status,
  headers: { ...CORS, ...(body === null ? {} : { 'content-type': 'application/json' }), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

/** A stateless Streamable HTTP MCP server for one tool set (row 6011: isitdead.scriptsold.com/mcp uses the same code). */
export function makeMcpServer(spec) {
  return async function serve(ctx, request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method === 'GET') {
      // No server-to-client stream: a GET is answered with 405 (Streamable HTTP lets a server decline it).
      return new Response(JSON.stringify({ name: spec.serverInfo.name, mcp: 'POST JSON-RPC to this address', docs: spec.docs }), { status: 405, headers: { ...CORS, allow: 'POST', 'content-type': 'application/json' } });
    }
    if (request.method !== 'POST') return reply(rpcError(null, -32600, 'Use POST'), 405);
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(rpcError(null, -32600, 'Request too large'), 413);
    let msg;
    try { msg = JSON.parse(raw); } catch { return reply(rpcError(null, -32700, 'Parse error'), 400); }
    if (Array.isArray(msg)) {
      const out = (await Promise.all(msg.slice(0, 20).map((m) => handleMessage(ctx, m, request, spec)))).filter(Boolean);
      return out.length ? reply(out) : reply(null, 202);
    }
    const out = await handleMessage(ctx, msg, request, spec);
    return out ? reply(out) : reply(null, 202);
  };
}

export const mcp = makeMcpServer({
  tools,
  handlers: HANDLERS,
  limiter: mcpLimiter,
  docs: 'https://scriptsold.com/scan/',
  serverInfo: { name: 'scriptsold', title: 'Scriptsold: dead API checks', version: MCP_VERSION },
  instructions: 'Check whether a third-party API, endpoint or SDK has been shut down or is retiring (api_status), get what replaces it (get_replacement), rewrite the old call (rewrite_call), check a dependency file for end-of-life runtimes and deprecated packages (scan_dependencies), scan a whole public GitHub, GitLab, Bitbucket or Azure DevOps repository (scan_repository), check a CycloneDX or SPDX SBOM (scan_sbom), get an early warning on the company behind an API (vendor_health), forecast what in a project dies first and when (forecast), and see what breaks before an upgrade (upgrade_impact). Free, no key.',
});
