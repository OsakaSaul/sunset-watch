// Fix-it pull requests, the plan (cc_tasks row 5965, plan Phase 4A). Pure: no network, no storage.
// DORMANT: nothing here runs unless the Worker var FIXIT_ENABLED is "1" AND the repository's owner pressed "Enable Fix-it"
// on scriptsold.com/projects AND installed the separate Scriptsold Fix-it App on that repository (src/api/fixit.js).
//
// Hard rule: Scriptsold never changes code silently. Every change is a pull request that the owner reads and merges.
// The plan changes only the files where the rewrite engine (src/lib/fixit-engine/resurrect.js, the same engine as the
// Scriptsold command) replaced a call to ONE dead API, and in those files only the matched call blocks plus the helper the
// new call needs. A file where any call to that API could not be rewritten in full is left out, and when no file can be
// rewritten there is no plan at all (the check run on the commit still lists the finding).
import { resurrect, statusLabel } from './fixit-engine/resurrect.js';
import { estimateApi, estimateLine, sitesOf } from '../../public/scan/estimate.js';
import { EFFORT } from '../generated/effort.js';

export const BRANCH_PREFIX = 'scriptsold/fix-';
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 100 * 1024;
const SITE = 'https://scriptsold.com';
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,60}$/;

export const branchFor = (apiId) => `${BRANCH_PREFIX}${String(apiId).toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;

/** The registry with one API left in it, so the engine touches no call to any other API. */
function onlyApi(registry, apiId) {
  return { ...registry, apis: (registry.apis || []).filter((a) => a.id === apiId) };
}

/**
 * files: [{ path, text }] (the repository's code files that the check found the API in)
 * -> null, or { apiId, apiName, branch, changes: [{ path, before, after, lines }], result } where result merges what
 * the engine said about each changed file.
 */
export function planFix(files, apiId, { registry, catalog = { endpoints: [] } }) {
  if (!ID_RE.test(String(apiId || ''))) return null;
  const reg = onlyApi(registry, apiId);
  const api = reg.apis[0];
  if (!api) return null;
  const changes = [];
  const merged = { matches: [], changes: [], unfilled: [], notes: [], snippets: [] };
  for (const f of (files || []).slice(0, MAX_FILES)) {
    if (!f || typeof f.text !== 'string' || !f.text || f.text.length > MAX_FILE_BYTES) continue;
    let r;
    try { r = resurrect(f.text, { registry: reg, catalog, redact: false }); } catch { continue; }
    if (!r.matches.length) continue;
    // Every call to the API in this file must be rewritten in full; otherwise the file is left alone.
    if (r.matches.some((m) => !m.replaced) || r.unmapped.length) continue;
    const after = r.code.endsWith('\n') || !f.text.endsWith('\n') ? r.code : `${r.code}\n`;
    if (after === f.text) continue;
    changes.push({ path: f.path, before: f.text, after, lines: r.matches.map((m) => m.line), language: r.language });
    merged.matches.push(...r.matches.map((m) => ({ ...m, path: f.path })));
    for (const k of ['changes', 'notes']) for (const x of r[k]) if (!merged[k].includes(x)) merged[k].push(x);
    for (const u of r.unfilled) if (!merged.unfilled.some((x) => x.field === u.field)) merged.unfilled.push(u);
    for (const s of r.snippets) if (!merged.snippets.some((x) => x.endpoint === s.endpoint)) merged.snippets.push(s);
  }
  if (!changes.length) return null;
  return { apiId: api.id, apiName: api.name, api, branch: branchFor(api.id), changes, result: merged };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The pull request title and body (GitHub markdown) for a plan. todayIso: YYYY-MM-DD. */
export function prText(plan, { todayIso, replacements = { apis: EFFORT } } = {}) {
  const { api, result } = plan;
  const label = statusLabel(api);
  const title = `Replace ${api.name} (${label}) with a working call`;
  const sites = sitesOf(result.matches.map((m) => ({ path: m.path, line: m.line })));
  const est = estimateApi({ status: api.status, date: api.date || null, sites, options: replacements?.apis?.[api.id] || [], dropIn: true }, todayIso);
  const todo = result.notes.filter((n) => /TODO placeholder/.test(n));
  const otherNotes = result.notes.filter((n) => !/TODO placeholder/.test(n));
  const target = result.snippets[0]?.target || null;
  const out = [];
  out.push(`## What died, and when`);
  out.push(`${api.name} ${label}. ${api.summary || ''}`.trim());
  out.push(`Vendor notice: ${api.source?.url || 'not on record'}${api.source?.read_on ? ` (read ${api.source.read_on})` : ''}`);
  out.push('', `## What this pull request changes`);
  out.push(`${plural(result.matches.length, 'call')} to ${api.name} in ${plural(plan.changes.length, 'file')} ${result.matches.length === 1 ? 'is' : 'are'} replaced${target ? ` with a call to FoxAPIs ${target}` : ''}. Nothing else in your code is touched.`);
  for (const c of plan.changes) out.push(`- \`${c.path}\`: the call at line ${c.lines.join(', ')} is replaced; a helper function that makes the new call and returns the old answer's shape is added near the top of the file.`);
  if (result.changes.length) {
    out.push('', 'Parameters:');
    for (const x of result.changes) out.push(`- ${x}`);
  }
  if (todo.length) {
    out.push('', `## Before you merge: ${plural(todo.length, 'value')} only you can fill`);
    for (const x of todo) out.push(`- ${x}`);
    out.push('Search the changed files for `TODO` to find each place.');
  }
  out.push('', `## Fields the replacement cannot fill`);
  if (result.unfilled.length) {
    out.push(`${plural(result.unfilled.length, 'field')} the old answer had will come back empty (None or null). If your code reads one of these, it needs a change:`);
    for (const u of result.unfilled.slice(0, 40)) out.push(`- \`${u.field}\`: ${u.reason || 'no equivalent'}`);
    if (result.unfilled.length > 40) out.push(`- and ${result.unfilled.length - 40} more`);
  } else out.push('None: every field the old answer had comes back.');
  if (otherNotes.length) {
    out.push('', 'Notes:');
    for (const x of otherNotes) out.push(`- ${x}`);
  }
  out.push('', `## How to test it`);
  out.push('1. Get a FoxAPIs key (a free one: https://foxapis.com/trial) and set it as `FOXAPIS_KEY` where this code runs, including CI.');
  if (todo.length) out.push('2. Fill the TODO value(s) listed above.');
  out.push(`${todo.length ? 3 : 2}. Run your tests, then call the changed code once with a real input and compare the answer with what your code expects.`);
  out.push(`${todo.length ? 4 : 3}. Check every place that reads a field from the list above.`);
  if (result.snippets[0]?.curl) out.push('', 'The same call by hand:', '```sh', result.snippets[0].curl.trim(), '```');
  out.push('', `## Effort estimate`);
  out.push(estimateLine(est));
  out.push('', '---');
  out.push(`Opened by Scriptsold Fix-it because Fix-it is turned on for this repository. Scriptsold never merges and never pushes to your default branch: this branch (\`${plan.branch}\`) is the only thing it wrote. Close this pull request and Scriptsold deletes the branch and does not open it again. Turn Fix-it off at ${SITE}/projects/ or uninstall the Scriptsold Fix-it App. Read on ${todayIso}.`);
  return { title: title.slice(0, 250), body: out.join('\n').slice(0, 60000), estimate: est };
}

