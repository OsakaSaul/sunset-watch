// Row 6257: "what breaks if I upgrade?", answered before the upgrade.
// For one package (npm or PyPI) or runtime (Node.js or Python) moving from one version to another, in one repository:
// which of the changes the maintainers published for the versions crossed touch THIS code, with file and line, what to
// write instead, how long it usually takes, and which of our tested recipes covers it.
//
// Sources, always linked: the maintainer's migration guide or release notes (src/lib/upgrade-breaks.js and
// public/scan/breaking.js, written by hand), the package's changelog from its registry record, and for npm packages that
// ship type definitions, the exported names of both versions compared (a name the new version no longer exports, used here).
//
// Three answers, never more sure than the records allow:
//   places   "These N places need a change"        at least one line matched a recorded change
//   none     "Nothing we know of breaks here"      no line matched AND every version crossed has a COMPLETE record AND
//                                                  the whole repository was read
//   unknown  "We cannot tell, read this"           anything else (a version with no complete record, a partial read, no
//                                                  record at all): the reasons and the maintainer's notes are listed
// Pure parts (planFor, makeMatcher, decide, exportNames) have no network; upgradeImpact does the reading.
import { PACKAGE_BREAKS, RUNTIME_EXTRA, CODE_FILES, RUNTIME_FILES, importsRe } from './upgrade-breaks.js';
import { BREAKING, notesUrl } from '../../public/scan/breaking.js';
import { cmpVersion, recipesFor, provenLine, RECIPES_PAGE } from './fix-recipes.js';
import { estimatePackage, estimateRuntime, estimateFields } from '../../public/scan/estimate.js';

export const HEADLINES = {
  places: (n) => (n === 1 ? 'This 1 place needs a change' : `These ${n} places need a change`),
  none: () => 'Nothing we know of breaks here',
  unknown: () => 'We cannot tell, read this',
};
export const MAX_PLACES = 200;
const PER_CHANGE = 40;
const RUNTIMES = { nodejs: 'Node.js', python: 'Python', node: 'Node.js' };
const clean = (v) => String(v || '').trim().replace(/^[v=^~<>\s]+/, '').replace(/[^\w.+-].*$/, '');
const major = (v) => { const p = clean(v).split('.'); return Number(p[0]) === 0 && p[1] !== undefined ? `0.${Number(p[1])}` : String(Number(p[0])); };
const majorNum = (line) => (String(line).startsWith('0.') ? Number(String(line).slice(2)) / 1000 : Number(line));

/** Normalise the request: eco npm | pypi | runtime; name lower case; versions without ranges. */
export function normalise({ eco, name, from, to }) {
  let e = String(eco || '').toLowerCase();
  let n = String(name || '').trim();
  if (['node', 'nodejs', 'node.js', 'python'].includes(n.toLowerCase()) && (!e || e === 'runtime')) { e = 'runtime'; n = n.toLowerCase() === 'python' ? 'python' : 'nodejs'; }
  if (e === 'pip' || e === 'python' || e === 'pip3') e = 'pypi';
  if (e === 'node' || e === 'yarn' || e === 'pnpm') e = 'npm';
  if (!['npm', 'pypi', 'runtime'].includes(e)) return { error: 'Say which kind: npm, pypi, or runtime (nodejs or python).' };
  if (e === 'runtime' && !['nodejs', 'python'].includes(n)) return { error: 'Runtimes covered: nodejs and python.' };
  if (!/^(@[a-z0-9][\w.-]*\/)?[A-Za-z0-9][\w.-]{0,213}$/.test(n)) return { error: 'That is not a package name.' };
  if (e === 'npm') n = n.toLowerCase();
  if (e === 'pypi') n = n.toLowerCase().replace(/[-_.]+/g, '-');
  const f = clean(from); const t = clean(to);
  if (f && !/^\d/.test(f)) return { error: 'The version you use now must start with a number, for example 4.18.2.' };
  if (t && !/^\d/.test(t)) return { error: 'The version to move to must start with a number, for example 5.1.0.' };
  if (f && t && cmpVersion(f, t) >= 0) return { error: `${t} is not newer than ${f}.` };
  return { eco: e, name: n, from: f, to: t };
}

