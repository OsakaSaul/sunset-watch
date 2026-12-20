// Row 6067: the Prescience forecast model and its back-test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forecast, forecastItem, fromCheck, fromProject, addMonths, WEIGHTS, METHOD } from '../public/scan/forecast.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const T = '2026-12-20';

test('addMonths keeps the day, clamps month ends', () => {
  assert.equal(addMonths('2026-12-20', 6), '2027-06-20');
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addMonths('2027-01-11', -12), '2026-01-11');
});

test('a published date inside the window is near certain, outside it counts nothing', () => {
  const f = forecastItem({ kind: 'api', name: 'X API', status: 'scheduled', date: '2027-03-01', url: 'https://example.com/notice', read_on: T }, { today: T });
  assert.equal(f.lane, 'sure');
  assert.equal(f.m6, WEIGHTS.dated.api);
  assert.equal(f.m24, WEIGHTS.dated.api);
  assert.equal(f.breaks_on, '2027-03-01');
  assert.equal(f.reasons[0].url, 'https://example.com/notice');
  assert.match(f.reasons[0].text, /2027-03-01/);
  const later = forecastItem({ kind: 'runtime', name: 'nodejs', version: '22', status: 'ok', date: '2028-04-30' }, { today: T });
  assert.equal(later.m6, 0);
  assert.equal(later.m12, 0);
  assert.equal(later.m24, 1);
  assert.equal(later.lane, 'sure');
  const far = forecastItem({ kind: 'runtime', name: 'nodejs', version: '24', status: 'ok', date: '2030-04-30' }, { today: T });
  assert.equal(far.reasons.length, 0);
  assert.equal(far.lane, 'safe');
});

test('already ended is 100% with or without a day on record', () => {
  assert.equal(forecastItem({ kind: 'api', name: 'Old', status: 'ended', date: '2025-01-01' }, { today: T }).m6, 1);
  const f = forecastItem({ kind: 'runtime', name: 'python', version: '2.7', status: 'ended', date: '' }, { today: T });
  assert.equal(f.m6, 1);
  assert.equal(f.lane, 'sure');
});

test('signs without a date combine as independent chances and never reach certainty', () => {
  const f = forecastItem({ kind: 'package', name: 'left-pad', status: 'deprecated', released: '2020-01-01', url: 'https://www.npmjs.com/package/left-pad' }, { today: T });
  const [d, a] = [WEIGHTS.signs.deprecated, WEIGHTS.signs.abandoned];
  assert.ok(Math.abs(f.m12 - (1 - (1 - d[1]) * (1 - a[1]))) < 1e-9);
  assert.equal(f.reasons.length, 2);
  assert.ok(f.reasons.some((r) => /No release since 2020-01-01/.test(r.text)));
  assert.equal(f.lane, 'likely');
  const many = forecastItem({ kind: 'api', name: 'Y', status: 'moved', archived: true, header: { kind: 'sunset', host: 'api.y.com' }, vendor: { tier: 'at_risk', name: 'Y' } }, { today: T });
  assert.ok(many.m24 <= WEIGHTS.cap);
  assert.ok(many.m6 <= many.m12 && many.m12 <= many.m24);
});

test('a quiet item has no reasons and is only counted', () => {
  const r = forecast([{ kind: 'package', name: 'ok-pkg', version: '1.0.0', status: 'ok' }, { kind: 'api', name: 'Z', status: 'scheduled', date: '2027-02-01' }], { today: T });
  assert.equal(r.items.length, 1);
  assert.equal(r.quiet, 1);
  assert.equal(r.lanes.sure.length, 1);
  assert.equal(r.project.m6, WEIGHTS.dated.api);
});

test('sorted by what breaks first: dated by day, then the higher chance', () => {
  const r = forecast([
    { kind: 'package', name: 'b', status: 'behind' },
    { kind: 'api', name: 'late', status: 'scheduled', date: '2028-01-01' },
    { kind: 'package', name: 'dep', status: 'deprecated' },
    { kind: 'api', name: 'soon', status: 'scheduled', date: '2027-01-15' },
    { kind: 'api', name: 'gone', status: 'ended', date: '2024-01-01' },
  ], { today: T });
  assert.deepEqual(r.items.map((i) => i.name), ['gone', 'soon', 'late', 'dep', 'b']);
  assert.deepEqual(r.items.map((i) => i.lane), ['sure', 'sure', 'sure', 'likely', 'safe']);
});