/** A unified diff of one change (line LCS, 3 lines of context), for the dry run and the report. GitHub shows its own. */
export function simpleDiff(path, before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return `--- a/${path}\n+++ b/${path}\n(too large to show here)`;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push([' ', a[i], i, j]); i += 1; j += 1; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push(['+', b[j], i, j]); j += 1; }
    else { ops.push(['-', a[i], i, j]); i += 1; }
  }
  const out = [`--- a/${path}`, `+++ b/${path}`];
  const changed = ops.map((o, k) => (o[0] !== ' ' ? k : -1)).filter((k) => k >= 0);
  let k = 0;
  while (k < changed.length) {
    let start = Math.max(0, changed[k] - 3);
    let end = changed[k];
    while (k + 1 < changed.length && changed[k + 1] - end <= 7) { k += 1; end = changed[k]; }
    end = Math.min(ops.length - 1, end + 3);
    const h = ops.slice(start, end + 1);
    const aLen = h.filter((o) => o[0] !== '+').length;
    const bLen = h.filter((o) => o[0] !== '-').length;
    out.push(`@@ -${h[0][2] + 1},${aLen} +${h[0][3] + 1},${bLen} @@`);
    for (const o of h) out.push(`${o[0]}${o[1]}`);
    k += 1;
  }
  return out.join('\n');
}
