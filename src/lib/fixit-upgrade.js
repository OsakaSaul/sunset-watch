// Row 6041: Fix-it upgrade pull requests, the plan. Pure: no network, no storage. Shared by the GitHub App (src/api/fixit.js)
// and the CLI's `scan --fix` preview (cli/scriptsold.js), so both show the same edits.
//
// Three kinds, each ONE pull request:
//   runtime  a runtime past (or near) end of life: its version pins move to the target release line, the LOWEST line still
//            supported for 6+ months (src/lib/successor.js upgradeLine). Pins read: .nvmrc, .node-version,
//            .python-version, engines.node in package.json, requires-python in pyproject.toml, node-version /
//            python-version in GitHub Actions workflows (scalars and [a, b] lists), and FROM node:/python: in Dockerfiles.
//            Then, for the removals on record in the release lines crossed (public/scan/breaking.js), a deterministic
//            rewrite where one exists, else a TODO comment above the line. Nothing else is touched.
//   runner   a GitHub-hosted runner image GitHub retired (an old Ubuntu, Windows or macOS image named in runs-on): moved
//            to the image GitHub names instead.
//   package  ONE package, to the lowest version of its newest major line that is not deprecated and has no known
//            vulnerability (OSV.dev), in package.json or a requirements file. Not done when a lock file pins it: Fix-it
//            cannot run the package manager, and a manifest that disagrees with its lock file fails `npm ci`.
// Hard rule unchanged: never the default branch; every change is a pull request the owner reads and merges.
import { BREAKING, breakingBetween, cycleLess, notesUrl } from '../../public/scan/breaking.js';
import { estimatePackage, estimateRuntime, estimateLine, estimateFields } from '../../public/scan/estimate.js';
import { recipesFor, recipePrLines } from './fix-recipes.js';
import { impactPrLines } from './upgrade-impact.js';   // row 6257: the same answer as the upgrade page
// The same prefix as src/lib/fixit.js (a test checks): kept here so the CLI copy does not pull in the rewrite engine.
export const BRANCH_PREFIX = 'scriptsold/fix-';

export const NAMES = { nodejs: 'Node.js', python: 'Python' };
export const MAX_CODE_FILES = 25;

// GitHub-hosted runner images GitHub retired, with the image it names instead. Source: GitHub's runner-images notices.
export const RETIRED_RUNNERS = {
  'ubuntu-18.04': { to: 'ubuntu-22.04', ended: '2023-04-03' },
  'ubuntu-20.04': { to: 'ubuntu-22.04', ended: '2025-04-15' },
  'windows-2019': { to: 'windows-2022', ended: '2025-06-30' },
  'macos-11': { to: 'macos-14', ended: '2024-06-28' },
  'macos-12': { to: 'macos-14', ended: '2024-12-03' },
};
export const RUNNERS_SOURCE = 'https://github.com/actions/runner-images#available-images';

const base = (p) => String(p || '').split('/').pop().toLowerCase();
const isWorkflow = (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(String(p || ''));
const isDockerfile = (p) => { const n = base(p); return n === 'dockerfile' || n.endsWith('.dockerfile') || n.startsWith('dockerfile.'); };
export const LOCK_FILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'pipfile.lock', 'uv.lock'];

/** The release line of a version for a product: "14" for Node.js 14.17.0, "3.8" for Python 3.8.10. null when not numbered. */
export function lineOf(product, v) {
  const m = /^v?(\d+)(?:\.(\d+))?/.exec(String(v ?? '').trim());
  if (!m) return null;
  if (product === 'nodejs') return m[1];
  return m[2] === undefined ? null : `${m[1]}.${m[2]}`;
}

