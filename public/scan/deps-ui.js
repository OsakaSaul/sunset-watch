// Scriptsold Scan v0.2.0 (row 5885): the dependency results. The page has already read the files; this sends only
// package names and versions (8 at a time) to /scan/api/check and draws the answers. Every finding carries its source.
import { callApi } from '/scan/lib/api.js';
import { estimateApi, estimatePackage, estimateRuntime, estimateBlock } from './estimate.js';
import { lookupOrder, transitiveNote } from './manifests.js';
import { behindText } from './first-fix.js';

const MAX_CHECK = 160;
const CHUNK = 8;
// Rank: an ended runtime or framework first, then one ending within a year, a dead API, a deprecated package,
// and last a package behind its latest major (not a problem by itself).
const RANK = { runtimeEnded: 1, runtimeScheduled: 2, deadApi: 3, deprecated: 4, behind: 5 };
const LABEL = {
  ended: { word: 'Ended', cls: 'st-ended' },
  scheduled: { word: 'Scheduled', cls: 'st-scheduled' },
  moved: { word: 'Moved', cls: 'st-moved' },
  deprecated: { word: 'Deprecated', cls: 'st-scheduled' },
  behind: { word: 'Behind latest major', cls: 'st-behind' },
};
import { PRODUCT_NAMES } from './product-names.js';   // row 6067: shared with the forecast
const ECO_NAMES = { npm: 'npm', pypi: 'PyPI', gem: 'RubyGems', composer: 'Packagist', cargo: 'crates.io', maven: 'Maven', go: 'Go' };

// Row 6004: the replacement only as a source names it (the maintainer's deprecation message, Packagist, or the reviewed
// table with its source); otherwise say there is none.
function successorNote(name, s) {
  if (!s) return 'No named replacement.';
  if (s.from === 'reviewed table' || s.from === 'maintainer') return `Replacement: ${s.said}.`;
  if (s.names && s.names.length) return `Replacement named by the maintainer: ${s.names.join(' or ')}.`;
  if (s.upgrade) return `The maintainer says: "${s.said}"`;
  return 'No named replacement.';
}
function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function link(href, text, title) {
  const a = el('a', { href, target: '_blank', rel: 'noopener', title: title || 'Opens the source in a new tab' }, text);
  return a;
}
function badge(kind, extra) {
  const l = LABEL[kind];
  const s = el('span', { class: `st ${l.cls}` }, extra ? `${l.word} ${extra}` : l.word);
  return s;
}

const normNpm = (n) => String(n).trim().toLowerCase();
const normPypi = (n) => String(n).trim().toLowerCase().replace(/[-_.]+/g, '-');
// Dead third-party API SDKs: package names Sunset Watch records for each API.
function deadApis(manifest, watchRegistry) {
  const out = [];
  for (const api of watchRegistry.apis) {
    if (!api.packages) continue;
    for (const p of manifest.packages) {
      const names = p.eco === 'npm' ? (api.packages.npm || []).map(normNpm) : p.eco === 'pypi' ? (api.packages.pypi || []).map(normPypi) : [];
      if (names.includes(p.name)) out.push({ api, pkg: p });
    }
  }
  return out;
}

