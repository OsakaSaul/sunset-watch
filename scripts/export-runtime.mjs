// Row 6010: writes the scriptsold-runtime repository (the open-source Runtime Watch watchers) from runtime/ here.
//   node scripts/export-runtime.mjs <folder of the scriptsold-runtime checkout>
// The README is the one scriptsold.com/runtime/ reads its snippets from (scripts/ci-pages.mjs runtimePage).
import { copyFileSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime');
const dest = process.argv[2];
if (!dest) { console.error('usage: node scripts/export-runtime.mjs <scriptsold-runtime folder>'); process.exit(2); }
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return f === '__pycache__' ? [] : statSync(p).isDirectory() ? walk(p) : [p]; });
for (const f of walk(root)) { const to = join(dest, relative(root, f)); mkdirSync(dirname(to), { recursive: true }); copyFileSync(f, to); }
const LICENSE = `MIT License\n\nCopyright (c) 2026 OsakaSaul\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n`;
for (const d of ['', 'node', 'python']) writeFileSync(join(dest, d, 'LICENSE'), LICENSE);
copyFileSync(join(root, 'README.md'), join(dest, 'node', 'README.md'));
copyFileSync(join(root, 'README.md'), join(dest, 'python', 'README.md'));
console.log(`scriptsold-runtime written to ${dest}`);
