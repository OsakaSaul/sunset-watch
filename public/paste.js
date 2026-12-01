// The search-or-paste field. This file is the only script that reads it, and nothing here sends anything anywhere.
// A short plain word is a search: the page gets that word back to filter the table. Anything else (several lines, an
// address, code characters) is pasted code: the page gets only the matches, never the text.
import { detect } from './engine/detect.js';
import { matchPackages, parsePackageJson, parseRequirements, sniff } from './lib/deps.js';
export const FIELD_ID = 'q';
// -> { kind, matches: [{ id, name, reasons: [text] }] }
const INSTALL = /^\s*(pip3?\s+install|(?:npm|pnpm)\s+(?:i|install|add)|yarn\s+add)\s+(.+)$/i;
export function analyse(text, registry) {
  // one install command: the package names after it (flags and versions dropped)
  const inst = INSTALL.exec(text.trim());
  if (inst && !text.trim().includes('\n')) {
    const names = inst[2].split(/\s+/).filter((x) => x && !x.startsWith('-'));
    if (/^pip/i.test(inst[1])) return { kind: 'requirements.txt', matches: matchPackages('requirements.txt', parseRequirements(names.join('\n')), registry.apis).map((m) => ({ ...m, reasons: m.reasons.map((r) => r.replace(/ on line \d+$/, ' in the install command')) })) };
    return { kind: 'package.json', matches: matchPackages('package.json', parsePackageJson(JSON.stringify({ dependencies: Object.fromEntries(names.map((n) => [n.replace(/(.)@[^@/]*$/, '$1'), '*'])) })), registry.apis).map((m) => ({ ...m, reasons: m.reasons.map((r) => r.replace(/ in dependencies$/, ' in the install command')) })) };
  }
  const kind = sniff(text);
  if (kind === 'package.json') return { kind, matches: matchPackages(kind, parsePackageJson(text), registry.apis) };
  if (kind === 'requirements.txt') return { kind, matches: matchPackages(kind, parseRequirements(text), registry.apis) };
  const byId = new Map();
  for (const hit of detect(text, registry)) {
    const api = registry.apis.find((a) => a.id === hit.apiId);
    if (!api) continue;
    const entry = byId.get(hit.apiId) || { id: api.id, name: api.name, reasons: [] };
    const where = hit.line !== undefined && hit.line !== null ? `line ${Number(hit.line) + 1}` : 'in your code';
    entry.reasons.push(`${where}: ${(hit.evidence || [hit.kind]).join(', ')}`);
    byId.set(api.id, entry);
  }
  return { kind, matches: [...byId.values()] };
}
const looksLikeCode = (t) => t.includes('\n') || t.length > 60 || /[:/(){};=<>"'[\]`]/.test(t);
// -> 'empty' | 'search' | 'code'
export function fieldMode(doc) {
  const t = doc.getElementById(FIELD_ID).value.trim();
  if (!t) return 'empty';
  return looksLikeCode(t) ? 'code' : 'search';
}
// The search word, lower case, only when the field holds a search.
export function searchTerm(doc) {
  return fieldMode(doc) === 'search' ? doc.getElementById(FIELD_ID).value.trim().toLowerCase() : '';
}
// The matches in pasted code (or in a search word that is a package name or an install command).
export function analyseField(doc, registry) {
  return analyse(doc.getElementById(FIELD_ID).value, registry);
}
// Everything else the page does with the field also happens here, so no other script holds the element.
export function onFieldInput(doc, fn) { doc.getElementById(FIELD_ID).addEventListener('input', fn); }
// It grows to show pasted code (up to 8 lines) and switches to the mono face for code.
export function fitField(doc, mode) {
  const f = doc.getElementById(FIELD_ID);
  f.setAttribute('rows', String(Math.min(8, Math.max(1, f.value.split('\n').length))));
  f.classList[mode === 'code' ? 'add' : 'remove']('code');
}
export function clearField(doc) { const f = doc.getElementById(FIELD_ID); f.value = ''; f.focus(); }