test('fromCheck maps the Scan answer; supported runtimes keep their end date', () => {
  const items = fromCheck({
    apis: [{ id: 'proxycurl', name: 'Proxycurl', status: 'ended', date: '2025-07-04', url: 'https://nubela.co/blog/goodbye-proxycurl/' }],
    answers: { checked_on: T, runtimes: [{ product: 'nodejs', version: '22', status: 'supported', eol: '2027-04-30', url: 'https://endoflife.date/nodejs' }], packages: [{ eco: 'pypi', name: 'old', version: '1.0', latest: '1.0', released: '2019-05-01' }, { eco: 'npm', name: 'x', version: '1.0.0', error: 'not on npm' }] },
  });
  assert.equal(items.length, 3);
  const r = forecast(items, { today: T });
  assert.equal(r.lanes.sure.length, 2);
  assert.equal(r.lanes.safe.length + r.lanes.likely.length, 1);
});

test('fromProject joins vendor health to the item it came from', () => {
  const items = fromProject({ checked_at: '2026-12-19T00:00:00Z', items: [{ key: 'package:npm:stripe@12.0.0', kind: 'package', name: 'stripe', version: '12.0.0', status: 'ok' }], vendors: [{ via: 'package stripe', tier: 'at_risk', name: 'Stripe', signs: 2, checked_on: '2026-12-18', signals: [{ url: 'https://example.com/r' }] }] });
  const f = forecastItem(items[0], { today: T });
  assert.equal(f.m24, WEIGHTS.signs.vendor_at_risk[2]);
  assert.match(f.reasons[0].text, /Vendor health for Stripe: at risk/);
});

test('the method text names every weight and no vendor or model', () => {
  assert.match(METHOD, /independent chances/);
  assert.doesNotMatch(METHOD, /_/);
});

test('back-test: saved result recomputes offline, and the numbers are the ones reported', () => {
  const file = join(root, 'data', 'forecast-backtest.json');
  const before = JSON.parse(readFileSync(file, 'utf8'));
  const out = execFileSync(process.execPath, [join(root, 'scripts', 'forecast-backtest.mjs'), '--offline'], { encoding: 'utf8' });
  const line = (k) => out.split('\n').find((l) => l.startsWith(k)) || '';
  assert.ok(line('A models').includes(JSON.stringify(before.models.by_window)), 'models recompute the same');
  assert.ok(line('B apis').includes(JSON.stringify(before.apis.by_window)), 'APIs recompute the same');
  assert.match(line('C control'), new RegExp(`false alarms ${before.control.false_alarms} `));
  assert.ok(before.models.n > 50, 'enough model retirements to mean something');
  assert.ok(before.not_replayed.length > 20);
});

// ---- Row 6067: the runner (page and CLI), the CLI text, the project/share/PDF/fleet surfaces and the page ----
import { readFiles, forecastFiles, headline } from '../public/scan/forecast-run.js';
import { forecastText } from '../cli/core.js';
import { projectFutures, futuresHtml, futuresBlocks } from '../src/lib/project-futures.js';
import { fleetReport } from '../src/lib/fleet.js';
import { prescienceHtml } from '../scripts/prescience-page.mjs';

const REG = { apis: [
  { id: 'dyn', name: 'Old Links', status: 'scheduled', date: '2027-01-11', hosts: ['links.example'], endpoints: [], source: { url: 'https://example.com/notice', read_on: T }, packages: { npm: ['old-links-sdk'] }, successor: { name: 'App Links' } },
  { id: 'gone', name: 'Gone API', status: 'ended', date: '2024-01-01', hosts: ['api.gone.example'], endpoints: [], source: { url: 'https://example.com/gone' } },
] };
const PKG = JSON.stringify({ engines: { node: '22' }, dependencies: { 'old-links-sdk': '^1.0.0', request: '^2.88.2', express: '^4.18.2', tiny: '1.0.0' } });
const ANSWER = (job) => ({
  checked_on: T,
  packages: job.packages.map((p) => (p.name === 'request' ? { ...p, latest: '2.88.2', deprecated: { message: 'deprecated', successor: { names: ['node-fetch'] }, source: 'https://example.com/request' } } : p.name === 'express' ? { ...p, latest: '5.1.0', behindMajor: true } : { ...p, latest: p.version.replace(/^\^/, '') })),
  runtimes: job.runtimes.map((r) => ({ ...r, status: 'scheduled', eol: '2027-04-30', url: 'https://example.com/node', next: { cycle: '26' } })),
});

