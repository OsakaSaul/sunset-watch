#!/usr/bin/env node
// Row 6257: the upgrade check against 12 real public upgrade commits. For each commit the check reads the repository
// at the commit BEFORE the upgrade (its parent), then its answer is compared with what the commit changed:
//   hit         a place we named sits on a line the commit changed (within 1 line)
//   false alarm a place we named on a line the commit left as it was
//   unnamed     changed lines in code files we did not name (some are real misses, some are other work in the same
//               commit; the report reads them by hand)
// Reads public GitHub only (the commit through `gh api`, the archive from codeload). No Worker request, no AI spend.
// Usage: node scripts/upgrade-backtest.mjs [--json out.json]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { upgradeImpact } from '../src/lib/upgrade-impact.js';
import { IMPACT_DEPS } from '../src/api/upgrade-impact.js';
import { REGISTRY } from '../src/generated/registry.js';

export const CASES = [
  { repo: 'AngellusMortis/sxm-player', sha: '519d5a71d197', kind: 'pypi', name: 'pydantic', from: '1.10.0', to: '2.0.0' },
  { repo: 'tmlnaliaka/MyDawaPharmacy', sha: '3c1d7d1639c1', kind: 'pypi', name: 'pydantic', from: '1.10.0', to: '2.0.0' },
  { repo: 'shruh19/studyhub', sha: '29e6301ee31c', kind: 'pypi', name: 'pydantic', from: '1.10.0', to: '2.0.0' },
  { repo: 'mitwelten/mitwelten-db-backend', sha: 'a5bb8e70b83a', kind: 'pypi', name: 'pydantic', from: '1.10.0', to: '2.0.0' },
  { repo: 'biolab/orange3', sha: '3517623b2632', kind: 'pypi', name: 'numpy', from: '1.26.0', to: '2.0.0' },
  { repo: 'VirtualFlyBrain/VFB_neo4j', sha: '203618e67b06', kind: 'pypi', name: 'numpy', from: '1.26.0', to: '2.0.0' },
  { repo: 'OpenEIT/OpenEIT', sha: '34d34439e566', kind: 'pypi', name: 'numpy', from: '1.26.0', to: '2.0.0' },
  { repo: 'hectorga8/aero-tacs', sha: 'd322f26dd29e', kind: 'npm', name: 'express', to: '5.0.0' },
  { repo: 'Aterfax/Vibe-sneaker', sha: '1a6e314db834', kind: 'npm', name: 'express', to: '5.0.0' },
  { repo: 'vagnernogueira/dontpad', sha: 'f4411033c819', kind: 'npm', name: 'express', to: '5.0.0' },
  // bhattaraiharsha/nvidia-storefront 97b419b97cf5 was dropped: its parent did not use react-router at all (hash links)
  { repo: '0xRishav/Rstore-pr', sha: '2ff42a1ef6f1', kind: 'npm', name: 'react-router-dom', from: '5.3.0', to: '6.0.0' },
  { repo: 'ejerenwaavis/SmartStop', sha: 'dc898ee6fe8b', kind: 'npm', name: 'mongoose', to: '8.0.0' },
];
// Held out: never looked at while the records were tuned on CASES (run with --holdout)
export const HOLDOUT = [
  { repo: 'shany10/socket', sha: '89c616419f23', kind: 'npm', name: 'express', to: '5.0.0' },
  { repo: 'emerald-geomodelling/libaarhusxyz', sha: 'dba5639abc6c', kind: 'pypi', name: 'numpy', from: '1.26.0', to: '2.0.0' },
  { repo: 'andersonkaiti/my-contacts', sha: '945a8cb4526f', kind: 'npm', name: 'react-router-dom', from: '5.3.0', to: '6.0.0' },
  { repo: 'mintme-com/explorer', sha: 'ebe0b50bb491', kind: 'npm', name: 'mongoose', to: '8.0.0' },
];

const CODE = /\.(c|m)?[jt]sx?$|\.py$/;
function changedOldLines(patch) {
  // old-file line numbers of removed lines (a modified line is a removed line plus an added one)
  const out = new Set();
  let old = 0;
  for (const l of String(patch || '').split('\n')) {
    const h = /^@@ -(\d+)/.exec(l);
    if (h) { old = Number(h[1]); continue; }
    if (l.startsWith('-')) { out.add(old); old += 1; } else if (l.startsWith('+')) { /* new only */ } else { old += 1; }
  }
  return out;
}

export async function runCase(c) {
  const commit = JSON.parse(execFileSync('gh', ['api', `repos/${c.repo}/commits/${c.sha}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const parent = commit.parents[0].sha;
  const changed = new Map();
  for (const f of commit.files || []) if (CODE.test(f.filename)) changed.set(f.filename, changedOldLines(f.patch));
  const ctx = {
    registry: REGISTRY,
    now: () => Date.now(),
    fetch: (url, init) => fetch(String(url).replace(`codeload.github.com/${c.repo}/tar.gz/HEAD`, `codeload.github.com/${c.repo}/tar.gz/${parent}`).replace(`/${c.repo}/HEAD/`, `/${c.repo}/${parent}/`), init),
  };
  const r = await upgradeImpact(ctx, { eco: c.kind, name: c.name, from: c.from, to: c.to }, { repo: c.repo }, IMPACT_DEPS);
  if (r.error) return { ...c, parent, error: r.error };
  const x = r.result;
  const near = (file, line) => { const s = changed.get(file); return !!s && (s.has(line) || s.has(line - 1) || s.has(line + 1)); };
  const hits = x.places.filter((p) => near(p.file, p.line));
  const alarms = x.places.filter((p) => !near(p.file, p.line));
  const named = new Set(x.places.map((p) => `${p.file}:${p.line}`));
  const unnamed = [];
  for (const [file, lines] of changed) for (const ln of lines) if (![ln - 1, ln, ln + 1].some((k) => named.has(`${file}:${k}`))) unnamed.push({ file, line: ln });
  return { ...c, parent: parent.slice(0, 12), verdict: x.verdict, headline: x.headline, from: x.upgrade.from, to: x.upgrade.to, places: x.places.length, hits: hits.length, false_alarms: alarms.map((p) => `${p.file}:${p.line} ${p.what}`), unnamed_changed_lines: unnamed.length, unnamed_sample: unnamed.slice(0, 8), byhand: x.check_by_hand.length, read: x.read };
}

if (process.argv[1] && process.argv[1].endsWith('upgrade-backtest.mjs')) {
  const out = [];
  for (const c of process.argv.includes('--holdout') ? HOLDOUT : CASES) {
    try { out.push(await runCase(c)); } catch (e) { out.push({ ...c, error: String(e.message || e).slice(0, 200) }); }
    const o = out[out.length - 1];
    console.log(o.error ? `${c.repo} ERROR ${o.error}` : `${c.repo} ${c.name} ${o.from}->${o.to}: ${o.verdict}, ${o.places} places, ${o.hits} hits, ${o.false_alarms.length} false alarms, ${o.unnamed_changed_lines} changed lines not named`);
  }
  const i = process.argv.indexOf('--json');
  if (i > 0) writeFileSync(process.argv[i + 1], `${JSON.stringify(out, null, 2)}\n`);
}
