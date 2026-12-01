// The pre-commit scan. It reads the STAGED content of each staged file (what would be committed), not the working tree,
// and reports calls to dead or deprecated APIs with the file, the line and the fix. Nothing is sent anywhere.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { detect } from '../../public/engine/detect.js';
import { matchPackages, parsePackageJson, parseRequirements } from '../../public/lib/deps.js';
import { describe, loadData } from './lookup.js';
import { noticeLine, replacementLines } from './format.js';
export const IGNORE_MARK = 'dead-api-guard-ignore';
export const MAX_FILE_BYTES = 1024 * 1024;
const SKIP_PATH = /(^|\/)(node_modules|dist|build|vendor|\.git|\.wrangler)\/|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|composer\.lock|Cargo\.lock)$|\.min\.(js|css)$|\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|eot|mp4|mov|wasm|map)$/i;
// The registry and what is built from it name every dead service on purpose.
const SKIP_DATA = /(^|\/)(data\/registry\.json|data\/foxapis-links\.json|public\/registry\.json|src\/generated\/registry\.js|dead-api-guard\/)/;
export const shouldSkip = (path) => SKIP_PATH.test(path) || SKIP_DATA.test(path);
const isBinary = (text) => text.slice(0, 8000).includes('\u0000');
const baseName = (p) => p.split('/').pop().toLowerCase();
function lineOf(lines, needle) {
  const i = lines.findIndex((l) => l.includes(needle));
  return i < 0 ? 1 : i + 1;
}
// -> [{ file, line, id, name, status, ... fix lines }]
export function scanText(file, text, data = loadData(), today) {
  if (shouldSkip(file) || isBinary(text) || text.length > MAX_FILE_BYTES) return [];
  const lines = text.split(/\r?\n/);
  const hits = []; // { line (1-based), id, reason, endpointId }
  const name = baseName(file);
  if (name === 'package.json') {
    for (const m of matchPackages('package.json', parsePackageJson(text), data.view.apis)) for (const r of m.reasons) hits.push({ line: lineOf(lines, `"${/"([^"]+)"/.exec(r)[1]}"`), id: m.id, reason: r });
  } else if (/^requirements.*\.(txt|in)$/.test(name)) {
    for (const m of matchPackages('requirements.txt', parseRequirements(text), data.view.apis)) for (const r of m.reasons) hits.push({ line: Number(/line (\d+)/.exec(r)[1]), id: m.id, reason: r });
  } else {
    for (const h of detect(text, data.view)) hits.push({ line: Number(h.line) + 1, id: h.apiId, reason: (h.evidence || [h.kind]).join(', '), endpointId: h.endpointId, call: h.urlText });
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
const git = (args, cwd, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
// The staged content of every added, copied, modified or renamed file.
export function scanStaged({ cwd = process.cwd(), data = loadData(), today } = {}) {
  const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd).split('\u0000').filter(Boolean);
  const findings = [];
  let scanned = 0;
  for (const file of names) {
    if (shouldSkip(file)) continue;
    let text;
    try { text = git(['show', `:${file}`], cwd); } catch { continue; }
    scanned += 1;
    findings.push(...scanText(file, text, data, today));
  }
  return { findings, scanned, staged: names.length };
}
export function scanFiles(paths, { data = loadData(), today } = {}) {
  const findings = [];
  let scanned = 0;
  for (const file of paths) {
    const norm = file.replace(/\\/g, '/');
    try {
      if (statSync(file).size > MAX_FILE_BYTES || shouldSkip(norm)) continue;
      scanned += 1;
      findings.push(...scanText(norm, readFileSync(file, 'utf8'), data, today));
    } catch { /* unreadable: skipped */ }
  }
  return { findings, scanned, staged: paths.length };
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
