// Row 5971: copies the detection engine, the rewrite engine and the data files into the scriptsold-vscode repository
// (engine/, same relative paths as here, so the imports are unchanged). The extension never fetches the engine.
//   node scripts/export-vscode.mjs <folder of the scriptsold-vscode checkout>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = process.argv[2];
if (!dest) { console.error('usage: node scripts/export-vscode.mjs <scriptsold-vscode folder>'); process.exit(2); }
const copy = (from) => { const to = join(dest, 'engine', from); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(root, from), to); };
for (const f of [
  'cli/core.js', 'public/scan/manifests.js', 'public/scan/score.js',
  'public/scan/engine/detect.js', 'public/scan/engine/emit.js', 'public/scan/engine/registry.js', 'public/scan/engine/util.js',
  'src/lib/fixit-engine/resurrect.js', 'src/lib/fixit-engine/blocks.js', 'src/lib/fixit-engine/fieldtable.js', 'src/lib/fixit-engine/redact.js',
  // Row 6033: vendor-successor rules, the shared whole-file rewrite and its diff.
  'src/lib/fixit-engine/successors.js', 'src/lib/fixit-engine/successor-rules.js', 'src/lib/fixit-engine/preview.js', 'src/lib/fixit-engine/diff.js',
]) copy(f);
// Data, minified: the watch list (what is dead or dying), the rewrite mappings and the replacement options.
const min = (from, to) => { const p = join(dest, 'engine', 'data', to); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, `${JSON.stringify(JSON.parse(readFileSync(join(root, from), 'utf8')))}\n`); };
min('public/registry.json', 'registry.json');
min('public/scan/engine/resurrect-registry.json', 'resurrect-registry.json');
min('public/scan/replacements.json', 'replacements.json');
console.log(`engine written to ${join(dest, 'engine')}`);
