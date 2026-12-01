// The pre-commit scan. It reads the STAGED content of each staged file (what would be committed), not the working tree,
// and reports calls to dead or deprecated APIs with the file, the line and the fix. Nothing is sent anywhere.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { loadData } from './lookup.js';
import { IGNORE_FILE, makeIgnore, MAX_FILE_BYTES, scanText, shouldSkip } from './scan-core.js';
export * from './scan-core.js';
const git = (args, cwd, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
// The staged content of every added, copied, modified or renamed file.
export function scanStaged({ cwd = process.cwd(), data = loadData(), today } = {}) {
  // The ignore file as staged, or as it is on disk when it is not staged.
  let ignoreText = '';
  try { ignoreText = git(['show', `:${IGNORE_FILE}`], cwd); } catch { try { ignoreText = readFileSync(`${cwd}/${IGNORE_FILE}`, 'utf8'); } catch { /* none */ } }
  const ignored = makeIgnore(ignoreText);
  const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd).split('\u0000').filter(Boolean);
  const findings = [];
  let scanned = 0;
  for (const file of names) {
    if (shouldSkip(file) || ignored(file)) continue;
    let text;
    try { text = git(['show', `:${file}`], cwd); } catch { continue; }
    scanned += 1;
    findings.push(...scanText(file, text, data, today));
  }
  return { findings, scanned, staged: names.length };
}
export function scanFiles(paths, { data = loadData(), today, cwd = process.cwd() } = {}) {
  let ignoreText = '';
  try { ignoreText = readFileSync(`${cwd}/${IGNORE_FILE}`, 'utf8'); } catch { /* none */ }
  const ignored = makeIgnore(ignoreText);
  const findings = [];
  let scanned = 0;
  for (const file of paths) {
    const norm = file.replace(/\\/g, '/');
    try {
      if (statSync(file).size > MAX_FILE_BYTES || shouldSkip(norm) || ignored(norm)) continue;
      scanned += 1;
      findings.push(...scanText(norm, readFileSync(file, 'utf8'), data, today));
    } catch { /* unreadable: skipped */ }
  }
  return { findings, scanned, staged: paths.length };
}