const pypiKey = (n) => n.replace(/-/g, '');
const RUNTIME_RECORDS = new Map();   // built once per runtime: the matcher and the plan must hold the same objects
function recordsOf(eco, name) {
  if (eco === 'runtime') {
    if (RUNTIME_RECORDS.has(name)) return RUNTIME_RECORDS.get(name);
    const base = (BREAKING[name] || []).map((b) => ({ in: b.in, source: notesUrl(name, b.in) || '', complete: false, runtime: true, changes: [{ what: b.what, find: b.find || null, change: b.fix ? 'the deterministic rewrite in the Fix-it pull request' : (b.todo || ''), anyFile: true }] }));
    const extra = (RUNTIME_EXTRA[name] || []).map((x) => ({ in: x.in, source: x.source, complete: false, runtime: true, changes: [{ what: x.what, find: x.find, change: x.change, anyFile: true }] }));
    RUNTIME_RECORDS.set(name, [...base, ...extra]);
    return RUNTIME_RECORDS.get(name);
  }
  const table = PACKAGE_BREAKS[eco] || {};
  return table[name] || table[pypiKey(name)] || (eco === 'npm' && name === 'react-dom' ? table.react : null) || [];
}

/** Which records the move crosses, and which crossed versions have no complete record. */
export function planFor(spec) {
  const { eco, name, from, to } = spec;
  const all = recordsOf(eco, name);
  const crossed = all.filter((r) => cmpVersion(from, r.in) < 0 && cmpVersion(to, r.in) >= 0);
  const gaps = [];
  if (eco === 'runtime') {
    gaps.push(`Our list of ${RUNTIMES[name]} removals is not complete for any release line: each release also removes things code text does not show (C API, build options, platforms). Read the release notes linked below.`);
  } else if (!all.length) {
    gaps.push(`We have no record of ${name}'s breaking changes yet. Read its changelog, linked below.`);
  } else {
    const a = majorNum(major(from)); const b = majorNum(major(to));
    const lines = [...new Set(all.map((r) => major(r.in)))];
    const crossedLines = [];
    for (let m = Math.floor(a) + 1; m <= Math.floor(b); m += 1) crossedLines.push(String(m));
    if (a < 1 && b < 1 && major(from) !== major(to)) crossedLines.push(major(to));
    for (const l of crossedLines) {
      const rs = crossed.filter((r) => major(r.in) === l);
      if (!rs.length) gaps.push(`${name} ${l}: ${lines.includes(l) ? 'not fully' : 'not'} on our record. Read its notes for that version.`);
      else if (!rs.every((r) => r.complete)) gaps.push(`${name} ${l}: our list covers the main changes in ${rs.map((r) => r.source).join(', ')}, not all of them.`);
    }
    for (const r of crossed) if (!r.complete && !crossedLines.includes(major(r.in))) gaps.push(`${name} ${r.in}: our list covers the main changes, not all of them.`);
    if (!crossedLines.length && !crossed.length) gaps.push(`${from} to ${to} stays inside one major version. We keep records of major versions only: by its version rules this should not break code, but read the changelog, linked below.`);
  }
  return { crossed, gaps: [...new Set(gaps)], known: all.length > 0 };
}

/** A visitor for every code file: collects candidate places for ALL of the package's records (the versions are not
 *  always known before the dependency files are read); decide() keeps those of the records crossed. */