async function checkAll(packages, runtimes, onProgress) {
  const pk = packages.slice(0, MAX_CHECK);
  const res = { packages: [], runtimes: [], failed: 0, skipped: Math.max(0, packages.length - MAX_CHECK), checkedOn: '' };
  const jobs = [];
  for (let i = 0; i < Math.max(pk.length, runtimes.length); i += CHUNK) jobs.push({ packages: pk.slice(i, i + CHUNK), runtimes: runtimes.slice(i, i + CHUNK) });
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const job = jobs.shift();
      const r = await callApi(window, 'POST', '/scan/api/check', job);
      if (r.ok) { res.packages.push(...r.data.packages); res.runtimes.push(...r.data.runtimes); res.checkedOn = r.data.checked_on; } else res.failed += job.packages.length + job.runtimes.length;
      done += 1;
      onProgress(done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return res;
}

// manifests: [{ file, kind, packages, runtimes }] -> a DOM section
// Row 6257: a package behind its latest major, or a runtime past or near its end, links to the upgrade check
// (/scan/upgrade/), with the repository when one was scanned, so "what breaks if I upgrade?" is one click away.
export function upgradeHref(u, repo) {
  const q = new URLSearchParams();
  if (repo) q.set('repo', repo);
  for (const k of ['kind', 'name', 'from', 'to']) if (u[k]) q.set(k, u[k]);
  return `/scan/upgrade/?${q}`;
}
export async function dependencyResults(manifests, watchRegistry, setStatus, { replacements = null, repo = null } = {}) {
  const section = el('section', { class: 'deps', 'aria-labelledby': 'deps-h' });
  section.append(el('h2', { id: 'deps-h' }, 'Dependencies'));
  const allPk = [];
  const seenPk = new Set();
  const allRt = [];
  const seenRt = new Set();
  for (const m of manifests) {
    for (const p of m.packages) { const k = `${p.eco}:${p.name}:${p.version}`; if (!seenPk.has(k)) { seenPk.add(k); allPk.push(p); } }
    for (const r of m.runtimes) { const k = `${r.product}:${r.version}`; if (!seenRt.has(k)) { seenRt.add(k); allRt.push(r); } }
  }
  const total = Math.ceil(Math.max(Math.min(allPk.length, MAX_CHECK), allRt.length) / CHUNK);
  setStatus(`Checking ${Math.min(allPk.length, MAX_CHECK)} packages and ${allRt.length} runtimes...`);
  const ordered = lookupOrder(allPk);   // row 6002: direct dependencies of every file before any transitive one
  const res = await checkAll(ordered, allRt, (n) => setStatus(`Checking... ${n} of ${total}`));
  const pkInfo = new Map(res.packages.map((p) => [`${p.eco}:${p.name}:${p.version}`, p]));
  const rtInfo = new Map(res.runtimes.map((r) => [`${r.product}:${r.version}`, r]));

  // One row per finding, per file.
  const findings = [];
  for (const m of manifests) {
    for (const r of m.runtimes) {
      const i = rtInfo.get(`${r.product}:${r.version}`);
      if (!i || !['ended', 'scheduled'].includes(i.status)) continue;
      findings.push({ file: m.file, estimateKey: `rt:${r.product}@${r.version}`, estimate: estimateRuntime({ product: r.product, version: r.version, latestCycle: i.latestCycle || i.cycle, target: i.upgrade?.cycle || null, status: i.status, eol: i.eol || null, files: [m.file] }, res.checkedOn), rank: i.status === 'ended' ? RANK.runtimeEnded : RANK.runtimeScheduled, label: i.status, ...(['nodejs', 'python'].includes(r.product) && (i.upgrade?.cycle || i.latestCycle) ? { upgrade: { kind: 'runtime', name: r.product, from: r.version, to: String(i.upgrade?.cycle || i.latestCycle) } } : {}), what: `${PRODUCT_NAMES[r.product] || r.product} ${i.cycle}`, version: r.version, date: i.eol || '', note: `${r.from}.${i.next ? ` Move to ${PRODUCT_NAMES[r.product] || r.product} ${i.next.cycle}${i.next.lts ? ' (LTS)' : ''}${i.next.latest ? `, latest ${i.next.latest}` : ''}, ${i.next.eol ? `supported until ${i.next.eol}` : 'no end date set yet'}.` : i.latestCycle && i.latestCycle !== i.cycle ? ` Newest release line: ${i.latestCycle}.` : ''}`, sources: [[i.url, 'endoflife.date'], ...(i.link ? [[i.link, 'release notes']] : [])] });
    }
    for (const d of deadApis(m, watchRegistry)) {
      findings.push({ file: m.file, estimateKey: `api:${d.api.id}`, estimate: estimateApi({ status: d.api.status, date: d.api.date || null, options: replacements?.apis?.[d.api.id] || [], files: [m.file] }, res.checkedOn), rank: RANK.deadApi, label: d.api.status, what: `${d.pkg.name} (${d.api.name} API)`, version: d.pkg.version, date: d.api.date || '', note: d.api.summary || '', sources: [[d.api.source.url, 'vendor notice']] });
    }
    for (const p of m.packages) {
      const i = pkInfo.get(`${p.eco}:${p.name}:${p.version}`);
      if (!i || i.error) continue;
      if (i.deprecated) findings.push({ file: m.file, estimateKey: `pkg:${p.eco}:${p.name}@${p.version}`, estimate: estimatePackage({ status: 'deprecated', version: p.version, latest: i.latest, replacement: i.deprecated.replacement || null, notes: i.notes || null, files: [m.file] }), rank: RANK.deprecated, label: 'deprecated', what: `${p.name} (${ECO_NAMES[p.eco]})`, version: p.version, date: res.checkedOn, dateNote: 'as of', note: `${i.deprecated.message}${/[.!?]\s*$/.test(String(i.deprecated.message || '')) ? '' : '.'} ${successorNote(p.name, i.deprecated.successor)}${transitiveNote(p) ? ` ${transitiveNote(p)}` : ''}`, sources: [[i.deprecated.source || i.url, ECO_NAMES[p.eco]], ...(i.deprecated.successor?.source && i.deprecated.successor.source !== (i.deprecated.source || i.url) ? [[i.deprecated.successor.source, 'replacement source']] : [])] });
      else if (i.behindMajor) findings.push({ file: m.file, estimateKey: `pkg:${p.eco}:${p.name}@${p.version}`, estimate: estimatePackage({ status: 'behind', version: p.version, latest: i.latest, notes: i.notes || null, files: [m.file] }), rank: RANK.behind, label: 'behind', ...(['npm', 'pypi'].includes(p.eco) ? { upgrade: { kind: p.eco, name: p.name, from: p.version, to: i.latest } } : {}), what: `${p.name} (${ECO_NAMES[p.eco]})`, version: p.version, date: res.checkedOn, dateNote: 'as of', note: `Latest is ${i.latest}. Not a problem by itself.`, sources: [[i.url, ECO_NAMES[p.eco]]] });
    }
  }
  findings.sort((a, b) => a.rank - b.rank || String(a.date).localeCompare(String(b.date)));

  const counts = `${manifests.length} file${manifests.length === 1 ? '' : 's'}: ${allPk.length} packages and ${allRt.length} runtimes or frameworks read.`;
  section.append(el('p', { class: 'status-line' }, `${counts} ${findings.filter((f) => f.rank < 5).length} need attention, ${findings.filter((f) => f.rank === 5).length} are behind the latest major.`));
  if (res.skipped) { const left = ordered.slice(MAX_CHECK); const tr = left.filter((p) => p.direct === false).length; section.append(el('p', { class: 'muted' }, `Only the first ${MAX_CHECK} packages were checked, direct dependencies first; ${res.skipped} were left out${tr ? ` (${res.skipped - tr} direct, ${tr} transitive)` : ''}.`)); }
  if (res.failed) section.append(el('p', { class: 'muted' }, `${res.failed} could not be checked just now (a registry did not answer). Scan again in a minute.`));

  // One line per problem: the same runtime named in two files (composer.json and its lock) counts once.
  const seenTop = new Set();
  const top = findings.filter((f) => {
    if (f.rank >= 5) return false;
    const k = `${f.label}|${f.what.replace(/ \d+(\.\d+)*$/, '')}`;
    if (seenTop.has(k)) return false;
    seenTop.add(k);
    return true;
  }).slice(0, 5);
  if (top.length) {
    section.append(el('h3', {}, `Fix ${top.length === 1 ? 'this' : `these ${top.length}`} first`));
    const ol = el('ol', { class: 'fix-first' });
    for (const f of top) {
      const li = el('li');
      li.append(badge(f.label, f.label === 'scheduled' && f.date ? `(${f.date})` : ''), document.createTextNode(` ${f.what} ${f.version} `), el('span', { class: 'muted' }, `in ${f.file}`));
      ol.append(li);
    }
    section.append(ol);
  }
  if (!findings.length) section.append(el('p', {}, 'Nothing ended, scheduled to end, deprecated or behind its latest major among what was checked.'));

  // Row 6848: what needs attention stays open, file by file; packages that are only behind are folded under one line.
  const rowOf = new Map();
  const tables = (into, list) => { for (const m of manifests) {
    const rows = list.filter((f) => f.file === m.file);
    if (!rows.length) continue;
    into.append(el('h3', { class: 'file-h' }, m.file));
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'deps-table' });
    const head = el('tr');
    for (const h of ['Label', 'What', 'Version', 'Date', 'Why', 'Source', 'Estimated work']) head.append(el('th', { scope: 'col' }, h));
    const thead = el('thead');
    thead.append(head);
    table.append(thead);
    const tb = el('tbody');
    for (const f of rows) {
      const tr = el('tr');
      for (const k of [f.estimateKey, `${f.what.replace(/ \([^)]*\)$/, '')} ${f.version}`]) if (!rowOf.has(k)) rowOf.set(k, tr);
      const tdL = el('td');
      tdL.append(badge(f.label));
      const tdS = el('td');
      f.sources.forEach(([href, text], i) => { if (i) tdS.append(document.createTextNode(' · ')); tdS.append(link(href, text)); });
      if (f.upgrade) { tdS.append(document.createTextNode(' · ')); tdS.append(el('a', { href: upgradeHref(f.upgrade, repo), title: `See which lines of ${repo ? 'this repository' : 'your code'} the changes from ${f.upgrade.from} to ${f.upgrade.to} touch` }, 'What breaks if I upgrade?')); }
      tr.append(tdL, el('td', {}, f.what), el('td', { class: 'mono' }, f.version || '-'), el('td', { class: 'mono', title: f.dateNote ? 'The day the registry was checked' : 'The date the source gives' }, f.date ? `${f.dateNote ? `${f.dateNote} ` : ''}${f.date}` : '-'), el('td', {}, f.note), tdS);
      const tdE = el('td');
      const eb = estimateBlock(f.estimate);
      if (eb) tdE.append(eb);
      tr.append(tdE);
      tb.append(tr);
    }
    table.append(tb);
    wrap.append(table);
    into.append(wrap);
  } };
  tables(section, findings.filter((f) => f.rank < RANK.behind));
  const late = findings.filter((f) => f.rank === RANK.behind);
  if (late.length) {
    const fold = el('details', { class: 'behind-fold' });
    fold.append(el('summary', { title: 'Open or close the list of packages a major version or more behind their latest release' }, behindText(new Set(late.map((f) => f.estimateKey)).size, late.length)));
    tables(fold, late);
    section.append(fold);
  }
  return { section, findings, rows: rowOf, read: { packages: allPk.length, checked: Math.min(allPk.length, MAX_CHECK), files: manifests.length }, gaps: res.failed > 0 || res.skipped > 0, answers: res };   // answers: read by the risk score (row 6005)
}
