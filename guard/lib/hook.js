// Installs the pre-commit hook. It never overwrites a hook it did not write: such a hook is left alone and the one line
// to add by hand is printed instead.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
export const MARKER = '# dead-api-guard hook';
export const REPO_SPEC = 'github:OsakaSaul/sunset-watch';
export const DEFAULT_COMMAND = `npx --yes ${REPO_SPEC}`;
export function hookText({ strict = false, command = DEFAULT_COMMAND } = {}) {
  // Warn-only never blocks a commit, not even when npx itself cannot run (offline, say). Strict blocks on the scan's own answer.
  return `#!/bin/sh\n${MARKER} (written by "dead-api-guard init"; delete this file to remove it)\n${command} scan --staged${strict ? ' --strict' : ' || true'}\n`;
}
export function hookPath(cwd) {
  const p = execFileSync('git', ['rev-parse', '--git-path', 'hooks/pre-commit'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  return isAbsolute(p) ? p : join(cwd, p);
}
// -> { ok, path, message }
export function installHook({ cwd = process.cwd(), strict = false, command = DEFAULT_COMMAND } = {}) {
  let path;
  try {
    path = hookPath(cwd);
  } catch {
    return { ok: false, path: null, message: 'This folder is not inside a git repository, so there is nowhere to install the hook. Run "git init" first.' };
  }
  const line = `${command} scan --staged${strict ? ' --strict' : ' || true'}`;
  if (existsSync(path)) {
    const current = readFileSync(path, 'utf8');
    if (!current.includes(MARKER)) {
      return { ok: false, path, message: `A pre-commit hook already exists at ${path} and was not written by dead-api-guard, so it was left alone. Add this line to it:\n  ${line}` };
    }
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, hookText({ strict, command }));
  try { chmodSync(path, 0o755); } catch { /* not needed on Windows */ }
  return { ok: true, path, message: `Installed ${strict ? 'a blocking (--strict)' : 'a warn-only'} pre-commit hook at ${path}. It scans the staged files on each commit.` };
}
