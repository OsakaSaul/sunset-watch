// Row 5929: facts for the "is <package> deprecated?" pages, from the public registries. Run by hand, not by the build:
//   node scripts/package-facts.mjs [name ...]      writes data/package-facts.json (every candidate, with what each source said)
// Sources: the npm registry (the "deprecated" field of the latest version, publish dates), the npm downloads API (last week,
// and the same week a year earlier), PyPI's JSON API (yanked, Inactive classifier, release dates), pypistats (last week),
// and OSV.dev (known vulnerabilities in the latest version). Nothing is written but the one data file.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'scriptsold-build/1.0 (+https://scriptsold.com/)';
const day = (d) => d.toISOString().slice(0, 10);

async function getJson(url, init = {}) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { ...init, headers: { 'user-agent': UA, accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return { status: 404 };
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 3000 * (i + 1))); continue; }
      if (!r.ok) return { status: r.status };
      return { status: 200, data: await r.json() };
    } catch (e) { if (i === 2) return { status: 0, error: String(e?.message || e) }; }
  }
  return { status: 429 };
}

export function weekWindows(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const start = new Date(end); start.setUTCDate(end.getUTCDate() - 6);
  const yEnd = new Date(end); yEnd.setUTCFullYear(end.getUTCFullYear() - 1);
  const yStart = new Date(start); yStart.setUTCFullYear(start.getUTCFullYear() - 1);
  return { now: `${day(start)}:${day(end)}`, yearAgo: `${day(yStart)}:${day(yEnd)}` };
}

async function osv(ecosystem, name, version) {
  const r = await getJson('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: { name, ecosystem }, version }) });
  if (r.status !== 200) return { checked: false };
  const vulns = (r.data.vulns || []).map((v) => ({ id: v.id, aliases: (v.aliases || []).filter((a) => /^CVE-/.test(a)), summary: String(v.summary || v.details || '').split('\n')[0].slice(0, 160) }));
  return { checked: true, version, vulns };
}

export async function npmFacts(name, win) {
  const enc = name.startsWith('@') ? '@' + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
  const doc = await getJson(`https://registry.npmjs.org/${enc}`);
  if (doc.status !== 200) return { ecosystem: 'npm', name, error: `registry ${doc.status}` };
  const latest = doc.data['dist-tags']?.latest;
  const v = doc.data.versions?.[latest] || {};
  const versions = Object.keys(doc.data.versions || {});
  const deprecatedCount = versions.filter((x) => doc.data.versions[x]?.deprecated).length;
  const [dNow, dYear] = await Promise.all([
    getJson(`https://api.npmjs.org/downloads/point/${win.now}/${name}`),
    getJson(`https://api.npmjs.org/downloads/point/${win.yearAgo}/${name}`),
  ]);
  return {
    ecosystem: 'npm', name, latest, deprecated: v.deprecated || null, deprecated_versions: deprecatedCount, versions: versions.length,
    last_publish: doc.data.time?.[latest] || null, first_publish: doc.data.time?.created || null,
    repository: typeof v.repository === 'string' ? v.repository : v.repository?.url || null, homepage: v.homepage || null,
    downloads: { window: win.now, count: dNow.data?.downloads ?? null, year_ago_window: win.yearAgo, year_ago: dYear.data?.downloads ?? null },
    osv: await osv('npm', name, latest),
    registry_url: `https://www.npmjs.com/package/${name}`,
  };
}

export async function pypiFacts(name, win) {
  const doc = await getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (doc.status !== 200) return { ecosystem: 'pypi', name, error: `registry ${doc.status}` };
  const info = doc.data.info || {};
  const latest = info.version;
  const files = doc.data.urls || [];
  const uploaded = files.map((f) => f.upload_time_iso_8601).filter(Boolean).sort();
  const firstRel = Object.values(doc.data.releases || {}).flat().map((f) => f.upload_time_iso_8601).filter(Boolean).sort()[0] || null;
  const recent = await getJson(`https://pypistats.org/api/packages/${encodeURIComponent(name.toLowerCase())}/recent`);
  return {
    ecosystem: 'pypi', name: info.name || name, latest, yanked: !!info.yanked, yanked_reason: info.yanked_reason || null,
    inactive: (info.classifiers || []).includes('Development Status :: 7 - Inactive'), summary: info.summary || null,
    last_publish: uploaded[uploaded.length - 1] || null, first_publish: firstRel, versions: Object.keys(doc.data.releases || {}).length,
    requires_python: info.requires_python || null, project_urls: info.project_urls || null,
    downloads: { window: 'last week (pypistats)', count: recent.data?.data?.last_week ?? null, year_ago: null, year_ago_note: 'pypistats keeps 180 days, so a year-ago figure is not available' },
    osv: await osv('PyPI', info.name || name, latest),
    registry_url: `https://pypi.org/project/${info.name || name}/`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const list = process.argv.slice(2).length ? process.argv.slice(2) : JSON.parse(readFileSync(join(root, 'data', 'package-candidates.json'), 'utf8'));
  const win = weekWindows();
  const out = [];
  for (const item of list) {
    const [eco, name] = item.includes(':') ? item.split(/:(.*)/s) : ['npm', item];
    const f = eco === 'pypi' ? await pypiFacts(name, win) : await npmFacts(name, win);
    out.push({ ...f, fetched_at: new Date().toISOString() });
    console.log(`${eco}:${name}  dep=${f.deprecated ? 'yes' : f.inactive ? 'inactive' : 'no'}  last=${String(f.last_publish).slice(0, 10)}  dl=${f.downloads?.count}  yago=${f.downloads?.year_ago}  vulns=${f.osv?.vulns?.length ?? '?'}`);
  }
  writeFileSync(join(root, 'data', 'package-facts.json'), JSON.stringify(out, null, 1) + '\n');
}