export function makeMatcher(spec, { keepImporting = false } = {}) {
  const { eco, name } = spec;
  const records = recordsOf(eco, name);
  const codeRe = eco === 'runtime' ? RUNTIME_FILES[name] : CODE_FILES[eco];
  const module = records.find((r) => r.module)?.module;
  const imp = eco === 'runtime' ? null : importsRe(eco, name, module);
  const hits = [];
  const importing = [];   // files that import the package (npm): text kept for the type-definition comparison
  let files = 0; let importingFiles = 0; let keptBytes = 0;
  const counts = new Map();
  const visit = (rel, text) => {
    const cfgOnly = !codeRe.test(rel);
    files += 1;
    const uses = imp ? imp.test(text) : true;
    if (uses && imp) importingFiles += 1;
    if (uses && keepImporting && imp && keptBytes < 2_000_000) { importing.push({ path: rel, text }); keptBytes += text.length; }
    let lines = null;
    records.forEach((r, ri) => r.changes.forEach((c, ci) => {
      if (!c.find) return;
      if (c.files ? !c.files.test(rel) : cfgOnly) return;
      if (!c.anyFile && !uses) return;
      const key = `${ri}:${ci}`;
      if ((counts.get(key) || 0) >= PER_CHANGE) return;
      lines = lines || text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].length > 2000 || !c.find.test(lines[i])) continue;
        hits.push({ rec: r, change: c, file: rel, line: i + 1, code: lines[i].trim().slice(0, 160) });
        counts.set(key, (counts.get(key) || 0) + 1);
        if (c.once || (counts.get(key) || 0) >= PER_CHANGE) break;
      }
    }));
  };
  return { visit, hits, importing, stats: () => ({ files, importingFiles }) };
}

/** Exported names of a .d.ts text (export function/const/class/interface/type/enum/namespace X, export { a, b as c },
 *  export default). Re-exports from other files are returned in `from` for the caller to follow. */
