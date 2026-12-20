// Row 6002: lockfiles are read whole (transitive packages, the direct dependency that pulls each in), lookups go to
// direct dependencies first, and SBOM runtime components (pkg:generic/node and the like) are checked as runtimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseManifest, lookupOrder, transitiveNote } from '../public/scan/manifests.js';
import { readManifests, dependencyFindings } from '../cli/core.js';
import { mcp } from '../src/api/mcp.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const LOCK = readFileSync(join(root, 'docs', 'parity-inputs', 'b-deps', 'package-lock.json'), 'utf8');
const SBOM = readFileSync(join(root, 'docs', 'parity-inputs', 'c-sbom.cdx.json'), 'utf8');
const pick = (m, name) => m.packages.filter((p) => p.name === name);

test('the parity lockfile: all 94 resolved packages, the 3 direct ones first, har-validator and uuid 3.4.0 via request', () => {
  const m = parseManifest('package-lock.json', LOCK);
  assert.equal(m.packagesInFile, 94);
  assert.equal(m.packages.length, 94);
  assert.deepEqual(m.packages.slice(0, 3).map((p) => `${p.name}@${p.version}`), ['express@4.17.1', 'lodash@4.17.15', 'request@2.88.2']);
  assert.ok(m.packages.slice(0, 3).every((p) => p.direct === true));
  for (const [name, version] of [['har-validator', '5.1.5'], ['uuid', '3.4.0']]) {
    const [p] = pick(m, name);
    assert.equal(p.version, version);
    assert.equal(p.direct, false);
    assert.equal(p.via, 'request');
    assert.ok(p.lockDeprecated, `${name}: the lock records the deprecation`);
  }
  assert.equal(transitiveNote(pick(m, 'har-validator')[0]), 'Transitive: pulled in by request.');
  // the transitive ones the lock marks deprecated come right after the direct ones
  assert.deepEqual(m.packages.slice(3, 5).map((p) => p.name).sort(), ['har-validator', 'uuid']);
});

test('package-lock v3: nested copies resolve to their own version, parent and via say who brings them', () => {
  const lock = { lockfileVersion: 3, packages: {
    '': { dependencies: { a: '^1', d: '^1' } },
    'node_modules/a': { version: '1.0.0', dependencies: { b: '^2' } },
    'node_modules/a/node_modules/b': { version: '2.0.0', dependencies: { c: '^1' } },
    'node_modules/b': { version: '1.0.0' },
    'node_modules/c': { version: '1.5.0' },
    'node_modules/d': { version: '1.0.0', dependencies: { b: '^1' } },
    'node_modules/linked': { link: true, resolved: '../x' },
  } };
  const m = parseManifest('package-lock.json', JSON.stringify(lock));
  const by = Object.fromEntries(m.packages.map((p) => [`${p.name}@${p.version}`, p]));
  assert.deepEqual(Object.keys(by).sort(), ['a@1.0.0', 'b@1.0.0', 'b@2.0.0', 'c@1.5.0', 'd@1.0.0']);
  assert.deepEqual([by['b@2.0.0'].parent, by['b@2.0.0'].via], ['a', 'a']);
  assert.deepEqual([by['c@1.5.0'].parent, by['c@1.5.0'].via], ['b', 'a']);
  assert.deepEqual([by['b@1.0.0'].parent, by['b@1.0.0'].via], ['d', 'd']);
  assert.equal(transitiveNote(by['c@1.5.0']), 'Transitive: pulled in by a (through b).');
});

test('package-lock v1: nested requires, and the packages nothing requires count as direct', () => {
  const lock = { lockfileVersion: 1, requires: true, dependencies: {
    app: { version: '1.0.0', requires: { lib: '^1' } },
    lib: { version: '1.0.0', requires: { tiny: '^2' }, dependencies: { tiny: { version: '2.0.0' } } },
    tiny: { version: '1.0.0' },
  } };
  const m = parseManifest('package-lock.json', JSON.stringify(lock));
  const by = Object.fromEntries(m.packages.map((p) => [`${p.name}@${p.version}`, p]));
  assert.equal(by['app@1.0.0'].direct, true);
  assert.equal(by['tiny@1.0.0'].direct, true, 'hoisted copy nobody resolves to');
  assert.deepEqual([by['lib@1.0.0'].direct, by['lib@1.0.0'].via], [false, 'app']);
  assert.deepEqual([by['tiny@2.0.0'].parent, by['tiny@2.0.0'].via], ['lib', 'app']);
});

