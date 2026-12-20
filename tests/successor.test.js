// Row 6004: the release line to move to and the replacement for a deprecated package, only as a source names it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextLine, namedInMessage, packageSuccessor } from '../src/lib/successor.js';
import { runtimeStatus, lookupPackage } from '../src/api/scan-check.js';
import { PACKAGE_REPLACEMENTS } from '../src/generated/package-replacements.js';
import { dependencyFindings, textReport, markdownReport } from '../cli/core.js';

const TODAY = '2026-12-20';
// endoflife.date's shape (newest first): lts is false, true or the date the line became LTS.
const NODE = [
  { cycle: '27', releaseDate: '2027-04-20', lts: false, eol: '2027-06-01', latest: '27.0.0' },
  { cycle: '26', releaseDate: '2026-04-22', lts: '2026-10-28', eol: '2029-04-30', latest: '26.3.1' },
  { cycle: '25', releaseDate: '2025-10-15', lts: false, eol: '2026-06-01', latest: '25.9.0' },
  { cycle: '24', releaseDate: '2025-05-06', lts: '2025-10-28', eol: '2028-04-30', latest: '24.12.0' },
  { cycle: '22', releaseDate: '2024-04-24', lts: '2024-10-29', eol: '2027-04-30', latest: '22.21.0' },
  { cycle: '16', releaseDate: '2021-04-20', lts: '2021-10-26', eol: '2023-09-11', latest: '16.20.2' },
];
const PYTHON = [
  { cycle: '3.15', releaseDate: '2027-10-01', eol: '2032-10-31', latest: '3.15.0a2' },
  { cycle: '3.14', releaseDate: '2025-10-07', eol: '2030-10-31', latest: '3.14.2' },
  { cycle: '3.13', releaseDate: '2024-10-07', eol: '2029-10-31', latest: '3.13.11' },
  { cycle: '3.7', releaseDate: '2018-06-27', eol: '2023-06-27', latest: '3.7.17' },
];
const DJANGO = [
  { cycle: '6.0', releaseDate: '2025-12-03', lts: false, eol: '2027-04-30', latest: '6.0.1' },
  { cycle: '5.2', releaseDate: '2025-04-02', lts: true, eol: '2028-04-30', latest: '5.2.9' },
  { cycle: '4.2', releaseDate: '2023-04-03', lts: true, eol: '2026-04-30', latest: '4.2.27' },
  { cycle: '2.2', releaseDate: '2019-04-01', lts: true, eol: '2022-04-11', latest: '2.2.28' },
];

test('next line: newest LTS for Node and Django, newest released supported line for Python', () => {
  assert.deepEqual(nextLine(NODE, { cycle: '16' }, TODAY), { cycle: '26', latest: '26.3.1', eol: '2029-04-30', lts: true });
  assert.deepEqual(nextLine(DJANGO, { cycle: '2.2' }, TODAY), { cycle: '5.2', latest: '5.2.9', eol: '2028-04-30', lts: true });
  assert.deepEqual(nextLine(PYTHON, { cycle: '3.7' }, TODAY), { cycle: '3.14', latest: '3.14.2', eol: '2030-10-31', lts: false }, 'never an unreleased line');
  assert.equal(nextLine(NODE, { cycle: '26' }, TODAY), null, 'already on it');
  assert.equal(nextLine([], { cycle: '1' }, TODAY), null);
});

test('runtimeStatus names the next line only for an ended or ending line', () => {
  const ended = runtimeStatus(NODE, '16.20.2', TODAY, 'nodejs');
  assert.equal(ended.status, 'ended');
  assert.equal(ended.next.cycle, '26');
  assert.equal(runtimeStatus(NODE, '24.1.0', TODAY, 'nodejs').next, undefined);
  const soon = runtimeStatus(NODE, '22.3.0', TODAY, 'nodejs');
  assert.equal(soon.status, 'scheduled');
  assert.equal(soon.next.cycle, '26');
});

test('the maintainer\'s own words: named replacements, an upgrade, and nothing when nothing is named', () => {
  const cases = [
    ['Please use @jridgewell/sourcemap-codec instead', ['@jridgewell/sourcemap-codec'], null],
    ['Node Sass is no longer supported. Please use `sass` or `sass-embedded` instead.', ['sass', 'sass-embedded'], null],
    ['babel-eslint is now @babel/eslint-parser. This package will no longer receive updates.', ['@babel/eslint-parser'], null],
    ['This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way', ['lru-cache'], null],
    ['Please upgrade  to version 7 or higher.  Older versions may use Math.random() in certain circumstances.', [], '7'],
  ];
  for (const [msg, names, upgrade] of cases) {
    const r = namedInMessage(msg, 'x');
    assert.deepEqual([r.names, r.upgrade, r.from], [names, upgrade, 'message'], msg);
  }
  const uu = namedInMessage('uuid@10 and below is no longer supported.  For ESM codebases, update to uuid@latest.  For CommonJS codebases, use uuid@11 (but be aware this version will likely be deprecated in 2028).', 'uuid');
  assert.deepEqual([uu.names, uu.upgrade], [[], 'latest or 11']);
  assert.equal(uu.said, 'For ESM codebases, update to uuid@latest. For CommonJS codebases, use uuid@11 (but be aware this version will likely be deprecated in 2028).');
  assert.deepEqual(namedInMessage('Moved. Please install @scope/new@2 now.', 'old').names, ['@scope/new']);
  for (const msg of ['this library is no longer supported', 'request has been deprecated, see https://github.com/request/request/issues/3142', 'The querystring API is considered Legacy. new code should use the URLSearchParams API instead.', 'Please check out https://example.com/x for details', '']) assert.equal(namedInMessage(msg, 'x'), null, msg);
});

