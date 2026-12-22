// Finding calls to dead or deprecated APIs in the text of one file, and printing what was found. No file, git or network
// access here (and no Node-only import), so it runs in the hook and in the Worker.
// Row 6228: the Scan page's detector (public/engine/detect.js plus AI model ids): the copy kept unchanged from
// scriptsold/src/detect.js cannot find a retired model, so server scans, the badge and the hook missed every one.
import { detect, modelRegistry, PLAIN_CONFIG_FILE } from '../../public/scan/engine/detect.js';
import { matchPackages, parsePackageJson, parseRequirements } from '../../public/lib/deps.js';
import { describe } from './core.js';
import { noticeLine, replacementLines } from './format.js';
export const IGNORE_MARK = 'dead-api-guard-ignore';
export const MAX_FILE_BYTES = 1024 * 1024;
const SKIP_PATH = /(^|\/)(node_modules|dist|build|vendor|\.git|\.wrangler)\/|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|composer\.lock|Cargo\.lock)$|\.min\.(js|css)$|\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|eot|mp4|mov|wasm|map)$/i;
// The registry and what is built from it name every dead service on purpose.
const SKIP_DATA = /(^|\/)(data\/registry\.json|data\/foxapis-links\.json|public\/registry\.json|src\/generated\/registry\.js|dead-api-guard\/)/;
// .deadapiguardignore: one path pattern per line, like .gitignore (a line that starts with # is a comment). A pattern
// matches the path itself and everything under it. A trailing / names a folder, * matches within one folder name, **
// matches across folders, and a pattern with no / matches at any depth. Fixtures and documentation that name dead APIs
// on purpose belong here.
export const IGNORE_FILE = '.deadapiguardignore';
export function makeIgnore(text = '') {
  const rules = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((pat) => {
    const anywhere = !pat.replace(/\/$/, '').replace(/^\//, '').includes('/') && !pat.startsWith('/');
    const body = pat.replace(/^\//, '').replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
    return new RegExp(`^${anywhere ? '(?:.*/)?' : ''}${body}(?:/.*)?$`);
  });
  return (path) => rules.some((r) => r.test(String(path).replace(/\\/g, '/')));
}
export const shouldSkip = (path) => SKIP_PATH.test(path) || SKIP_DATA.test(path);
const isBinary = (text) => text.slice(0, 8000).includes('\u0000');
const baseName = (p) => p.split('/').pop().toLowerCase();
function lineOf(lines, needle) {
  const i = lines.findIndex((l) => l.includes(needle));
  return i < 0 ? 1 : i + 1;
}
// -> [{ file, line, id, name, status, ... fix lines }]
// ---- a cheap literal check before the real scan ----
// Almost no file mentions a dead service. This builds one case-insensitive pattern of every literal a match must contain
// (hosts, aliases, package names, ids, and the words of SDK patterns) so the line-by-line scan only runs on files that
// contain one. If an SDK pattern has no literal of 4 or more characters, the check is off for the whole registry.
const COMMON = new Set(['from', 'import', 'require', 'include', 'using', 'package', 'const', 'module', 'load', 'with', 'class', 'public']);
const prefilters = new WeakMap();
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function prefilterFor(data) {
  if (prefilters.has(data)) return prefilters.get(data);
  const tokens = new Set();
  let complete = true;
  for (const e of data.registry.apis) {
    tokens.add(e.id);
    for (const h of e.hosts || []) tokens.add(h);
    for (const al of e.aliases || []) tokens.add(al);
    for (const t of e.tokens || []) tokens.add(t);   // row 6228: AI model ids
    for (const list of Object.values(e.packages || {})) for (const p of list) tokens.add(p);
    for (const p of e.sdk || []) {
      // A pattern with no alternatives (no "|") matches only text that contains every one of its literal words, so one
      // word is enough to look for: the longest one that is not a word every program has (from, import, ...). A pattern
      // with alternatives needs all its words, since any one of them may be the part that matches.
      const words = String(p).replace(/\\[a-zA-Z.]/g, ' ').match(/[A-Za-z0-9_]{4,}/g);
      if (!words) { complete = false; continue; }
      if (String(p).includes('|')) { for (const w of words) tokens.add(w); continue; }
      const useful = words.filter((w) => !COMMON.has(w.toLowerCase())).sort((x, y) => y.length - x.length);
      tokens.add(useful.length ? useful[0] : words.sort((x, y) => y.length - x.length)[0]);
    }
  }
  const list = [...tokens].filter((t) => t && t.length >= 3).sort((x, y) => y.length - x.length);
  const re = complete && list.length ? new RegExp(list.map(esc).join('|'), 'i') : null;
  const fn = re ? (text) => re.test(text) : () => true;
  prefilters.set(data, fn);
  return fn;
}
export function scanText(file, text, data, today, { prefilter = true } = {}) {
  if (shouldSkip(file) || isBinary(text) || text.length > MAX_FILE_BYTES) return [];
  if (prefilter && !prefilterFor(data)(text)) return [];
  const lines = text.split(/\r?\n/);
  const hits = []; // { line (1-based), id, reason, endpointId }
  const name = baseName(file);
  if (name === 'package.json') {
    for (const m of matchPackages('package.json', parsePackageJson(text), data.view.apis)) for (const r of m.reasons) hits.push({ line: lineOf(lines, `"${/"([^"]+)"/.exec(r)[1]}"`), id: m.id, reason: r });
    // Row 6228: model ids in package.json settings (a Raycast or VS Code extension's model list), like any JSON file.
    for (const h of detect(text, modelRegistry(data.view))) hits.push({ line: Number(h.line) + 1, id: h.apiId, reason: (h.evidence || [h.kind]).join(', ') });
  } else if (/^requirements.*\.(txt|in)$/.test(name)) {
    for (const m of matchPackages('requirements.txt', parseRequirements(text), data.view.apis)) for (const r of m.reasons) hits.push({ line: Number(/line (\d+)/.exec(r)[1]), id: m.id, reason: r });
  } else {
    for (const h of detect(text, data.view, { plain: PLAIN_CONFIG_FILE.test(file) })) hits.push({ line: Number(h.line) + 1, id: h.apiId, reason: (h.evidence || [h.kind]).join(', '), endpointId: h.endpointId, call: h.urlText });
    lines.forEach((l, i) => {
      const lc = l.toLowerCase();
      for (const e of data.registry.apis) for (const a of e.aliases || []) if (lc.includes(a.toLowerCase())) hits.push({ line: i + 1, id: e.id, reason: `text "${a}"` });
    });
  }
  const seen = new Set();
  const out = [];
  for (const h of hits) {
    const key = `${h.line}:${h.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if ((lines[h.line - 1] || '').includes(IGNORE_MARK)) continue;
    const entry = data.registry.apis.find((a) => a.id === h.id);
    const m = describe(entry, data, [h.reason], today, h.endpointId);
    out.push({ file, line: h.line, id: m.id, name: m.name, status: m.status, shutdown_date: m.shutdown_date, date_passed: m.date_passed, call: h.call || null, reason: h.reason, notice: noticeLine(m), message: m.message, fix: replacementLines(m) });
  }
  return out.sort((a, b) => a.line - b.line);
}
export function report({ findings, scanned }, { strict = false } = {}) {
  if (!findings.length) return `dead-api-guard: no calls to dead or deprecated APIs in ${scanned} file${scanned === 1 ? '' : 's'}.`;
  const out = [`dead-api-guard: ${findings.length} call${findings.length === 1 ? '' : 's'} to dead or deprecated APIs in ${new Set(findings.map((f) => f.file)).size} file${new Set(findings.map((f) => f.file)).size === 1 ? '' : 's'}`, ''];
  for (const f of findings) {
    out.push(`${f.file}:${f.line}  ${f.name}: ${f.status.toUpperCase()}${f.shutdown_date ? ` (${f.status === 'dead' ? 'ended' : f.date_passed ? 'was due' : 'ends'} ${f.shutdown_date})` : ' (moved, no end date)'}`);
    out.push(`    matched on: ${f.reason}`);
    out.push(`    ${f.notice}`);
    out.push('    fix:');
    for (const l of f.fix) out.push(`      ${l}`);
    out.push('');
  }
  out.push(strict ? 'Commit blocked (--strict). Fix the calls above, or add "dead-api-guard-ignore" to a line you have checked.' : 'Warning only; the commit goes ahead. Use --strict to block commits that contain these calls, or add "dead-api-guard-ignore" to a line you have checked.');
  return out.join('\n');
}
