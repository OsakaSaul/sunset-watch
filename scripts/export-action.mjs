// Row 5906: writes the scriptsold-action repository (the GitHub Action and the scriptsold CLI) from this repo.
//   node scripts/export-action.mjs <folder of the scriptsold-action checkout>
// Copies the CLI, the two Scan engine files it uses (same relative paths), a registry snapshot, and the Action's own
// files. The Kiroween-frozen scriptsold repository is not involved.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = process.argv[2];
if (!dest) { console.error('usage: node scripts/export-action.mjs <scriptsold-action folder>'); process.exit(2); }
const copy = (from, to = from) => { mkdirSync(dirname(join(dest, to)), { recursive: true }); copyFileSync(join(root, from), join(dest, to)); };
for (const f of ['cli/core.js', 'cli/scriptsold.js', 'cli/remote.js', 'cli/archive.js', 'cli/bin.js', 'cli/comment.mjs', 'public/scan/engine/detect.js', 'public/scan/manifests.js', 'public/scan/score.js', 'public/scan/repo.js', 'public/scan/forecast.js', 'public/scan/forecast-weights.js', 'public/scan/forecast-run.js', 'public/scan/product-names.js']) copy(f);   // row 6067: forecast   // row 6032: remote.js + repo.js (scan by address); row 6046: archive.js (tar and zip)
// Row 6033: scan --fix (a rewrite preview) runs the rewrite engine, so the engine and its rules ship with the CLI too.
for (const f of [
  'public/scan/engine/emit.js', 'public/scan/engine/registry.js', 'public/scan/engine/util.js',
  'src/lib/fixit-engine/resurrect.js', 'src/lib/fixit-engine/blocks.js', 'src/lib/fixit-engine/fieldtable.js', 'src/lib/fixit-engine/redact.js',
  'src/lib/fixit-engine/successors.js', 'src/lib/fixit-engine/successor-rules.js', 'src/lib/fixit-engine/preview.js', 'src/lib/fixit-engine/diff.js',
  'src/lib/fixit-upgrade.js', 'src/lib/fix-recipes.js', 'src/generated/fix-recipes.js', 'public/scan/breaking.js', 'public/scan/estimate.js',   // row 6041: the --fix upgrade preview
  'src/lib/upgrade-impact.js', 'src/lib/upgrade-breaks.js',   // row 6257: fixit-upgrade.js writes the upgrade check's answer
]) copy(f);
writeFileSync(join(dest, 'cli', 'resurrect-registry.json'), `${JSON.stringify(JSON.parse(readFileSync(join(root, 'public', 'scan', 'engine', 'resurrect-registry.json'), 'utf8')))}\n`);
copy('cli/action/action.yml', 'action.yml');
copy('cli/action/README.md', 'README.md');
copy('cli/action/package.json', 'package.json');
copy('cli/action/.github/workflows/release.yml', '.github/workflows/release.yml');
// Row 5970: pre-commit hook definition, GitLab CI/CD component and the CI docs (husky, lint-staged, Bitbucket, Azure, Jenkins).
copy('cli/action/.pre-commit-hooks.yaml', '.pre-commit-hooks.yaml');
copy('cli/action/templates/scriptsold.yml', 'templates/scriptsold.yml');
copy('cli/action/docs/ci.md', 'docs/ci.md');
const reg = JSON.parse(readFileSync(join(root, 'public', 'registry.json'), 'utf8'));
writeFileSync(join(dest, 'cli', 'registry.json'), `${JSON.stringify(reg)}\n`);
writeFileSync(join(dest, 'LICENSE'), `MIT License\n\nCopyright (c) 2026 OsakaSaul\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n`);
console.log(`scriptsold-action written to ${dest}`);
