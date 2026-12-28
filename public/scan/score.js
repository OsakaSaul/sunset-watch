// Scriptsold risk score (row 6005): one number per scan, 0 to 100, where 100 means nothing to fix.
// Score = 100 minus the points of what the scan found, never below 0. Nothing new is looked up: the points come from the
// findings the scan already has. The Scan page, the MCP tool and the CLI all call riskScore() here, so one input gives
// one score everywhere. Each API, runtime and package version counts once, however many files or lines name it.

// [rule, points, what it means]. Highest first; this order also breaks ties in the fix-first list.
export const RULES = [
  ['api-ended', 25, 'an API your code calls has shut down'],
  ['kev', 25, 'a package version with a vulnerability attackers are known to use (CISA KEV list)'],
  ['runtime-ended', 20, 'a runtime or framework past its end of life'],
  ['critical', 15, 'a package version whose worst known vulnerability is critical'],
  ['high', 10, 'a package version whose worst known vulnerability is high'],
  ['api-scheduled', 8, 'an API your code calls has a shutdown date'],
  ['runtime-scheduled', 8, 'a runtime or framework that reaches its end of life within a year'],
  ['medium', 5, 'a package version whose worst known vulnerability is medium, or of unknown severity'],
  ['deprecated', 5, 'a package version its maintainers mark deprecated'],
  ['api-moved', 3, 'an API your code calls has moved to a new address or version'],
  ['low', 2, 'a package version whose worst known vulnerability is low'],
  ['behind', 1, 'a package a major version or more behind its latest release (at most 10 points in all)'],
];
export const BEHIND_CAP = 10;   // behind alone is not a problem, so a big lockfile cannot sink on it
export const POINTS = Object.fromEntries(RULES.map(([r, p]) => [r, p]));
const ORDER = Object.fromEntries(RULES.map(([r], i) => [r, i]));
const SEV = ['critical', 'high', 'medium', 'low'];

export const FORMULA = `Risk score = 100 minus these points, never below 0 (100 = nothing to fix). ${RULES.map(([, p, w]) => `${p}: ${w}`).join('; ')}. A package's vulnerabilities count once, by the worst of them (an exploited one counts as KEV). Each API, runtime and package version counts once.`;

// items: what a scan found, in one shape for every surface:
//   { type: 'api', id, name, status: 'ended' | 'scheduled' | 'moved' }
//   { type: 'runtime', product, version, name, status: 'ended' | 'scheduled' }
//   { type: 'package', eco, name, version, deprecated, behind, vulns: [{ severity, kev }], via }
// -> { score, points, lines: [{ rule, points, what, why }] } with lines sorted most points first (the fix-first order).
export function riskScore(items) {
  const apis = new Map();
  const runtimes = new Map();
  const packages = new Map();
  for (const it of items || []) {
    if (!it) continue;
    if (it.type === 'api' && ['ended', 'scheduled', 'moved'].includes(it.status)) {
      const k = String(it.id);
      const prev = apis.get(k);
      if (!prev || ORDER[`api-${it.status}`] < ORDER[`api-${prev.status}`]) apis.set(k, it);
    } else if (it.type === 'runtime' && ['ended', 'scheduled'].includes(it.status)) {
      const k = `${it.product}@${it.version}`;
      const prev = runtimes.get(k);
      if (!prev || ORDER[`runtime-${it.status}`] < ORDER[`runtime-${prev.status}`]) runtimes.set(k, it);
    } else if (it.type === 'package') {
      const k = `${it.eco}:${it.name}@${it.version}`;
      const p = packages.get(k) || { eco: it.eco, name: it.name, version: String(it.version ?? ''), deprecated: false, behind: false, vulns: [], via: null };
      p.deprecated = p.deprecated || Boolean(it.deprecated);
      p.behind = p.behind || Boolean(it.behind);
      p.vulns.push(...(it.vulns || []));
      p.via = p.via || it.via || null;
      packages.set(k, p);
    }
  }
  const lines = [];
  const add = (rule, what) => lines.push({ rule, points: POINTS[rule], what, why: RULES[ORDER[rule]][2] });
  for (const a of apis.values()) add(`api-${a.status}`, apiName(a.name || a.id));
  for (const r of runtimes.values()) add(`runtime-${r.status}`, r.name || `${r.product} ${r.version}`);
  for (const p of packages.values()) {
    const what = `${p.name} ${p.version}${p.via ? ` (pulled in by ${p.via})` : ''}`;
    if (p.vulns.length) {
      const worst = p.vulns.some((v) => v.kev) ? 'kev' : SEV.find((s) => p.vulns.some((v) => v.severity === s)) || 'medium';
      add(worst, what);
    }
    if (p.deprecated) add('deprecated', what);
    if (p.behind) add('behind', what);
  }
  lines.sort((a, b) => b.points - a.points || ORDER[a.rule] - ORDER[b.rule] || a.what.localeCompare(b.what));
  let behind = 0;
  for (const l of lines) if (l.rule === 'behind' && (behind += 1) > BEHIND_CAP) { l.points = 0; l.why = `${l.why}; the first ${BEHIND_CAP} already count`; }
  const points = lines.reduce((s, l) => s + l.points, 0);
  return { score: Math.max(0, 100 - points), points, lines };
}