// ── Finding the pins ─────────────────────────────────────────────────────────────────────────────────────────────────
// Each finder returns [{ line (0-based), product, version, replace(target) -> new line text | null }].
const KEY = { nodejs: /^(\s*-?\s*)(node-version|node_version|node)(\s*:\s*)(.*?)(\s*(?:#.*)?)$/, python: /^(\s*-?\s*)(python-version|python_version|python)(\s*:\s*)(.*?)(\s*(?:#.*)?)$/ };
const unq = (s) => String(s).trim().replace(/^(['"])(.*)\1$/, '$2');

function scalarSwap(raw, product, target) {
  const v = unq(raw);
  if (/\$\{\{|^lts|latest|^\*$|^$/.test(v)) return null;
  const line = lineOf(product, v);
  if (!line || !cycleLess(line, target)) return null;
  const q = /^(['"])/.exec(String(raw).trim())?.[1] || '';
  const tail = /\.x$/.test(v) ? '.x' : '';
  const out = `${target}${tail}`;
  // YAML: an unquoted 3.10 reads as the number 3.1, so a Python line is always quoted.
  return q ? `${q}${out}${q}` : product === 'python' ? `'${out}'` : out;
}

function workflowPins(lines, product, target) {
  const out = [];
  lines.forEach((l, i) => {
    const m = KEY[product].exec(l);
    if (!m) return;
    const val = m[4];
    if (/^\[.*\]$/.test(val.trim())) {
      const items = val.trim().slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
      let changed = false;
      const mapped = items.map((x) => { const s = scalarSwap(x, product, target); if (s) { changed = true; return s; } return x; });
      if (!changed) return;
      const seen = new Set();
      const dedup = mapped.filter((x) => { const k = unq(x); if (seen.has(k)) return false; seen.add(k); return true; });
      out.push({ line: i, product, version: unq(items.find((x) => scalarSwap(x, product, target))), text: `${m[1]}${m[2]}${m[3]}[${dedup.join(', ')}]${m[5]}` });
      return;
    }
    const s = scalarSwap(val, product, target);
    if (s) out.push({ line: i, product, version: unq(val), text: `${m[1]}${m[2]}${m[3]}${s}${m[5]}` });
  });
  return out;
}

function dockerPins(lines, product, target) {
  const img = product === 'nodejs' ? 'node' : product === 'python' ? 'python' : null;
  if (!img) return [];
  const re = new RegExp(`^(\\s*FROM\\s+(?:--platform=\\S+\\s+)?(?:docker\\.io/)?(?:library/)?${img}:)([0-9][0-9.]*)([-\\w.]*)(.*)$`, 'i');
  const out = [];
  lines.forEach((l, i) => {
    const m = re.exec(l);
    if (!m) return;
    const line = lineOf(product, m[2]);
    if (!line || !cycleLess(line, target)) return;
    // Old Debian variants are not published for new lines: buster/stretch/jessie move to bookworm.
    const variant = m[3].replace(/(stretch|buster|jessie)/, 'bookworm');
    out.push({ line: i, product, version: m[2], text: `${m[1]}${target}${variant}${m[4]}`, variantChanged: variant !== m[3] });
  });
  return out;
}

function rangeSwap(range, product, target) {
  const r = String(range).trim();
  const line = lineOf(product, (/(\d+(?:\.\d+)?)/.exec(r) || [])[1]);
  if (!line || !cycleLess(line, target)) return null;
  if (/\|\||<|\s-\s/.test(r)) return `>=${target}`;
  const m = /^(\^|~|>=|>|=)?\s*v?\d+(?:\.\d+)*(\.x)?$/.exec(r);
  if (!m) return `>=${target}`;
  const op = m[1] === '>' ? '>=' : m[1] || '';
  return `${op}${target}${m[2] || ''}`;
}

function jsonEnginePins(lines, target) {
  const out = [];
  let inEngines = false;
  let depth = 0;
  lines.forEach((l, i) => {
    if (/"engines"\s*:\s*\{/.test(l)) { inEngines = true; depth = 0; }
    if (inEngines) {
      const m = /^(\s*"node"\s*:\s*")([^"]*)(".*)$/.exec(l);
      if (m) { const s = rangeSwap(m[2], 'nodejs', target); if (s) out.push({ line: i, product: 'nodejs', version: m[2], text: `${m[1]}${s}${m[3]}` }); }
      depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length;
      if (depth <= 0 && /\}/.test(l)) inEngines = false;
    }
  });
  return out;
}

function pyprojectPins(lines, target) {
  const out = [];
  lines.forEach((l, i) => {
    const m = /^(\s*(?:requires-python|python)\s*=\s*")([^"]*)(".*)$/.exec(l);
    if (!m) return;
    const r = m[2].trim();
    const ver = /(\d+\.\d+)/.exec(r)?.[1];
    if (!ver || !cycleLess(ver, target) || /</.test(r)) return;
    const op = /^(\^|~=|~|>=|==)/.exec(r)?.[1] || '>=';
    out.push({ line: i, product: 'python', version: r, text: `${m[1]}${op === '==' ? '>=' : op}${target}${m[3]}` });
  });
  return out;
}

/** The pins of one product in one file, each with its replacement line for the target release line. */
export function pinsIn(file, product, target) {
  const path = String(file.path || '');
  const lines = String(file.text || '').split('\n');
  const n = base(path);
  if (product === 'nodejs' && (n === '.nvmrc' || n === '.node-version') || product === 'python' && n === '.python-version') {
    const i = lines.findIndex((l) => l.trim());
    if (i < 0) return [];
    const v = lines[i].trim();
    const line = lineOf(product, v);
    if (!line || !cycleLess(line, target)) return [];
    return [{ line: i, product, version: v, text: lines[i].replace(v, `${/^v/.test(v) && product === 'nodejs' ? 'v' : ''}${target}`) }];
  }
  if (product === 'nodejs' && n === 'package.json') return jsonEnginePins(lines, target);
  if (product === 'python' && n === 'pyproject.toml') return pyprojectPins(lines, target);
  if (isWorkflow(path)) return workflowPins(lines, product, target);
  if (isDockerfile(path)) return dockerPins(lines, product, target);
  return [];
}

/** Every pinned version of the product in these files: [{ path, line, version }]. */
export function findPins(files, product) {
  const out = [];
  for (const f of files || []) for (const p of pinsIn(f, product, '999')) out.push({ path: f.path, line: p.line + 1, version: p.version });
  return out;
}

// ── Code changes for the removals on record ─────────────────────────────────────────────────────────────────────────
const LANG_OF = (p) => (/\.py$/i.test(p) ? 'python' : /\.(c|m)?[jt]sx?$/i.test(p) ? 'js' : null);
const COMMENT = { python: '#', js: '//' };

/** For one file: apply the deterministic rewrites, and put a TODO above lines that need a person. */
export function codeChanges(file, product, fromLine, toLine) {
  const lang = LANG_OF(file.path);
  if (!lang) return null;
  const rules = breakingBetween(product, fromLine, toLine).filter((b) => b.find && b.lang === lang);
  if (!rules.length) return null;
  const lines = String(file.text).split('\n');
  const out = [];
  const done = [];
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const rule = rules.find((r) => r.find.test(l));
    if (!rule) { out.push(l); continue; }
    const fixed = rule.fix ? rule.fix(l) : null;
    if (fixed && fixed !== l) { out.push(...fixed.split('\n')); done.push({ path: file.path, line: i + 1, what: rule.what, how: 'rewritten', since: rule.in }); continue; }
    const prev = out[out.length - 1] || '';
    if (!/TODO\(scriptsold\)/.test(prev)) {
      const ind = /^\s*/.exec(l)[0];
      out.push(`${ind}${COMMENT[lang]} TODO(scriptsold): ${rule.todo || `${rule.what}; see the release notes.`} ${notesUrl(product, rule.in) || ''}`.trimEnd());
      done.push({ path: file.path, line: i + 1, what: rule.what, how: 'todo', since: rule.in });
    }
    out.push(l);
  }
  let after = out.join('\n');
  for (const r of rules) if (r.post && done.some((d) => d.how === 'rewritten' && d.what === r.what)) after = r.post(after);
  return after === file.text ? null : { after, done };
}

// ── Plans ───────────────────────────────────────────────────────────────────────────────────────────────────────────
function merge(changes, path, before, after, lines) {
  const c = changes.find((x) => x.path === path);
  if (c) { c.after = after; c.lines.push(...lines); } else changes.push({ path, before, after, lines: [...lines] });
}

function applyPins(file, pins) {
  const lines = String(file.text).split('\n');
  for (const p of pins) lines[p.line] = p.text;
  return lines.join('\n');
}

/**
 * runtime: { product, version (the oldest pinned), status, eol, source (endoflife.date page), target, targetEol }
 * pinFiles / codeFiles: [{ path, text }] -> null, or the plan.
 */
export function planRuntimeUpgrade(pinFiles, codeFiles, runtime) {
  const { product, target } = runtime;
  if (!NAMES[product] || !target) return null;
  const changes = [];
  const pins = [];
  const notes = [];
  for (const f of pinFiles || []) {
    if (!f || typeof f.text !== 'string') continue;
    const ps = pinsIn(f, product, target);
    if (!ps.length) continue;
    merge(changes, f.path, f.text, applyPins(f, ps), ps.map((p) => p.line + 1));
    for (const p of ps) { pins.push({ path: f.path, line: p.line + 1, from: p.version }); if (p.variantChanged) notes.push(`${f.path} line ${p.line + 1}: the old Debian image variant is not published for ${NAMES[product]} ${target}, so it moves to bookworm.`); }
  }
  if (!changes.length) return null;
  const fromLine = lineOf(product, runtime.version) || lineOf(product, pins[0]?.from);
  const code = [];
  for (const f of (codeFiles || []).slice(0, MAX_CODE_FILES)) {
    if (!f || typeof f.text !== 'string' || changes.some((c) => c.path === f.path)) continue;
    const r = fromLine ? codeChanges(f, product, fromLine, target) : null;
    if (!r) continue;
    merge(changes, f.path, f.text, r.after, r.done.map((d) => d.line));
    code.push(...r.done);
  }
  const id = `runtime-${product}`;
  return {
    kind: 'runtime', apiId: id, apiName: `${NAMES[product]} ${fromLine || runtime.version}`, branch: `${BRANCH_PREFIX}${id}`,
    product, from: fromLine || String(runtime.version), target, runtime, changes, pins, code, notes,
    breaking: fromLine ? breakingBetween(product, fromLine, target).map((b) => ({ what: b.what, since: b.in, notes: notesUrl(product, b.in) })) : [],
    commitMessage: (path) => `Scriptsold Fix-it: ${NAMES[product]} ${fromLine || runtime.version} to ${target} in ${path}`,
  };
}

/** runner: retired GitHub-hosted images in workflow files -> null, or the plan. */
export function planRunnerUpgrade(workflowFiles, todayIso) {
  const changes = [];
  const found = [];
  for (const f of workflowFiles || []) {
    if (!f || !isWorkflow(f.path) || typeof f.text !== 'string') continue;
    const lines = f.text.split('\n');
    const hit = [];
    lines.forEach((l, i) => {
      const m = /^(\s*(?:-\s*)?(?:runs-on|os)\s*:\s*)(.*?)(\s*(?:#.*)?)$/.exec(l);
      if (!m) return;
      let changed = false;
      const swap = (x) => { const k = unq(x); const r = RETIRED_RUNNERS[k]; if (r && (!todayIso || r.ended <= todayIso)) { changed = true; found.push({ path: f.path, line: i + 1, from: k, to: r.to, ended: r.ended }); return x.replace(k, r.to); } return x; };
      const v = m[2];
      const nv = /^\[.*\]$/.test(v.trim()) ? `[${[...new Set(v.trim().slice(1, -1).split(',').map((x) => swap(x.trim())))].join(', ')}]` : swap(v);
      if (changed) { lines[i] = `${m[1]}${nv}${m[3]}`; hit.push(i + 1); }
    });
    if (hit.length) changes.push({ path: f.path, before: f.text, after: lines.join('\n'), lines: hit });
  }
  if (!changes.length) return null;
  return { kind: 'runner', apiId: 'runner-images', apiName: 'retired GitHub runner images', branch: `${BRANCH_PREFIX}runner-images`, changes, found, commitMessage: (path) => `Scriptsold Fix-it: retired runner image in ${path}` };
}

// ── Packages ────────────────────────────────────────────────────────────────────────────────────────────────────────
const sv = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const svLess = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

/**
 * The version to move one package to: the lowest release of its newest major line that is newer than the one in use, not
 * deprecated and not vulnerable. versions: every published version; deprecated / vulnerable: Sets of versions.
 * -> { version } | null (prereleases are never picked).
 */
export function pickPackageTarget(versions, { current, deprecated = new Set(), vulnerable = new Set() }) {
  const list = (versions || []).map((v) => [String(v), sv(v)]).filter(([, p]) => p).sort((a, b) => (svLess(a[1], b[1]) ? -1 : 1));
  if (!list.length) return null;
  const top = Math.max(...list.map(([, p]) => p[0]));
  const cur = sv(current) || [0, 0, 0];
  const pick = list.find(([v, p]) => p[0] === top && svLess(cur, p) && !deprecated.has(v) && !vulnerable.has(v));
  return pick ? { version: pick[0] } : null;
}

/** The versions to ask OSV.dev about, lowest first: at most `max` of the newest major line above `current`. */
export function candidates(versions, current, max = 5) {
  const list = (versions || []).map((v) => [String(v), sv(v)]).filter(([, p]) => p).sort((a, b) => (svLess(a[1], b[1]) ? -1 : 1));
  if (!list.length) return [];
  const top = Math.max(...list.map(([, p]) => p[0]));
  const cur = sv(current) || [0, 0, 0];
  return list.filter(([, p]) => p[0] === top && svLess(cur, p)).slice(0, max).map(([v]) => v);
}

/** pkg: { eco: npm | pypi, name, version, target, status, notes (release notes page) } -> plan | { refused } | null */
export function planPackageUpgrade(files, allPaths, pkg) {
  const lockHit = (allPaths || []).find((p) => LOCK_FILES.includes(base(p)));
  if (lockHit) return { refused: `a lock file (${lockHit}) pins it: run the package manager to update it` };
  const changes = [];
  const esc = pkg.name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  for (const f of files || []) {
    const n = base(f.path);
    const lines = String(f.text || '').split('\n');
    const hit = [];
    if (pkg.eco === 'npm' && n === 'package.json') {
      const re = new RegExp(`^(\\s*"${esc}"\\s*:\\s*")(\\^|~|>=|=)?(\\d[^"]*)(".*)$`);
      lines.forEach((l, i) => { const m = re.exec(l); if (m) { lines[i] = `${m[1]}${m[2] || ''}${pkg.target}${m[4]}`; hit.push(i + 1); } });
    } else if (pkg.eco === 'pypi' && /^requirements.*\.txt$/.test(n)) {
      const re = new RegExp(`^(\\s*${esc}(?:\\[[^\\]]*\\])?\\s*==\\s*)([^\\s;#]+)(.*)$`, 'i');
      lines.forEach((l, i) => { const m = re.exec(l); if (m) { lines[i] = `${m[1]}${pkg.target}${m[3]}`; hit.push(i + 1); } });
    }
    if (hit.length) changes.push({ path: f.path, before: f.text, after: lines.join('\n'), lines: hit });
  }
  if (!changes.length) return null;
  const id = `pkg-${pkg.eco}-${pkg.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`.slice(0, 60);
  return { kind: 'package', apiId: id, apiName: `${pkg.name} ${pkg.version}`, branch: `${BRANCH_PREFIX}${id}`, pkg, changes, commitMessage: (path) => `Scriptsold Fix-it: ${pkg.name} ${pkg.version} to ${pkg.target} in ${path}` };
}

// ── The pull request text ───────────────────────────────────────────────────────────────────────────────────────────
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The estimate for a plan (the same rules as the Scan page), with the files the plan touches. */
export function planEstimate(plan, todayIso) {
  const files = plan.changes.map((c) => c.path);
  if (plan.kind === 'runtime') return estimateRuntime({ product: plan.product, version: plan.from, latestCycle: plan.target, target: plan.target, status: plan.runtime.status, eol: plan.runtime.eol || null, files }, todayIso);
  if (plan.kind === 'package') return estimatePackage({ status: plan.pkg.status || 'behind', version: plan.pkg.version, latest: plan.pkg.target, notes: plan.pkg.notes || null, files, target: plan.pkg.target });
  return { ...estimateRuntime({ product: 'runner', version: '1', latestCycle: '1', status: 'ended', eol: null, files }, todayIso), breaking: [], links: [RUNNERS_SOURCE], reasons: ['the image name changes; the new image has newer tools preinstalled'] };
}

// Row 6056: GitHub lets an App write under .github/workflows/ only with the Workflows permission, which Fix-it does not ask
// for (a write there answers 404/403 and no pull request opens). Those edits leave the commits and go into the pull
// request as lines for the owner to change. A plan with nothing else left (a runner-image plan) is not opened at all.
export const WORKFLOW_FILE = (p) => /^\.github\/workflows\//.test(String(p || ''));
export function withoutWorkflowFiles(plan) {
  if (!plan || !Array.isArray(plan.changes)) return plan || null;
  if (!plan.changes.some((c) => WORKFLOW_FILE(c.path))) return plan;
  const changes = plan.changes.filter((c) => !WORKFLOW_FILE(c.path));
  if (!changes.length || plan.kind === 'runner') return null;
  const target = plan.target || plan.pkg?.target;
  const ownerEdits = (plan.pins || []).filter((p) => WORKFLOW_FILE(p.path)).map((p) => ({ path: p.path, line: p.line, from: p.from, to: target }));
  for (const c of plan.changes) if (WORKFLOW_FILE(c.path) && !ownerEdits.some((o) => o.path === c.path)) for (const line of c.lines || []) ownerEdits.push({ path: c.path, line, from: null, to: target });
  return { ...plan, changes, pins: (plan.pins || []).filter((p) => !WORKFLOW_FILE(p.path)), code: (plan.code || []).filter((c) => !WORKFLOW_FILE(c.path)), ownerEdits };
}

function ownerEditLines(plan) {
  const eds = plan.ownerEdits || [];
  if (!eds.length) return [];
  const out = ['', `## Before you merge: ${plural(eds.length, 'line')} in your workflow files`, 'GitHub lets an App change files under `.github/workflows/` only with the Workflows permission, which Scriptsold does not ask for. Change these on this branch yourself:'];
  for (const e of eds) out.push(`- \`${e.path}\` line ${e.line}: ${e.from ? `${e.from} to ${e.to}` : `set the version to ${e.to}`}`);
  return out;
}

export function upgradePrText(plan, { todayIso, site = 'https://scriptsold.com' } = {}) {
  const est = planEstimate(plan, todayIso);
  const out = [];
  let title;
  if (plan.kind === 'runtime') {
    const r = plan.runtime;
    const N = NAMES[plan.product];
    title = `Upgrade ${N} ${plan.from} to ${plan.target} (${r.status === 'ended' ? 'past end of life' : `end of life ${r.eol}`})`;
    out.push('## Why');
    out.push(`${N} ${plan.from} ${r.status === 'ended' ? `reached end of life${r.eol ? ` on ${r.eol}` : ''}: it gets no more security fixes.` : `reaches end of life on ${r.eol}.`} Source: ${r.source || `https://endoflife.date/${plan.product}`}`);
    out.push(`${N} ${plan.target} is the lowest release line that is still supported for at least 6 more months${r.targetEol ? ` (until ${r.targetEol})` : ''}, so this is the smallest step that fixes it.`);
    out.push('', '## What this pull request changes');
    for (const p of plan.pins) out.push(`- \`${p.path}\` line ${p.line}: ${p.from} to ${plan.target}`);
    const rw = plan.code.filter((c) => c.how === 'rewritten');
    const todo = plan.code.filter((c) => c.how === 'todo');
    if (rw.length) { out.push('', `Code that stops working on ${N} ${plan.target}, rewritten to the form that does the same:`); for (const c of rw) out.push(`- \`${c.path}\` line ${c.line}: ${c.what}`); }
    if (todo.length) { out.push('', `## Before you merge: ${plural(todo.length, 'line')} only you can change`); for (const c of todo) out.push(`- \`${c.path}\` line ${c.line}: ${c.what}. A \`TODO(scriptsold)\` comment above it says what to do.`); }
    for (const n of plan.notes) out.push(`- ${n}`);
    out.push(...ownerEditLines(plan));
    out.push('', '## Breaking changes between the two release lines');
    if (plan.breaking.length) for (const b of plan.breaking) out.push(`- ${b.what} (${N} ${b.since}${b.notes ? `: ${b.notes}` : ''})`);
    else out.push('- None on our list.');
    const notes = est.links || [];
    if (notes.length) out.push(`Release notes: ${notes.join(' ')}`);
  } else if (plan.kind === 'runner') {
    title = 'Move off retired GitHub runner images';
    out.push('## Why');
    const seen = new Set();
    for (const f of plan.found) if (!seen.has(f.from)) { seen.add(f.from); out.push(`GitHub retired the \`${f.from}\` runner image on ${f.ended}: jobs that ask for it no longer start. GitHub names \`${f.to}\` instead. Source: ${RUNNERS_SOURCE}`); }
    out.push('', '## What this pull request changes');
    for (const f of plan.found) out.push(`- \`${f.path}\` line ${f.line}: \`${f.from}\` to \`${f.to}\``);
  } else {
    const p = plan.pkg;
    title = `Upgrade ${p.name} ${p.version} to ${p.target}`;
    out.push('## Why');
    out.push(`${p.name} ${p.version} ${p.status === 'deprecated' ? 'is deprecated by its maintainer' : 'is a major version behind'}${p.why ? `: ${p.why}` : '.'}${p.url ? ` Source: ${p.url}` : ''}`);
    out.push(`${p.target} is the lowest release of its newest major line that is not deprecated and has no known vulnerability on OSV.dev (checked ${todayIso}).`);
    out.push('', '## What this pull request changes');
    for (const c of plan.changes) out.push(`- \`${c.path}\` line ${c.lines.join(', ')}: ${p.version} to ${p.target}`);
    out.push(...ownerEditLines(plan));
    out.push('', '## Breaking changes');
    out.push(p.notes ? `The package's own release notes list them, one major version at a time: ${p.notes}` : 'The package names no release notes page: read its repository before merging.');
  }
  // row 6257: which lines of this repository the published changes touch (plan.impact, set by src/api/fixit.js)
  if (plan.impact) out.push(...impactPrLines(plan.impact));
  // row 6226: the tested recipe for this upgrade, when one fits (before, after, what breaks, how to test, how long)
  out.push(...recipePrLines(plan.kind === 'runtime' ? recipesFor({ runtime: plan.product, version: plan.from, target: plan.target }) : plan.kind === 'runner' ? [] : recipesFor({ library: plan.pkg?.name, version: plan.pkg?.version, target: plan.pkg?.target })));
  out.push('', '## Upgrade estimate');
  out.push(`**${est.verdict}.** Estimated work: ${est.effort}.`);
  out.push(`- Files touched: ${est.files.length ? est.files.join(', ') : 'none'}`);
  out.push(`- Why this size: ${est.reasons.join('; ')}`);
  out.push(`- ${est.note}`);
  out.push('', '## How to test it');
  out.push('1. Let your CI run on this branch. Scriptsold reads the result: if a check fails because of this change, it tries at most 2 follow-up commits on this branch for errors it knows how to fix, then stops and writes here what still fails.');
  out.push('2. Run the project once on the new version where it is deployed, and check the lines listed above.');
  out.push('', '---');
  out.push(`Opened by Scriptsold Fix-it because Fix-it is turned on for this repository. Scriptsold never merges and never pushes to your default branch: this branch (\`${plan.branch}\`) is the only thing it wrote. Close this pull request and Scriptsold deletes the branch and does not open it again. Turn Fix-it off at ${site}/projects/ or uninstall the Scriptsold Fix-it App. Read on ${todayIso}.`);
  return { title: title.slice(0, 250), body: out.join('\n').slice(0, 60000), estimate: est, estimateLine: estimateLine(est), estimateFields: estimateFields(est) };
}

export { BREAKING };