test('Gemfile.lock: DEPENDENCIES are the direct gems, the specs tree gives the rest', () => {
  const text = 'GEM\n  remote: https://rubygems.org/\n  specs:\n    rails (6.0.0)\n      actionpack (= 6.0.0)\n    actionpack (6.0.0)\n      rack (~> 2.0)\n    rack (2.2.3)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rails (= 6.0.0)\n\nRUBY VERSION\n   ruby 2.6.6p146\n';
  const m = parseManifest('Gemfile.lock', text);
  const by = Object.fromEntries(m.packages.map((p) => [p.name, p]));
  assert.equal(by.rails.direct, true);
  assert.deepEqual([by.rack.direct, by.rack.parent, by.rack.via], [false, 'actionpack', 'rails']);
  assert.deepEqual(m.runtimes.map((r) => `${r.product}@${r.version}`), ['ruby@2.6.6', 'rails@6.0.0']);
});

test('poetry.lock, Cargo.lock and composer.lock: every package, with the one that requires it', () => {
  const poetry = parseManifest('poetry.lock', '[[package]]\nname = "requests"\nversion = "2.25.0"\n\n[package.dependencies]\nurllib3 = ">=1.21.1"\n\n[package.extras]\nsocks = ["PySocks"]\n\n[[package]]\nname = "urllib3"\nversion = "1.26.0"\n\n[metadata]\nlock-version = "2.0"\n');
  assert.equal(poetry.kind, 'poetry.lock');
  assert.deepEqual(poetry.packages.map((p) => `${p.name}@${p.version}:${p.direct}:${p.via}`), ['requests@2.25.0:true:null', 'urllib3@1.26.0:false:requests']);
  const cargo = parseManifest('Cargo.lock', 'version = 3\n\n[[package]]\nname = "app"\nversion = "0.1.0"\ndependencies = [\n "serde",\n]\n\n[[package]]\nname = "serde"\nversion = "1.0.100"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "abc"\ndependencies = [\n "serde_derive",\n]\n\n[[package]]\nname = "serde_derive"\nversion = "1.0.100"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "def"\n');
  assert.equal(cargo.kind, 'Cargo.lock');
  assert.deepEqual(cargo.packages.map((p) => `${p.name}:${p.direct}:${p.via}`), ['serde:true:null', 'serde_derive:false:serde'], 'the workspace crate itself is not a dependency');
  const composer = parseManifest('composer.lock', JSON.stringify({ 'content-hash': 'x', packages: [{ name: 'laravel/framework', version: 'v8.0.0', require: { php: '^7.3', 'monolog/monolog': '^2.0' } }, { name: 'monolog/monolog', version: '2.1.0', abandoned: true }] }));
  const mono = composer.packages.find((p) => p.name === 'monolog/monolog');
  assert.deepEqual([mono.direct, mono.via, mono.abandoned], [false, 'laravel/framework', true]);
});

test('SBOM: pkg:generic/node@16.20.2 is the Node.js 16 runtime, not a package', () => {
  const m = parseManifest('c-sbom.cdx.json', SBOM);
  assert.ok(m.runtimes.some((r) => r.product === 'nodejs' && r.version === '16.20.2'));
  assert.ok(!m.packages.some((p) => p.name === 'node'));
  assert.equal(m.packages.length, 6);
});

test('lookupOrder: direct, then transitive the lock marks deprecated, then the other transitive ones', () => {
  const list = [{ name: 't1', direct: false }, { name: 'd1', direct: true }, { name: 't2', direct: false, lockDeprecated: 'x' }, { name: 'u', direct: null }];
  assert.deepEqual(lookupOrder(list).map((p) => p.name), ['d1', 'u', 't2', 't1']);
});

