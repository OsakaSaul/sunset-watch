// Row 6257: "what breaks if I upgrade?" (src/lib/upgrade-impact.js, src/lib/upgrade-breaks.js, the API, the MCP tool,
// the page, the scan and project links, and the Fix-it pull request text).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalise, planFor, makeMatcher, decide, exportNames, removedUses, upgradeImpact, impactFromFiles, impactPrLines, HEADLINES } from '../src/lib/upgrade-impact.js';
import { PACKAGE_BREAKS, RUNTIME_EXTRA } from '../src/lib/upgrade-breaks.js';
import { parseManifest } from '../public/scan/manifests.js';
import { upgradePrText } from '../src/lib/fixit-upgrade.js';
import { handle } from '../src/worker.js';
import { mcp } from '../src/api/mcp.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const LOOKUP = { express: { latest: '5.1.0', notes: 'https://github.com/expressjs/express/blob/master/History.md', url: 'https://www.npmjs.com/package/express' }, chalk: { latest: '5.4.1' }, pydantic: { latest: '2.10.0' }, leftpad: { latest: '2.0.0' } };
const deps = (repoFiles, partial = false) => ({
  parseManifest,
  lookupPackage: async (_ctx, p) => LOOKUP[p.name] || { error: 'not found' },
  readRepository: async (_ctx, _t, { visit }) => {
    const collected = [];
    for (const f of repoFiles) { if (/(^|\/)(package\.json|requirements[^/]*\.txt)$/.test(f.path)) collected.push(f); else visit(f.path, f.text); }
    return { out: { partial, collected, scannedFiles: repoFiles.length } };
  },
});
const noFetch = { fetch: async () => new Response('', { status: 404 }), now: () => Date.parse('2026-12-22T00:00:00Z') };

const EXPRESS_REPO = [
  { path: 'package.json', text: '{"dependencies":{"express":"^4.18.2"}}' },
  { path: 'src/app.js', text: "const express = require('express');\nconst app = express();\napp.del('/x', h);\nres.json(200, { ok: 1 });\nres.sendfile('a.html');\napp.get('/files/*', h);\napp.get('/fine', h);" },
  { path: 'src/other.js', text: "// no express here\napp.del('/x', h);" },
];

test('normalise: kinds, names and versions', () => {
  assert.deepEqual(normalise({ eco: 'npm', name: 'Express', from: '^4.18.2', to: '5.1.0' }), { eco: 'npm', name: 'express', from: '4.18.2', to: '5.1.0' });
  assert.equal(normalise({ eco: '', name: 'python', from: '3.8', to: '3.13' }).eco, 'runtime');
  assert.equal(normalise({ eco: 'pip', name: 'SQLAlchemy' }).name, 'sqlalchemy');
  assert.match(normalise({ eco: 'gems', name: 'rails' }).error, /npm, pypi/);
  assert.match(normalise({ eco: 'npm', name: 'express', from: '5.0.0', to: '4.0.0' }).error, /not newer/);
  assert.match(normalise({ eco: 'runtime', name: 'go' }).error, /nodejs and python/);
});

test('express 4 to 5: the places, with file, line, change and source, also in files that do not import express', async () => {
  const r = await upgradeImpact(noFetch, { eco: 'npm', name: 'express' }, { repo: 'o/r' }, deps(EXPRESS_REPO));
  assert.ok(!r.error, r.error);
  const x = r.result;
  assert.equal(x.verdict, 'places');
  assert.equal(x.headline, 'These 5 places need a change');
  // a controller file without the import still holds express calls (backtest: node-express-boilerplate validate.js)
  assert.deepEqual(x.places.map((p) => `${p.file}:${p.line}`), ['src/app.js:3', 'src/app.js:4', 'src/app.js:5', 'src/app.js:6', 'src/other.js:2']);
  assert.equal(x.places[0].change, 'app.delete()');
  assert.equal(x.places[0].source, 'https://expressjs.com/en/guide/migrating-5.html');
  assert.equal(x.upgrade.from, '4.18.2');
  assert.equal(x.upgrade.to, '5.1.0');
  assert.equal(x.upgrade.version_found_in, 'package.json');
  assert.ok(x.check_by_hand.some((c) => /req\.body is undefined/.test(c.what)));
  assert.ok(x.sources.some((s) => s.url === 'https://github.com/expressjs/express/blob/master/History.md'), 'the changelog is linked');
  assert.ok(x.estimate && x.estimate.hours, 'an estimate');
  assert.equal(x.read.files_using_it, 1);
});

