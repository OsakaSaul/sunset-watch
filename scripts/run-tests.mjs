// npm test: builds the generated files, then runs node --test, under Node 22 or later.
// The tests use node:sqlite for a local D1 stand-in, which Node 20 does not have. If the Node on PATH is older,
// this re-runs itself with the Node 22 install (SUNSET_NODE22, or C:\Users\ritekit\nodejs22\node.exe).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const major = Number(process.versions.node.split('.')[0]);
let node = process.execPath;
if (major < 22) {
  const alt = process.env.SUNSET_NODE22 || 'C:\\Users\\ritekit\\nodejs22\\node.exe';
  if (!existsSync(alt)) {
    console.error(`Node ${process.version} has no node:sqlite and no Node 22 was found at ${alt}. Install Node 22 or set SUNSET_NODE22.`);
    process.exit(2);
  }
  console.log(`Node ${process.version} has no node:sqlite; using ${alt}`);
  node = alt;
}
const run = (args) => spawnSync(node, args, { cwd: root, stdio: 'inherit' });
if (existsSync(join(root, 'scripts', 'build-site.mjs'))) {
  const b = run(['scripts/build-site.mjs']);
  if (b.status !== 0) process.exit(b.status || 1);
}
const t = run(['--test', ...process.argv.slice(2)]);
process.exit(t.status === null ? 1 : t.status);