export function exportNames(dts) {
  const names = new Set();
  const from = [];
  const t = String(dts || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const m of t.matchAll(/\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum|namespace|module)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of t.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}(\s*from\s*['"]([^'"]+)['"])?/g)) {
    for (const part of m[1].split(',')) { const p = part.trim().replace(/^type\s+/, ''); if (!p) continue; const n = p.split(/\s+as\s+/).pop().trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n); }
  }
  for (const m of t.matchAll(/\bexport\s+\*\s+(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s*['"]([^'"]+)['"]/g)) { if (m[1]) names.add(m[1]); else from.push(m[2]); }
  if (/\bexport\s+default\b|\bexport\s*=\s*/.test(t)) names.add('default');
  // declare namespace X { export function y } under "export = X": the namespace members are the API
  if (/\bexport\s*=\s*([A-Za-z_$][\w$]*)/.test(t)) for (const m of t.matchAll(/^\s+(?:export\s+)?(?:function|const|let|var|class|interface|type)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  return { names, from };
}

/** Lines in files that import `name` and use a removed export: import { R } from 'name', or alias.R. */
export function removedUses(name, removed, importing) {
  const out = [];
  if (!removed.length) return out;
  const n = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const set = new Set(removed);
  for (const f of importing) {
    const aliases = new Set();
    for (const m of f.text.matchAll(new RegExp(`import\\s+(?:\\*\\s+as\\s+)?([A-Za-z_$][\\w$]*)\\s*(?:,\\s*\\{[^}]*\\})?\\s*from\\s*['"]${n}['"]|(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*require\\(\\s*['"]${n}['"]\\s*\\)`, 'g'))) aliases.add(m[1] || m[2]);
    const lines = f.text.split(/\r?\n/);
    lines.forEach((l, i) => {
      const named = new RegExp(`\\{([^}]*)\\}\\s*(from\\s*['"]${n}['"]|=\\s*require\\(\\s*['"]${n}['"])`).exec(l);
      const used = new Set();
      if (named) for (const p of named[1].split(',')) { const x = p.trim().replace(/^type\s+/, '').split(/\s+as\s+|\s*:\s*/)[0].trim(); if (set.has(x)) used.add(x); }
      for (const a of aliases) for (const m of l.matchAll(new RegExp(`\\b${a.replace(/\$/g, '\\$')}\\.([A-Za-z_$][\\w$]*)`, 'g'))) if (set.has(m[1])) used.add(m[1]);
      for (const u of used) out.push({ file: f.path, line: i + 1, code: l.trim().slice(0, 160), what: `${u} is no longer exported by ${name} (its type definitions)`, change: 'see the changelog for what replaces it', source: 'types' });
    });
    if (out.length >= PER_CHANGE) break;
  }
  return out.slice(0, PER_CHANGE);
}

/** The answer from the hits, the plan and how the code was read. */
export function decide(spec, plan, hits, { readAll = true, readNote = '', typeUses = [], typeNote = '', notes = [] } = {}) {
  const crossedSet = new Set(plan.crossed);
  const places = hits.filter((h) => crossedSet.has(h.rec)).map((h) => ({ file: h.file, line: h.line, code: h.code, what: h.change.what, change: h.change.change, since: h.rec.in, source: h.rec.source }))
    .concat(typeUses.map((u) => ({ ...u, since: spec.to })))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .filter((p, i, arr) => !i || p.file !== arr[i - 1].file || p.line !== arr[i - 1].line || p.what !== arr[i - 1].what)
    .slice(0, MAX_PLACES);
  const byHand = [];
  for (const r of plan.crossed) for (const c of r.changes) if (!c.find) byHand.push({ what: c.what, since: r.in, source: r.source });
  const cannot = [...plan.gaps];
  if (!readAll) cannot.push(readNote || 'Only part of the repository was read, so a place may be missing.');
  if (typeNote) cannot.push(typeNote);
  const verdict = places.length ? 'places' : cannot.length ? 'unknown' : 'none';
  const sources = [];
  const add = (label, url) => { if (url && !sources.some((s) => s.url === url)) sources.push({ label, url }); };
  for (const r of plan.crossed) add(`${spec.eco === 'runtime' ? RUNTIMES[spec.name] : spec.name} ${r.in}`, r.source);
  for (const n of notes) add(n.label, n.url);
  return {
    verdict,
    headline: HEADLINES[verdict](places.length),
    ...(verdict === 'places' && cannot.length ? { also: 'There may be more places: see cannot_tell.' } : {}),
    places,
    files_to_change: [...new Set(places.map((p) => p.file))].length,
    check_by_hand: byHand,
    cannot_tell: cannot,
    sources,
  };
}

function recipeList(spec) {
  const f = spec.eco === 'runtime' ? { runtime: spec.name, version: spec.from, target: spec.to } : { library: spec.name.replace(/-dom$/, ''), version: spec.from, target: spec.to };
  return recipesFor(f).map((r) => ({ id: r.id, title: r.title, proven: provenLine(r.id) || null, how_long: r.time, page: RECIPES_PAGE }));
}

function estimateFor(spec, places) {
  const sites = { files: new Set(places.map((p) => p.file)).size, lines: places.length };
  const e = spec.eco === 'runtime'
    ? estimateRuntime({ product: spec.name, version: spec.from, latestCycle: spec.to, target: spec.to, status: 'ok', eol: null, files: [...new Set(places.map((p) => p.file))] }, null)
    : estimatePackage({ status: 'behind', version: spec.from, latest: spec.to, sites: places.length ? sites : null, files: [...new Set(places.map((p) => p.file))] });
  const f = estimateFields(e);
  return f ? { effort: f.effort, hours: f.hours, why: f.why } : null;
}

const UA = { 'user-agent': 'scriptsold-upgrade/0.1 (+https://scriptsold.com/scan/upgrade/)' };
async function text(ctx, url) {
  try { const r = await ctx.fetch(url, { headers: UA, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(6000) }); if (!r.ok) { await r.body?.cancel().catch(() => {}); return null; } const t = await r.text(); return t.length > 3_000_000 ? null : t; } catch { return null; }
}
// The exported names of one npm version, from its own type definitions (types / typings, else index.d.ts), following
// "export * from" inside the package at most 8 files. null when the version ships none.
async function versionExports(ctx, name, version) {
  const base = `https://cdn.jsdelivr.net/npm/${name}@${version}`;
  const pj = await text(ctx, `${base}/package.json`);
  let entry = null;
  try { const j = JSON.parse(pj || '{}'); entry = j.types || j.typings || (j.exports?.['.']?.types) || null; } catch { entry = null; }
  const first = entry ? String(entry).replace(/^\.\//, '') : 'index.d.ts';
  const names = new Set();
  const queue = [first]; const seen = new Set(); let read = 0;
  while (queue.length && read < 8) {
    const f = queue.shift(); if (seen.has(f)) continue; seen.add(f);
    const t = await text(ctx, `${base}/${f}`); read += 1;
    if (t === null) { if (read === 1) return null; continue; }
    // Types declared inside `declare module` blocks or spread over /// <reference> files (mongoose does this) are not
    // read here: comparing half a list would call a name removed when it moved (backtest: mongoose.connection).
    if (/^\s*declare\s+module\s+['"]|^\/\/\/\s*<reference\s+path=/m.test(t)) return null;
    const r = exportNames(t);
    r.names.forEach((n) => names.add(n));
    const dir = f.includes('/') ? f.replace(/\/[^/]*$/, '/') : '';
    for (const x of r.from) if (x.startsWith('.')) queue.push((dir + x.replace(/^\.\//, '')).replace(/(\.d)?(\.[cm]?ts|\.js)?$/, '.d.ts'));
  }
  return names.size ? names : null;
}

/**
 * The full check. spec: { eco, name, from?, to? }; source: { repo } (a repository target, see repo-host.js) or
 * { files: [{ path, text }] } (files sent by an agent). deps: { readRepository, lookupPackage, parseManifest } injected
 * so tests run offline.
 */
export async function upgradeImpact(ctx, rawSpec, source, deps) {
  const spec = normalise(rawSpec);
  if (spec.error) return { error: spec.error };
  const m = makeMatcher(spec, { keepImporting: spec.eco === 'npm' });
  let readAll = true; let readNote = ''; let collected = []; let scanned = 0;
  if (source.repo) {
    const got = await deps.readRepository(ctx, source.repo, { visit: m.visit, scan: false });   // no dead-API scan: the whole budget reads call sites
    if (got.error) return { error: got.error };
    readAll = !got.out.partial;
    if (!readAll) readNote = 'The repository is large: only part of its code was read, so a place may be missing.';
    collected = got.out.collected || [];
    scanned = got.out.scannedFiles || 0;
  } else {
    for (const f of (source.files || []).slice(0, 50)) { const p = String(f.path || 'file'); const t = String(f.text || ''); if (/(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|setup\.cfg|\.nvmrc|\.python-version)$/.test(p)) collected.push({ path: p, text: t }); m.visit(p, t); scanned += 1; }
    readAll = false;
    readNote = 'Only the files you sent were read, not the whole project.';
  }
  // The version in use, from the dependency files when it was not given.
  let foundIn = null;
  if (!spec.from && spec.eco !== 'runtime') {
    for (const c of collected) {
      let parsed = null; try { parsed = deps.parseManifest(c.path.split('/').pop(), c.text); } catch { parsed = null; }
      const p = (parsed?.packages || []).find((x) => (x.eco === spec.eco || (!x.eco)) && String(x.name).toLowerCase().replace(spec.eco === 'pypi' ? /[-_.]+/g : /$^/, '-') === spec.name);
      if (p && /^\d/.test(clean(p.version))) { spec.from = clean(p.version); foundIn = c.path; break; }
    }
    if (!spec.from) return { error: `${spec.name} was not found with a version in this project's dependency files. Say which version you use now.` };
  }
  if (!spec.from) return { error: 'Say which version you use now.' };
  const notes = [];
  if (spec.eco !== 'runtime') {
    const r = await deps.lookupPackage(ctx, { eco: spec.eco, name: spec.name, version: spec.from }).catch(() => null);
    if (!spec.to) { if (!r?.latest) return { error: `${spec.eco === 'npm' ? 'npm' : 'PyPI'} did not give the newest version of ${spec.name}. Say which version to move to.` }; spec.to = clean(r.latest); }
    if (r?.notes) notes.push({ label: `${spec.name} changelog`, url: r.notes });
    if (r?.url) notes.push({ label: `${spec.name} on ${spec.eco === 'npm' ? 'npm' : 'PyPI'}`, url: r.url });
  } else {
    if (!spec.to) return { error: 'Say which release line to move to, for example 22 or 3.13.' };
    const line = (v) => (spec.name === 'nodejs' ? String(Number(clean(v).split('.')[0])) : clean(v).split('.').slice(0, 2).join('.'));
    for (let v = line(spec.from), guard = 0; guard < 20; guard += 1) {
      const nx = spec.name === 'nodejs' ? String(Number(v) + 1) : `${v.split('.')[0]}.${Number(v.split('.')[1]) + 1}`;
      if (cmpVersion(nx, line(spec.to)) > 0) break;
      const u = notesUrl(spec.name, nx); if (u) notes.push({ label: `${RUNTIMES[spec.name]} ${nx} release notes`, url: u });
      v = nx;
    }
  }
  if (cmpVersion(spec.from, spec.to) >= 0) return { error: `${spec.to} is not newer than ${spec.from}.` };
  const plan = planFor(spec);
  // npm: compare the exported names of both versions' type definitions, used only to add places (never to say "safe").
  let typeUses = []; let typeNote = '';
  if (spec.eco === 'npm' && major(spec.from) !== major(spec.to)) {
    const [a, b] = await Promise.all([versionExports(ctx, spec.name, spec.from), versionExports(ctx, spec.name, spec.to)]);
    if (a && b) typeUses = removedUses(spec.name, [...a].filter((x) => !b.has(x) && x !== 'default'), m.importing);
    else if (!plan.known) typeNote = `${spec.name} ${a ? spec.to : spec.from} ships no type definitions we could read, so its exported names were not compared.`;
  }
  const d = decide(spec, plan, m.hits, { readAll, readNote, typeUses, typeNote, notes });
  return {
    result: {
      ...d,
      upgrade: { kind: spec.eco, name: spec.eco === 'runtime' ? RUNTIMES[spec.name] : spec.name, from: spec.from, to: spec.to, ...(foundIn ? { version_found_in: foundIn } : {}) },
      estimate: estimateFor(spec, d.places),
      recipes: recipeList(spec),
      read: { code_files: scanned, files_using_it: spec.eco === 'runtime' ? null : m.stats().importingFiles, whole_project: readAll },
      method: 'Each version crossed is checked against the changes its maintainers published (linked in sources), and, for npm packages with type definitions, the names the new version no longer exports. A line counts only in a file that uses the package. "Nothing we know of breaks here" is said only when every version crossed has a complete record and the whole project was read.',
    },
  };
}

/** No network: the answer for files already read (a Fix-it pull request reads at most 20 code files). note says how much
 *  of the project that is, and goes into cannot_tell, so this answer never says "Nothing we know of breaks here". */
export function impactFromFiles(rawSpec, files, note) {
  const spec = normalise(rawSpec);
  if (spec.error || !spec.from || !spec.to) return null;
  const m = makeMatcher(spec);
  for (const f of files || []) if (f && typeof f.text === 'string') m.visit(f.path, f.text);
  return decide(spec, planFor(spec), m.hits, { readAll: false, readNote: note || 'Only some of the files were read.' });
}

/** Markdown lines for a Fix-it pull request (src/lib/fixit-upgrade.js), the same answer as the page. */
export function impactPrLines(r) {
  if (!r) return [];
  const out = ['', '## What breaks with this upgrade', `**${r.headline}.**${r.also ? ` ${r.also}` : ''}`];
  for (const p of r.places.slice(0, 30)) out.push(`- \`${p.file}:${p.line}\`: ${p.what}. Write instead: ${p.change}.`);
  if (r.places.length > 30) out.push(`- ... and ${r.places.length - 30} more.`);
  if (r.check_by_hand.length) { out.push('', 'Check by hand (not visible in code):'); for (const c of r.check_by_hand) out.push(`- ${c.what} (${c.source})`); }
  if (r.cannot_tell.length) { out.push('', 'What we could not check:'); for (const c of r.cannot_tell) out.push(`- ${c}`); }
  if (r.sources.length) out.push('', `Sources: ${r.sources.map((s) => s.url).join(' ')}`);
  return out;
}