test('"Nothing we know of breaks here" only with a complete record, the whole repository read, and no place', async () => {
  const repo = [{ path: 'package.json', text: '{"dependencies":{"chalk":"4.1.2"}}' }, { path: 'src/log.mjs', text: "import chalk from 'chalk';\nconsole.log(chalk.red('x'));" }];
  const ok = await upgradeImpact(noFetch, { eco: 'npm', name: 'chalk' }, { repo: 'o/r' }, deps(repo));
  assert.equal(ok.result.verdict, 'none');
  assert.equal(ok.result.headline, 'Nothing we know of breaks here');
  // the same code, read in part: never "nothing breaks"
  const part = await upgradeImpact(noFetch, { eco: 'npm', name: 'chalk' }, { repo: 'o/r' }, deps(repo, true));
  assert.equal(part.result.verdict, 'unknown');
  assert.ok(part.result.cannot_tell.some((c) => /only part/.test(c)));
  // require() of an ES-module-only major is a place
  const cjs = await upgradeImpact(noFetch, { eco: 'npm', name: 'chalk' }, { repo: 'o/r' }, deps([repo[0], { path: 'log.js', text: "const chalk = require('chalk');\nchalk.keyword('orange')('x');" }]));
  assert.equal(cjs.result.verdict, 'places');
  assert.equal(cjs.result.places.length, 2);
});

test('"We cannot tell": an incomplete record, a package with no record, a move inside one major', async () => {
  const py = [{ path: 'requirements.txt', text: 'pydantic==1.10.13\n' }, { path: 'app/models.py', text: 'from pydantic import BaseModel\nclass A(BaseModel):\n    x: int\n' }];
  const a = await upgradeImpact(noFetch, { eco: 'pypi', name: 'pydantic' }, { repo: 'o/r' }, deps(py));
  assert.equal(a.result.verdict, 'unknown');
  assert.equal(a.result.headline, HEADLINES.unknown());
  assert.ok(a.result.cannot_tell.some((c) => /not all of them/.test(c)));
  const b = await upgradeImpact(noFetch, { eco: 'npm', name: 'leftpad', from: '1.0.0' }, { repo: 'o/r' }, deps([]));
  assert.equal(b.result.verdict, 'unknown');
  assert.ok(b.result.cannot_tell.some((c) => /no record of leftpad/.test(c)));
  const c = await upgradeImpact(noFetch, { eco: 'npm', name: 'express', from: '5.0.0', to: '5.1.0' }, { repo: 'o/r' }, deps(EXPRESS_REPO.slice(1)));
  assert.equal(c.result.verdict, 'unknown');
  assert.ok(c.result.cannot_tell.some((x) => /inside one major version/.test(x)));
});

test('PyPI: most lines count only in a file importing the module; pydantic v1 calls are places', async () => {
  const py = [
    { path: 'requirements.txt', text: 'pydantic==1.10.13\n' },
    { path: 'app/models.py', text: 'from pydantic import BaseModel, validator\nclass A(BaseModel):\n    @validator("x")\n    def v(cls, x): return x\n    class Config:\n        orm_mode = True\nA.parse_obj({}).dict()\n' },
    { path: 'app/plain.py', text: 'd = {}\nd.copy(update=None)\nd.dict()\n' },
  ];
  const r = await upgradeImpact(noFetch, { eco: 'pypi', name: 'pydantic' }, { repo: 'o/r' }, deps(py));
  assert.equal(r.result.verdict, 'places');
  assert.deepEqual(r.result.places.map((p) => `${p.file}:${p.line}`), ['app/models.py:3', 'app/models.py:5', 'app/models.py:7', 'app/models.py:7', 'app/plain.py:3']);
  // .copy(update=) in a file without the import is not named; a bare .dict() is (it is no dict method; backtest sxm-player)
  assert.ok(!r.result.places.some((p) => p.file === 'app/plain.py' && p.line === 2));
  assert.match(r.result.places[0].what, /deprecation warning/);
});