test('the reviewed table: every line has its source and read date; request gets its line, an unknown package none', () => {
  const data = JSON.parse(readFileSync(new URL('../data/package-replacements.json', import.meta.url), 'utf8'));
  for (const [key, row] of Object.entries(data.packages)) {
    assert.match(key, /^(npm|pypi|gem|composer|cargo|go|maven):/);
    assert.match(row.source, /^https:\/\//, key);
    assert.match(row.read_on, /^\d{4}-\d{2}-\d{2}$/, key);
    assert.ok(row.text && row.names.length, key);
  }
  assert.deepEqual(PACKAGE_REPLACEMENTS, data.packages, 'the generated module matches the data (npm run build)');
  const r = packageSuccessor('npm', 'request', 'request has been deprecated, see https://github.com/request/request/issues/3142', PACKAGE_REPLACEMENTS);
  assert.equal(r.from, 'reviewed table');
  assert.equal(r.source, 'https://github.com/request/request/issues/3143');
  assert.equal(packageSuccessor('npm', 'har-validator', 'this library is no longer supported', PACKAGE_REPLACEMENTS), null);
});

test('lookupPackage carries the successor; Packagist\'s abandoned-for package is the maintainer\'s', async () => {
  const ctx = { now: () => Date.parse(`${TODAY}T00:00:00Z`), fetch: async (u) => {
    const url = String(u);
    if (url.endsWith('/request/latest')) return Response.json({ version: '2.88.2', deprecated: 'request has been deprecated, see https://github.com/request/request/issues/3142' });
    if (url.endsWith('/uuid/latest')) return Response.json({ version: '13.0.0' });
    if (url.endsWith('/uuid/3.4.0')) return Response.json({ version: '3.4.0', deprecated: 'Please upgrade  to version 7 or higher.' });
    if (url.includes('repo.packagist.org')) return Response.json({ packages: { 'old/pkg': [{ version: '1.0.0', abandoned: 'new/pkg' }] } });
    return new Response('{}', { status: 404 });
  } };
  const rq = await lookupPackage(ctx, { eco: 'npm', name: 'request', version: '2.88.2', exact: true });
  assert.equal(rq.deprecated.successor.from, 'reviewed table');
  const uu = await lookupPackage(ctx, { eco: 'npm', name: 'uuid', version: '3.4.0', exact: true });
  assert.equal(uu.deprecated.successor.upgrade, '7');
  const ab = await lookupPackage(ctx, { eco: 'composer', name: 'old/pkg', version: '1.0.0' });
  assert.deepEqual([ab.deprecated.replacement, ab.deprecated.successor.names, ab.deprecated.successor.from], ['new/pkg', ['new/pkg'], 'maintainer']);
});

test('CLI: Node 16 names the LTS line with its date; request the reviewed replacement and source; none says so', () => {
  const manifests = [
    { file: '.nvmrc', text: '16.20.2\n', packages: [], runtimes: [{ product: 'nodejs', version: '16.20.2' }] },
    { file: 'package.json', text: '{\n  "request": "2.88.2",\n  "har-validator": "5.1.5"\n}', packages: [{ eco: 'npm', name: 'request', version: '2.88.2' }, { eco: 'npm', name: 'har-validator', version: '5.1.5' }], runtimes: [] },
  ];
  const answers = { checked_on: TODAY,
    runtimes: [{ product: 'nodejs', version: '16.20.2', ...runtimeStatus(NODE, '16.20.2', TODAY, 'nodejs') }],
    packages: [
      { eco: 'npm', name: 'request', version: '2.88.2', deprecated: { message: 'request has been deprecated', source: 'https://www.npmjs.com/package/request/v/2.88.2', successor: packageSuccessor('npm', 'request', 'request has been deprecated', PACKAGE_REPLACEMENTS) } },
      { eco: 'npm', name: 'har-validator', version: '5.1.5', deprecated: { message: 'this library is no longer supported', source: 'https://www.npmjs.com/package/har-validator/v/5.1.5', successor: null } },
    ] };
  const f = dependencyFindings(manifests, answers);
  const txt = textReport(f, { failing: new Set(), todayIso: TODAY, scanned: { code: 0, manifests: 2 } });
  assert.match(txt, /replacement: Node\.js 26 \(LTS\), latest 26\.3\.1, supported until 2029-04-30 {2}\(https:\/\/endoflife\.date\/nodejs\)/);
  assert.match(txt, /replacement: No single replacement: the request README points to its deprecation issue #3142.*node-fetch.*\(https:\/\/github\.com\/request\/request\/issues\/3143\)/);
  assert.match(txt, /har-validator 5\.1\.5[\s\S]*replacement: no named replacement; options: https:\/\/scriptsold\.com\/scan\//);
  const md = markdownReport(f, { failing: new Set(), todayIso: TODAY, scanned: { code: 0, manifests: 2 }, failOn: 'scheduled', days: 90 });
  assert.match(md, /Node\.js 26 \(LTS\).*\(\[source\]\(https:\/\/endoflife\.date\/nodejs\)\)/);
  assert.match(md, /no named replacement; \[options\]/);
});
