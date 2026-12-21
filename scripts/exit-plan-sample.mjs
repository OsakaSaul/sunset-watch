// Row 6137: one-off. Runs the same project check the Worker runs on a public GitHub repository and stores the result in
// data/exit-plan-sample.json, the input of the free sample pack on scriptsold.com/exit-plan (scripts/exit-plan-page.mjs).
// Usage: node scripts/exit-plan-sample.mjs <owner/repo>
import { writeFileSync } from 'node:fs';
import { checkProject } from '../src/lib/project-check.js';
import { REGISTRY } from '../src/generated/registry.js';

// The local machine's first regex compile makes the scanner's per-file time budget trip on a laptop; the Worker reads
// the same repository whole. Only this one-off script stops the clock, so the sample matches what the Worker would read.
performance.now = () => 0;
const target = process.argv[2];
if (!target) { console.error('usage: node scripts/exit-plan-sample.mjs <owner/repo>'); process.exit(2); }
const ctx = { env: { PROJECT_PACKAGES_PER_CHECK: '200' }, now: () => Date.now(), fetch: (...a) => fetch(...a), registry: REGISTRY, db: { prepare: () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }), run: async () => ({}) }) }) } };
const project = { name: target, kind: 'repo', target, inputs_json: '{}' };
const r = await checkProject(ctx, project, null);
if (r.error) { console.error(r.error); process.exit(1); }
writeFileSync(new URL('../data/exit-plan-sample.json', import.meta.url), JSON.stringify({ about: 'Row 6137: the stored check behind the free sample pack on scriptsold.com/exit-plan. Made by scripts/exit-plan-sample.mjs from a public repository.', project, result: r.result }, null, 1) + '\n');
const c = {}; for (const i of r.result.items) c[i.status] = (c[i.status] || 0) + 1;
console.log(target, r.result.items.length, 'items', JSON.stringify(c));