test('runtimes: Python 3.8 to 3.13 names removed modules and calls; never "nothing breaks"', async () => {
  const files = [{ path: 'a.py', text: 'import imp\nfrom collections import Mapping\nclass T(unittest.TestCase):\n    def t(self): self.assertEquals(1, 1)\n' }];
  const r = await upgradeImpact(noFetch, { eco: 'runtime', name: 'python', from: '3.8', to: '3.13' }, { files }, deps([]));
  assert.deepEqual(r.result.places.map((p) => `${p.line}@${p.since}`), ['1@3.12', '2@3.10', '4@3.12']);
  assert.ok(r.result.sources.some((s) => s.url === 'https://docs.python.org/3/whatsnew/3.13.html'));
  assert.ok(r.result.recipes.some((x) => x.id === 'python-imp-to-importlib'));
  const clean = await upgradeImpact(noFetch, { eco: 'runtime', name: 'python', from: '3.12', to: '3.13' }, { repo: 'o/r' }, deps([{ path: 'b.py', text: 'print(1)\n' }]));
  assert.equal(clean.result.verdict, 'unknown', 'a runtime record is never complete');
  const node = await upgradeImpact(noFetch, { eco: 'runtime', name: 'nodejs', from: '16', to: '23' }, { files: [{ path: 'x.js', text: "const c = crypto.createCipher('aes', k);\nif (util.isString(s)) {}" }] }, deps([]));
  assert.deepEqual(node.result.places.map((p) => p.since), ['22', '23']);
  assert.ok(node.result.check_by_hand.some((c) => /glibc/.test(c.what)));
});

test('type definitions: names the new version no longer exports, used in the code', () => {
  const a = exportNames("export function a(): void;\nexport declare const b: number;\nexport { c, d as e } from './x';\nexport * from './more';\nexport default thing;");
  assert.deepEqual([...a.names].sort(), ['a', 'b', 'c', 'default', 'e']);
  assert.deepEqual(a.from, ['./more']);
  const uses = removedUses('lib', ['gone'], [{ path: 'u.ts', text: "import { gone, kept } from 'lib';\nimport * as L from 'lib';\nL.gone();\nL.kept();" }]);
  assert.deepEqual(uses.map((u) => u.line), [1, 3]);
  assert.match(uses[0].what, /no longer exported/);
});

