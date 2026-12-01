// Assembles the dead-api-guard package from the repository and packs it:  node scripts/pack-guard.mjs
// The package has the same folder layout as the repository, so the guard's relative imports work in both. The registry
// in the package is a copy made here, in dist/ (ignored by git); it is never a second maintained file.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const manifest = () => JSON.parse(readFileSync(join(root, 'guard', 'package.json'), 'utf8'));
// Copies what the manifest's "files" lists into `target` and returns the list of files copied.
export function assemble(target) {
  const m = manifest();
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const copied = [];
  for (const entry of m.files) {
    const from = entry === 'README.md' ? join(root, 'guard', 'README.md') : join(root, entry);
    const to = join(target, entry);
    if (!existsSync(from)) throw new Error(`the package lists ${entry}, which does not exist`);
    mkdirSync(dirname(to), { recursive: true });
    if (entry === 'guard') cpSync(from, to, { recursive: true, filter: (p) => !/README\.md$/.test(p) });
    else copyFileSync(from, to);
    copied.push(entry);
  }
  copyFileSync(join(root, 'guard', 'package.json'), join(target, 'package.json'));
  return copied;
}
export function pack(outDir = join(root, 'dist')) {
  const target = join(outDir, 'dead-api-guard');
  if (basename(resolve(target)) !== 'dead-api-guard') throw new Error('refusing to clear a folder that is not named dead-api-guard');
  assemble(target);
  const out = execSync('npm pack --silent', { cwd: target, encoding: 'utf8' }).trim().split(/\r?\n/).pop();
  const tgz = join(outDir, out);
  rmSync(tgz, { force: true });
  copyFileSync(join(target, out), tgz);
  rmSync(join(target, out), { force: true });
  return { target, tarball: tgz };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = pack();
  console.log(`packed ${r.tarball}`);
}
