// Row 6226 part 2: which tested fix recipe fits a finding, and what the packs and Fix-it say about it.
// The recipes and their recorded results come from src/generated/fix-recipes.js (written by scripts/recipe-proof.mjs).
// "Worked on N of M projects" is read from those records only; a recipe with no record shows no such line.
import { RECIPES, RECIPE_RESULTS } from '../generated/fix-recipes.js';

export { RECIPES, RECIPE_RESULTS };
export const RECIPES_PAGE = 'https://scriptsold.com/exit-plan#recipes';

const NAME = { jquery: 'jquery', 'jquery ui': 'jquery-ui', 'jquery-ui': 'jquery-ui', 'moment.js': 'moment', moment: 'moment', lodash: 'lodash', bootstrap: 'bootstrap', react: 'react', vue: 'vue', php: 'php', 'font awesome': 'font-awesome', 'font-awesome': 'font-awesome', nodejs: 'nodejs', 'node.js': 'nodejs', node: 'nodejs', python: 'python' };
const norm = (s) => NAME[String(s || '').trim().toLowerCase()] || String(s || '').trim().toLowerCase();
const parts = (v) => String(v || '').replace(/^[^\d]*/, '').split(/[.\-+]/).map((x) => Number.parseInt(x, 10)).filter((x) => Number.isFinite(x));
/** -1, 0 or 1: numeric version order, missing parts read as 0. */
export function cmpVersion(a, b) {
  const x = parts(a); const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
// A recipe's "below" is the release where the break happens: it fits an upgrade from below it, to it or later (when the
// target is known: a Fix-it pull request for Python 3.8 to 3.11 does not quote the 3.12 distutils recipe).
const inRange = (ap, version, target) => {
  if (!version) return false;
  if (target && ap.below && cmpVersion(target, ap.below) < 0) return false;
  if (ap.below && cmpVersion(version, ap.below) >= 0) return false;
  if (ap.from && String(parts(version)[0]) !== String(ap.from)) return false;
  return true;
};
const reOf = (x) => (x && typeof x === 'object' && x.re ? new RegExp(x.re) : x instanceof RegExp ? x : null);

/** The recipes that fit one finding. f: { library, version, target? } | { runtime, version, target? } | { tool, evidence } | { api } (a registry or retirement id). */
export function recipesFor(f = {}) {
  const out = [];
  for (const r of RECIPES) {
    const ap = r.applies || {};
    if (f.library && ap.library && norm(f.library) === ap.library && inRange(ap, f.version, f.target)) out.push(r);
    else if (f.runtime && ap.runtime && norm(f.runtime) === ap.runtime && !ap.package && inRange(ap, f.version, f.target)) out.push(r);
    else if (f.tool && ap.tool && f.tool === ap.tool && (!ap.evidence || reOf(ap.evidence).test(String(f.evidence || '')))) out.push(r);
    else if (f.api && (reOf(ap.retirement)?.test(f.api) || reOf(ap.registry)?.test(f.api) || ap.api === f.api)) out.push(r);
  }
  return out;
}
export const recipeFor = (f) => recipesFor(f)[0] || null;

/** "Worked on 1 of 1 test projects (checked 2026-12-22)", or '' when there is no record. */
export function provenLine(id) {
  const x = RECIPE_RESULTS.recipes?.[id];
  if (!x || !x.tried) return '';
  const day = String(RECIPE_RESULTS.checked_at || '').slice(0, 10);
  return `Worked on ${x.passed} of ${x.tried} test ${x.tried === 1 ? 'project' : 'projects'}${x.standin ? ' (against a local stand-in in the provider\'s documented format)' : ''}${day ? `, checked ${day}` : ''}.`;
}

/** Developer steps from a recipe, for a pack's critical item. */
export function recipeSteps(r) {
  const proven = provenLine(r.id);
  return [
    `Before: ${r.before}`,
    `After: ${r.after}`,
    `What breaks: ${r.breaks.join('; ')}.`,
    `How to test: ${r.how_to_test}`,
    `How long: ${r.time}`,
    ...(proven ? [`Recipe "${r.title}": ${proven} The test projects and their results: ${RECIPES_PAGE}`] : []),
  ];
}

/** Markdown lines for a Fix-it pull request. */
export function recipePrLines(list) {
  if (!list.length) return [];
  const out = ['', '## Tested recipe'];
  for (const r of list) {
    out.push(`**${r.title}**`);
    out.push(`- Before: \`${r.before.replace(/`/g, "'")}\``);
    out.push(`- After: \`${r.after.replace(/`/g, "'")}\``);
    out.push(`- What breaks: ${r.breaks.join('; ')}.`);
    out.push(`- How to test: ${r.how_to_test}`);
    out.push(`- How long: ${r.time}`);
    const p = provenLine(r.id);
    if (p) out.push(`- ${p} ${RECIPES_PAGE}`);
    if (r.links?.length) out.push(`- Maintainer notes: ${r.links.join(' ')}`);
  }
  return out;
}