test('every record links its source over https and every find is a RegExp or null', () => {
  for (const eco of Object.keys(PACKAGE_BREAKS)) for (const [name, recs] of Object.entries(PACKAGE_BREAKS[eco])) for (const r of recs) {
    assert.match(r.source, /^https:\/\//, `${name} ${r.in}`);
    assert.equal(typeof r.complete, 'boolean', `${name} ${r.in}`);
    for (const c of r.changes) { assert.ok(c.find === null || c.find instanceof RegExp, `${name}: ${c.what}`); assert.ok(c.what && (c.find === null || c.change), `${name}: ${c.what}`); }
  }
  for (const [rt, list] of Object.entries(RUNTIME_EXTRA)) for (const x of list) { assert.match(x.source, /^https:\/\//, rt); assert.ok(x.find instanceof RegExp, x.what); }
});

test('decide: duplicates removed, places sorted, the also line when more may exist', () => {
  const spec = { eco: 'npm', name: 'express', from: '4.0.0', to: '5.0.0' };
  const plan = planFor(spec);
  const m = makeMatcher(spec);
  m.visit('b.js', "require('express'); app.del('/');");
  m.visit('a.js', "require('express');\napp.del('/');");
  const d = decide(spec, plan, m.hits, { readAll: false, readNote: 'part' });
  assert.deepEqual(d.places.map((p) => p.file), ['a.js', 'b.js']);
  assert.equal(d.verdict, 'places');
  assert.match(d.also, /more places/);
  assert.equal(d.files_to_change, 2);
});

test('the API: GET /scan/api/upgrade-impact and /api/upgrade-impact (any origin), errors and the shared limit', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.impactDeps = deps(EXPRESS_REPO);
  const get = (path) => handle(t.ctx, new Request(`https://scriptsold.com${path}`, { headers: { 'cf-connecting-ip': '203.0.113.50' } }));
  const r = await get('/scan/api/upgrade-impact?repo=github.com/o/r&kind=npm&name=express');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.verdict, 'places');
  assert.equal(j.repository, 'https://github.com/o/r');
  const open = await get('/api/upgrade-impact?repo=https://github.com/o/r&kind=npm&name=express&from=4.17.1&to=5.0.0');
  assert.equal(open.headers.get('access-control-allow-origin'), '*');
  assert.equal((await open.json()).upgrade.from, '4.17.1');
  assert.equal((await get('/api/upgrade-impact?repo=nope&kind=npm&name=express')).status, 400);
  const bad = await get('/api/upgrade-impact?repo=github.com/o/r&kind=gems&name=rails');
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /npm, pypi/);
  let last;
  for (let i = 0; i < 31; i += 1) last = await handle(t.ctx, new Request('https://scriptsold.com/api/upgrade-impact?repo=github.com/o/r&kind=npm&name=express', { headers: { 'cf-connecting-ip': '203.0.113.51' } }));
  assert.equal(last.status, 429);
});

test('the MCP tool upgrade_impact, with files sent by an agent', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.impactDeps = deps([]);
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upgrade_impact', arguments: { kind: 'npm', name: 'express', files: EXPRESS_REPO } } };
  const res = await mcp(t.ctx, new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.60' }, body: JSON.stringify(body) }));
  const j = await res.json();
  const out = j.result.structuredContent;
  assert.equal(out.verdict, 'places');
  assert.ok(out.cannot_tell.some((c) => /files you sent/.test(c)), 'files sent are never "the whole project"');
  assert.match(out.page, /^https:\/\/scriptsold\.com\/scan\/upgrade\/\?kind=npm&name=express&from=4\.18\.2&to=5\.1\.0$/);
});

test('Fix-it: the upgrade pull request carries the same answer', () => {
  const impact = impactFromFiles({ eco: 'npm', name: 'express', from: '4.18.2', to: '5.1.0' }, EXPRESS_REPO, 'Fix-it read 3 files.');
  assert.equal(impact.verdict, 'places');
  const plan = { kind: 'package', apiId: 'pkg-npm-express', branch: 'scriptsold/fix-pkg-npm-express', pkg: { eco: 'npm', name: 'express', version: '4.18.2', target: '5.1.0', status: 'behind' }, changes: [{ path: 'package.json', before: '', after: '', lines: [1] }], impact };
  const { body } = upgradePrText(plan, { todayIso: '2026-12-22' });
  assert.match(body, /## What breaks with this upgrade/);
  assert.match(body, /`src\/app\.js:3`: app\.del\(\) was removed\. Write instead: app\.delete\(\)\./);
  assert.match(body, /Fix-it read 3 files\./);
  assert.deepEqual(impactPrLines(null), []);
});

test('links: scan findings and saved projects point at the upgrade check', () => {
  // deps-ui.js imports a browser path (/scan/lib/api.js): its upgradeHref is read from the source and run here
  const src = readFileSync(join(root, 'public', 'scan', 'deps-ui.js'), 'utf8');
  const fn = /export function upgradeHref\(u, repo\) \{[\s\S]*?\n\}/.exec(src)[0].replace('export ', '');
  const upgradeHref = new Function(`${fn}; return upgradeHref;`)();
  assert.equal(upgradeHref({ kind: 'npm', name: 'express', from: '4.18.2', to: '5.1.0' }, 'https://github.com/o/r'), '/scan/upgrade/?repo=https%3A%2F%2Fgithub.com%2Fo%2Fr&kind=npm&name=express&from=4.18.2&to=5.1.0');
  const deps = readFileSync(join(root, 'public', 'scan', 'deps-ui.js'), 'utf8');
  assert.match(deps, /What breaks if I upgrade\?/);
  const proj = readFileSync(join(root, 'public', 'projects', 'projects.js'), 'utf8');
  assert.match(proj, /function upgradeLink\(i, p\)/);
  assert.match(readFileSync(join(root, 'public', 'scan', 'scan.js'), 'utf8'), /repo: String\(input \|\| ''\)\.trim\(\) \}\);   \/\/ row 6257/);
});

