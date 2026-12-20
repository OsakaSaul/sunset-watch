// Row 6067: Prescience from files: dependency files, SBOMs and code in, the forecast out. One function for the
// /prescience page and the CLI (`scriptsold forecast`); each passes its own `check` (the page calls /scan/api/check
// through lib/api.js, the CLI calls it with its own client). Only package names and versions go to the check; code is
// read here, for the API calls it makes, and never sent.
import { parseManifest } from './manifests.js';
import { detect } from './engine/detect.js';
import { forecast, fromCheck } from './forecast.js';

const normNpm = (n) => String(n).trim().toLowerCase();
const normPypi = (n) => String(n).trim().toLowerCase().replace(/[-_.]+/g, '-');

function apiRow(api, via) {
  return { id: api.id, kind: api.kind, name: api.name, status: api.status, date: api.date || '', url: api.source?.url || '', read_on: api.source?.read_on || null, fix: api.successor?.name ? `move to ${api.successor.name}` : '', via };
}

// files: [{ path, text }] -> { manifests, code, packages, runtimes, apis }
export function readFiles(files, registry) {
  const manifests = [];
  const code = [];
  for (const f of files) {
    const name = String(f.path || '').split(/[\\/]/).pop();
    let m = null;
    try { m = parseManifest(name, f.text); } catch { m = null; }
    if (m && (m.packages?.length || m.runtimes?.length)) manifests.push({ file: f.path || `pasted ${m.kind}`, ...m });
    else code.push(f);
  }
  const packages = [];
  const runtimes = [];
  const seenP = new Set();
  const seenR = new Set();
  for (const m of manifests) {
    for (const p of m.packages || []) { const k = `${p.eco}:${p.name}@${p.version}`; if (!seenP.has(k)) { seenP.add(k); packages.push(p); } }
    for (const r of m.runtimes || []) { const k = `${r.product}@${r.version}`; if (!seenR.has(k)) { seenR.add(k); runtimes.push(r); } }
  }
  const apis = new Map();
  for (const f of code) {
    let hits = [];
    try { hits = detect(f.text, registry); } catch { hits = []; }
    for (const h of hits) { const a = registry.apis.find((x) => x.id === h.apiId); if (a && !apis.has(a.id) && a.status !== 'active') apis.set(a.id, apiRow(a, f.path || 'pasted code')); }
  }
  // An SDK package of a listed API counts as calling it.
  for (const a of registry.apis) {
    if (!a.packages || apis.has(a.id) || a.status === 'active') continue;
    const npm = (a.packages.npm || []).map(normNpm);
    const pypi = (a.packages.pypi || []).map(normPypi);
    const p = packages.find((x) => (x.eco === 'npm' && npm.includes(normNpm(x.name))) || (x.eco === 'pypi' && pypi.includes(normPypi(x.name))));
    if (p) apis.set(a.id, apiRow(a, `package ${p.name}`));
  }
  return { manifests, code, packages, runtimes, apis: [...apis.values()] };
}

// What goes to the check: names and versions only, in chunks.
export function checkJobs(packages, runtimes, { chunk = 8, max = 120 } = {}) {
  const pk = packages.slice(0, max).map((p) => ({ eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact) }));
  const rt = runtimes.map((r) => ({ product: r.product, version: String(r.version) }));
  const jobs = [];
  for (let i = 0; i < Math.max(pk.length, rt.length); i += chunk) jobs.push({ packages: pk.slice(i, i + chunk), runtimes: rt.slice(i, i + chunk) });
  return { jobs, left: Math.max(0, packages.length - max) };
}

// check: async (job) -> { packages, runtimes, checked_on } | null (failed). today: 'YYYY-MM-DD'.
// archived: { path, url } when the repository is archived (read-only), else null.
export async function forecastFiles(files, { registry, check, today, max = 120, archived = null, onProgress = () => {} }) {
  const read = readFiles(files, registry);
  const { jobs, left } = checkJobs(read.packages, read.runtimes, { max });
  const answers = { packages: [], runtimes: [], checked_on: today };
  let failed = 0;
  let done = 0;
  const queue = [...jobs];
  const worker = async () => {
    while (queue.length) {
      const job = queue.shift();
      let r = null;
      try { r = await check(job); } catch { r = null; }
      if (r) { answers.packages.push(...(r.packages || [])); answers.runtimes.push(...(r.runtimes || [])); if (r.checked_on) answers.checked_on = r.checked_on; } else failed += job.packages.length + job.runtimes.length;
      done += 1;
      onProgress(done, jobs.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const f = forecast(fromCheck({ apis: read.apis, answers, archived }), { today: answers.checked_on || today });
  return { ...f, read: { files: read.manifests.length, code_files: read.code.length, packages: read.packages.length, runtimes: read.runtimes.length, apis: read.apis.length, not_checked: left, failed } };
}

// What breaks first, in words: "first to break: Node.js 22 on 2027-04-30", or for a date already past "already past its
// date: Node.js 18 (2025-04-30)". '' when nothing has a date or a lane.
export function firstToBreak(f) {
  const i = f.lanes.sure.find((x) => x.breaks_on) || f.lanes.sure[0] || f.lanes.likely[0] || null;
  if (!i) return '';
  const name = `${i.name}${i.version ? ` ${i.version}` : ''}`;
  if (!i.breaks_on) return `first to break: ${name}`;
  return i.breaks_on < f.today ? `already past its date: ${name} (${i.breaks_on})` : `first to break: ${name} on ${i.breaks_on}`;
}

// A short share line: "3 die for sure, 2 likely, 14 safe for now; first to break: X on 2027-01-11".
export function headline(f) {
  const first = firstToBreak(f);
  return `${f.lanes.sure.length} die for sure, ${f.lanes.likely.length} likely, ${f.lanes.safe.length} safe for now${first ? `; ${first}` : ''}`;
}