export const scoreText = (r) => `Risk score ${r.score}/100 (100 = nothing to fix; ${r.points} point${r.points === 1 ? '' : 's'} found)`;
export const lineText = (l) => `-${l.points}  ${l.what}: ${l.why}`;

// The answers /scan/api/check and the MCP tool give, as items. packages: [{ eco, name, version, deprecated, behindMajor |
// behind_major, vulns }]; runtimes: [{ product, version, status }]. names: product slug -> display name.
export function itemsFromAnswers({ packages = [], runtimes = [] }, { names = {}, via = new Map() } = {}) {
  const out = [];
  for (const r of runtimes) if (r && ['ended', 'scheduled'].includes(r.status)) out.push({ type: 'runtime', product: r.product, version: String(r.version), name: `${names[r.product] || r.product} ${r.version}`, status: r.status });
  for (const p of packages) {
    if (!p || p.error) continue;
    const behind = Boolean(p.behindMajor ?? p.behind_major);
    const vulns = (p.vulns || []).map((v) => ({ severity: v.severity || null, kev: Boolean(v.kev) }));
    if (!p.deprecated && !behind && !vulns.length) continue;
    out.push({ type: 'package', eco: p.eco, name: p.name, version: String(p.version ?? ''), deprecated: Boolean(p.deprecated), behind, vulns, via: p.pulled_in_by || via.get(`${p.eco}:${p.name}@${p.version}`) || null });
  }
  return out;
}

// Transitive packages in parsed dependency files -> Map of "eco:name@version" to the direct dependency that brings it in.
export function viaMap(manifests) {
  const m = new Map();
  for (const f of manifests || []) for (const p of f.packages || []) if (p.direct === false && p.via) m.set(`${p.eco}:${p.name}@${p.version}`, p.via);
  return m;
}

// The Scan page's inputs, as items (row 6005): apis found in code ({ id, name, status }), the /scan/api/check answers
// (dep: { packages, runtimes }) and the /scan/api/vulns answers (vul: [{ eco, name, version, vulns }]).
export function pageItems({ apis = [], dep = null, vul = [], manifests = [], names = {} }) {
  const vulns = new Map((vul || []).map((p) => [`${p.eco}:${p.name}@${p.version}`, p.vulns || []]));
  const packages = (dep?.packages || []).map((p) => ({ ...p, vulns: vulns.get(`${p.eco}:${p.name}@${p.version}`) || [] }));
  const have = new Set(packages.map((p) => `${p.eco}:${p.name}@${p.version}`));
  for (const p of vul || []) if (!have.has(`${p.eco}:${p.name}@${p.version}`)) packages.push(p);
  return [...apis.map((a) => ({ type: 'api', id: a.id, name: a.name, status: a.status })), ...itemsFromAnswers({ packages, runtimes: dep?.runtimes || [] }, { names, via: viaMap(manifests) })];
}

// Row 7124: "Google Custom Search JSON API", not "... API API"
export const apiName = (name) => (/\bAPIs?$/i.test(String(name)) ? String(name) : `${name} API`);