test('the page: every control has a tooltip and a label, plain words, no model names', () => {
  const html = readFileSync(join(root, 'public', 'scan', 'upgrade', 'index.html'), 'utf8');
  for (const m of html.matchAll(/<(a|input|select|button|textarea)\b[^>]*>/g)) assert.match(m[0], /\btitle="[^"]+"/, m[0]);
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*\bid="([^"]+)"/g)) assert.match(html, new RegExp(`<label for="${m[2]}"`), m[2]);
  const js = readFileSync(join(root, 'public', 'scan', 'upgrade', 'upgrade.js'), 'utf8');
  assert.doesNotMatch(js, /innerHTML|\bfetch\(/);
  assert.doesNotMatch(html + js, /scrap|claude|gpt-|gemini/i);
});

test('backtest fixes: Express route syntax, mongoose 6 connect options, numpy ptp, history.push', () => {
  const run = (spec, path, text) => impactFromFiles(spec, [{ path, text }], 'test').places.map((p) => p.line);
  const ex = { eco: 'npm', name: 'express', from: '4.22.3', to: '5.0.0' };
  assert.deepEqual(run(ex, 's.ts', "import express from 'express';\napp.get('*', h);\napp.get('/:id(*)', h);\napp.get('/x/*splat', h);\napp.get('/a/:b?', h);"), [2, 3, 5]);
  assert.deepEqual(run({ eco: 'npm', name: 'mongoose', from: '5.13.23', to: '8.0.0' }, 's.js', "const mongoose = require('mongoose');\nmongoose.connect(u, {\n  useNewUrlParser: true,\n  poolSize: 5 });"), [3]);
  assert.deepEqual(run({ eco: 'pypi', name: 'numpy', from: '1.26.0', to: '2.0.0' }, 'a.py', 'import numpy as np\nx.ptp()\nnp.ptp(x, 0)\nnp.in1d(a, b)'), [2, 4]);
  assert.deepEqual(run({ eco: 'npm', name: 'react-router-dom', from: '5.3.0', to: '6.0.0' }, 'a.jsx', "import { useHistory } from 'react-router-dom';\nconst history = useHistory();\nhistory.push('/');"), [1, 2, 3]);
});

test('the dead-API scan can be skipped so the time budget reads call sites only (scan: false)', async () => {
  const { scanTarball } = await import('../guard/lib/tar-scan.js');
  const enc = new TextEncoder();
  const entry = (name, body) => { const h = new Uint8Array(512); h.set(enc.encode(name), 0); h.set(enc.encode(body.length.toString(8).padStart(11, '0')), 124); h[156] = 48; h.set(enc.encode('ustar'), 257); const p = new Uint8Array(Math.ceil(body.length / 512) * 512); p.set(enc.encode(body)); return [h, p]; };
  const parts = [...entry('r/a.js', "fetch('https://api.example.com/v1')"), new Uint8Array(1024)];
  const tar = new Blob(parts).stream();
  const seen = [];
  const out = await scanTarball(tar, { apis: [], packages: [] }, { today: '2026-12-22', gzipped: false, scan: false, visit: (p) => seen.push(p) });
  assert.deepEqual(seen, ['a.js']);
  assert.equal(out.findings.length, 0);
});
