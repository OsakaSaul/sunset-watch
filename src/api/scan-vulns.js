// POST /scan/api/vulns (row 5894): known vulnerabilities for exact package versions, from OSV.dev, each flagged when its
// CVE is on CISA's Known Exploited Vulnerabilities list. The page sends only ecosystem, name and an exact version (from
// a lock file or an exact pin), at most 100 at a time. Nothing is stored or logged. Subrequests per call: one OSV batch
// query, at most MAX_DETAILS vulnerability records, one KEV list: 32 at most, under the Workers limit of 50.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';

const MAX_PACKAGES = 100;
const MAX_DETAILS = 30;
const UA = 'scriptsold-scan/0.3 (+https://scriptsold.com/scan/)';
export const OSV_ECO = { npm: 'npm', pypi: 'PyPI', gem: 'RubyGems', composer: 'Packagist', cargo: 'crates.io', maven: 'Maven', go: 'Go' };
const NAME_RE = /^[A-Za-z0-9@][A-Za-z0-9@._/:~+-]{0,213}$/;
const VERSION_RE = /^[0-9A-Za-z.+_-]{1,64}$/;
const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
export const vulnLimiter = createLimiter({ max: 120, windowMs: 3600 * 1000 });

async function getJson(ctx, url, init = {}, cacheTtl = 86400) {
  try {
    const r = await ctx.fetch(url, { ...init, headers: { 'user-agent': UA, accept: 'application/json', ...(init.headers || {}) }, cf: init.method === 'POST' ? undefined : { cacheTtl, cacheEverything: true }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

// The worst severity OSV gives: the advisory database's own word when present, else the CVSS vector's presence.
export function severityOf(v) {
  const words = [v?.database_specific?.severity, ...(v?.affected || []).map((a) => a?.database_specific?.severity), ...(v?.affected || []).map((a) => a?.ecosystem_specific?.severity)]
    .filter(Boolean).map((s) => String(s).toLowerCase());
  for (const w of ['critical', 'high', 'moderate', 'medium', 'low']) if (words.includes(w)) return w === 'moderate' ? 'medium' : w;
  return null;
}

// The first version that fixes it for this package, from the advisory's ranges.
export function fixedFor(v, eco, name) {
  const fixes = [];
  for (const a of v?.affected || []) {
    if (a?.package?.ecosystem !== eco || String(a?.package?.name).toLowerCase() !== String(name).toLowerCase()) continue;
    for (const rg of a.ranges || []) for (const e of rg.events || []) if (e.fixed) fixes.push(String(e.fixed));
  }
  return fixes.length ? fixes.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))[0] : null;
}

export async function scanVulns(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.vulnLimiter || vulnLimiter).hit(ip, ctx.now())) return apiError(429, 'Too many checks from this network. Try again in an hour.', { 'retry-after': '3600' });
  const body = await readJson(request, 16000);
  if (body.response) return body.response;
  const pk = Array.isArray(body.value.packages) ? body.value.packages : [];
  if (pk.length > MAX_PACKAGES) return apiError(400, `Send at most ${MAX_PACKAGES} packages at a time.`);
  for (const p of pk) if (!p || !OSV_ECO[p.eco] || typeof p.name !== 'string' || !NAME_RE.test(p.name) || !VERSION_RE.test(String(p.version ?? ''))) return apiError(400, 'One package is not readable.');
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  if (!pk.length) return json({ checked_on: todayIso, packages: [] });

  const batch = await getJson(ctx, 'https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: pk.map((p) => ({ package: { ecosystem: OSV_ECO[p.eco], name: p.name }, version: String(p.version) })) }) });
  if (!batch || !Array.isArray(batch.results)) return apiError(502, 'The vulnerability database did not answer. Try again in a minute.');
  const idsPer = batch.results.map((r) => (r?.vulns || []).map((v) => String(v.id)).filter((id) => /^[A-Za-z0-9._:-]{3,80}$/.test(id)));
  const unique = [...new Set(idsPer.flat())];
  const detailIds = unique.slice(0, MAX_DETAILS);
  const [details, kev] = await Promise.all([
    Promise.all(detailIds.map((id) => getJson(ctx, `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`))),
    unique.length ? getJson(ctx, KEV_URL, {}, 21600) : Promise.resolve(null),
  ]);
  const byId = new Map(detailIds.map((id, i) => [id, details[i]]));
  const kevByCve = new Map((kev?.vulnerabilities || []).map((k) => [String(k.cveID), String(k.dateAdded || '')]));
  const packages = pk.map((p, i) => ({
    eco: p.eco, name: p.name, version: String(p.version),
    vulns: idsPer[i].map((id) => {
      const v = byId.get(id);
      const cves = [id, ...(v?.aliases || [])].filter((a) => /^CVE-\d{4}-\d+$/.test(a));
      const kevCve = cves.find((c) => kevByCve.has(c)) || null;
      return { id, cve: cves[0] || null, summary: v ? String(v.summary || v.details || '').replace(/\s+/g, ' ').slice(0, 240) : null, published: v?.published ? String(v.published).slice(0, 10) : null, severity: v ? severityOf(v) : null, fixed: v ? fixedFor(v, OSV_ECO[p.eco], p.name) : null, url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`, kev: kevCve ? { cve: kevCve, added: kevByCve.get(kevCve) } : null };
    }),
  }));
  return json({ checked_on: todayIso, packages, details_capped: unique.length > MAX_DETAILS, kev_loaded: Boolean(kev) });
}