test('runner: an SDK package counts as calling its API; lanes sorted by what breaks first; fixes name the replacement', async () => {
  const r = readFiles([{ path: 'package.json', text: PKG }], REG);
  assert.equal(r.manifests.length, 1);
  assert.deepEqual(r.apis.map((a) => a.id), ['dyn']);
  const f = await forecastFiles([{ path: 'package.json', text: PKG }], { registry: REG, today: T, check: async (job) => ANSWER(job) });
  assert.deepEqual(f.lanes.sure.map((i) => i.name), ['Old Links', 'Node.js']);
  assert.equal(f.lanes.sure[0].breaks_on, '2027-01-11');
  const req = f.lanes.likely.find((i) => i.name === 'request');
  assert.equal(req.fix, 'move to node-fetch');
  assert.ok(f.lanes.safe.some((i) => i.name === 'express'));
  assert.equal(f.quiet, 2, 'old-links-sdk and tiny have no sign of their own');
  assert.match(headline(f), /^2 die for sure, 1 likely, 1 safe for now; first to break: Old Links on 2027-01-11$/);
  const txt = forecastText(f);
  assert.match(txt, /DIES FOR SURE \(2\)/);
  assert.match(txt, /Published shutdown date: 2027-01-11 https:\/\/example.com\/notice/);
  assert.doesNotMatch(txt, /2027-01-11 \(2027-01-11\)/);
  assert.match(txt, /The API must flow\./);
});

test('runner: code is read for API calls and never sent; a failed check is counted', async () => {
  const sent = [];
  const f = await forecastFiles([{ path: 'a.js', text: "fetch('https://api.gone.example/v1/x')" }, { path: 'package.json', text: PKG }], { registry: REG, today: T, check: async (job) => { sent.push(JSON.stringify(job)); return null; } });
  assert.ok(f.lanes.sure.some((i) => i.name === 'Gone API' && i.m6 === 1));
  assert.ok(sent.every((s) => !s.includes('api.gone.example')));
  assert.ok(f.read.failed > 0);
});

test('project surfaces: futures in summary shape, share HTML (escaped, sourced) and PDF blocks; fleet futures name the project', () => {
  const items = [
    { key: 'runtime:nodejs@14', kind: 'runtime', name: 'nodejs', version: '14', status: 'ended', date: '2023-04-30', url: 'https://example.com/n', fix: 'move to Node.js 22' },
    { key: 'package:npm:request@2', kind: 'package', name: 'request', version: '2.88.2', status: 'deprecated', date: T, url: 'https://example.com/r' },
    { key: 'package:npm:ok@1', kind: 'package', name: 'ok', version: '1', status: 'ok' },
  ];
  const fu = projectFutures(items, { checked_at: `${T}T01:00:00Z` });
  assert.equal(fu.lanes.sure.total, 1);
  assert.equal(fu.lanes.sure.items[0].name, 'Node.js');
  assert.equal(fu.quiet, 1);
  const html = futuresHtml(fu);
  assert.match(html, /id="futures"/);
  assert.match(html, /Dies for sure \(1\)/);
  assert.match(html, /href="https:\/\/example.com\/n"/);
  assert.equal(projectFutures(items, {}), null);
  const blocks = futuresBlocks(fu);
  assert.equal(blocks[0].text, 'Futures');
  assert.ok(blocks.some((b) => /Node\.js 14: 100% in 6 months/.test(b.text)));
  const rep = fleetReport([{ id: 1, name: 'Shop', kind: 'repo', target: 'o/r', checked_at: `${T}T01:00:00Z`, result_json: JSON.stringify({ checked_at: `${T}T01:00:00Z`, items }) }], T);
  assert.equal(rep.futures.lanes.sure.items[0].where, 'Shop');
});

test('the /prescience page: back-test numbers from the data file, the method, no inline script, the tagline', () => {
  const b = JSON.parse(readFileSync(join(root, 'data', 'forecast-backtest.json'), 'utf8'));
  const html = prescienceHtml(b);
  assert.match(html, /The API must flow\./);
  assert.ok(html.includes(`${b.models.by_window['6_months_before'].warned} were in &quot;Dies for sure&quot; or &quot;Likely&quot; 6 months before`));
  assert.ok(html.includes(`${b.control.false_alarms} would have been flagged (${b.control.false_alarm_pct}%)`));
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold.com\/prescience">/);
  assert.match(html, /og\/plain\.png/);
  assert.doesNotMatch(html, /<script>|onclick=/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /_/, 'no underbar in the words on the page');
  assert.equal(readFileSync(join(root, 'public', 'prescience.html'), 'utf8'), html, 'public/prescience.html is up to date (node scripts/prescience-page.mjs)');
});