test('CLI: a deprecated transitive package is placed on its own lock line and names the direct dependency', () => {
  const manifests = readManifests([{ path: 'b/package-lock.json', text: LOCK }]);
  const answers = { checked_on: '2026-12-20', runtimes: [], packages: [
    { eco: 'npm', name: 'har-validator', version: '5.1.5', deprecated: { message: 'this library is no longer supported' } },
    { eco: 'npm', name: 'uuid', version: '3.4.0', deprecated: { message: 'uuid@10 and below is no longer supported.' } },
  ] };
  const f = dependencyFindings(manifests, answers);
  const lines = LOCK.split(/\r?\n/);
  for (const name of ['har-validator', 'uuid']) {
    const x = f.find((y) => y.name === name);
    assert.ok(x, name);
    assert.match(x.summary, /Transitive: pulled in by request\./);
    assert.equal(x.via, 'request');
    assert.ok(lines[x.line - 1].includes(`"node_modules/${name}": {`), `${name}: line ${x.line}`);
  }
});

test('MCP scan_dependencies on the parity lockfile: har-validator and uuid 3.4.0 flagged as transitive via request', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  const FAKE = {
    'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated' },
    'https://registry.npmjs.org/request/2.88.2': { version: '2.88.2', deprecated: 'request has been deprecated' },
    'https://registry.npmjs.org/har-validator/latest': { version: '5.1.5', deprecated: 'this library is no longer supported' },
    'https://registry.npmjs.org/har-validator/5.1.5': { version: '5.1.5', deprecated: 'this library is no longer supported' },
    'https://registry.npmjs.org/uuid/latest': { version: '11.0.0' },
    'https://registry.npmjs.org/uuid/3.4.0': { version: '3.4.0', deprecated: 'uuid@10 and below is no longer supported.' },
  };
  // Worst case for the budget: every other package has a newer latest, so each lookup reads 2 URLs (row 6005).
  const calls = [];
  t.ctx.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (FAKE[u]) return new Response(JSON.stringify(FAKE[u]));
    if (/registry\.npmjs\.org\/[^/]+(\/[^/]+)?\/latest$/.test(u)) return new Response(JSON.stringify({ version: '99.0.0' }));
    if (/registry\.npmjs\.org\//.test(u)) return new Response(JSON.stringify({ version: '1.0.0' }));
    if (u === 'https://api.osv.dev/v1/querybatch') return Response.json({ results: [] });
    if (u.includes('known_exploited_vulnerabilities.json')) return Response.json({ vulnerabilities: [] });
    return new Response('{}', { status: 404 });
  };
  const req = new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_dependencies', arguments: { file_name: 'package-lock.json', text: LOCK } } }) });
  const s = (await (await mcp(t.ctx, req)).json()).result.structuredContent;
  assert.equal(s.packages_in_file, 94);
  // 50 subrequests a call: 20 lookups of 2 reads, the vulnerability check (2) and its advisory reads (row 6005).
  assert.equal(s.packages_checked, 20);
  assert.deepEqual(s.lookups, { direct: 3, transitive: 91, checked_direct: 3, checked_transitive: 17 });
  assert.match(s.note, /^74 of the 94 packages were not checked \(0 direct, 74 transitive\): one call has room for 20 lookups \(at most 40\)/);
  assert.ok(calls.length <= 50, `${calls.length} subrequests`);
  assert.equal(s.vulnerabilities.checked > 0, true, 'the vulnerability check still runs');
  for (const name of ['har-validator', 'uuid']) {
    const p = s.packages_flagged.find((x) => x.name === name);
    assert.ok(p && p.deprecated, name);
    assert.deepEqual([p.direct, p.pulled_in_by], [false, 'request']);
  }
  assert.equal(s.packages_flagged.find((x) => x.name === 'request').direct, true);
});
