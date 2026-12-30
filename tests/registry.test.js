import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, coverageCounts, daysLeft, diffRegistry, isRealDate, registryRev, replacementState, stateOf, toServiceRow, validateRegistry } from '../src/lib/registry.js';
import { browserRegistry, generatedRegistryModule } from '../scripts/build-site.mjs';
import { REGISTRY, REGISTRY_REV } from '../src/generated/registry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const full = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const registry = { ...full, apis: full.apis.filter((a) => full.copied.baseline_ids.includes(a.id)) };
const clone = () => structuredClone(registry);
const TODAY = '2026-12-01';
const baseline = registry.copied.baseline_ids;
const byId = (r, id) => r.apis.find((a) => a.id === id);

// a minimal valid new (non-baseline) entry
const newEntry = (over = {}) => ({
  id: 'example-api',
  name: 'Example API',
  status: 'scheduled',
  date: '2027-06-30',
  summary: 'Example announced that its v1 API will be retired on 30 June 2027.',
  source: { url: 'https://example.com/news/retire-v1', read_on: '2026-12-01' },
  quote: 'The v1 API will be retired on June 30, 2027.',
  hosts: ['api.example.com'],
  ...over,
});

// ---- validation ---------------------------------------------------------------------------

test('the copied registry passes every integrity rule; a scheduled date that has passed is a warning', () => {
  const { problems, warnings } = validateRegistry(registry, { today: TODAY });
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, []);
  const r = clone();
  byId(r, 'lusha-person-v2').status = 'scheduled';
  const late = validateRegistry(r, { today: TODAY }).warnings;
  assert.deepEqual(late.map((w) => w.id), ['lusha-person-v2']);
  assert.match(late[0].warning, /2026-11-30 has passed/);
});

const broken = [
  ['a missing source', (r) => { delete byId(r, 'proxycurl').source; }, /source.url/],
  ['an http source', (r) => { byId(r, 'proxycurl').source.url = 'http://example.com/x'; }, /https/],
  ['an impossible read date', (r) => { byId(r, 'proxycurl').source.read_on = '2026-02-30'; }, /read_on/],
  ['ended without a date', (r) => { byId(r, 'proxycurl').date = null; }, /ended needs a real ISO date/],
  ['ended with an impossible date', (r) => { byId(r, 'proxycurl').date = '2025-13-01'; }, /ended needs a real ISO date/],
  ['ended with a date in the future', (r) => { byId(r, 'proxycurl').date = '2030-01-01'; }, /future/],
  ['scheduled without a date', (r) => { byId(r, 'google-custom-search').date = null; }, /scheduled needs/],
  ['moved with an end date', (r) => { byId(r, 'x-v11-search').date = '2027-01-01'; }, /moved has no end date/],
  ['an unknown status', (r) => { byId(r, 'proxycurl').status = 'dead'; }, /status must be/],
  ['an empty summary', (r) => { byId(r, 'proxycurl').summary = ' '; }, /summary/],
  ['a duplicate id', (r) => { r.apis.push({ ...byId(r, 'proxycurl') }); }, /duplicate id/],
  ['a bad id', (r) => { byId(r, 'proxycurl').id = 'Proxy Curl'; }, /id must be/],
  ['a non-baseline entry without a quote', (r) => { const e = newEntry(); delete e.quote; r.apis.push(e); }, /needs a verbatim quote/],
  ['a quote that is too short', (r) => { r.apis.push(newEntry({ quote: 'short' })); }, /10 to 600/],
  ['a package name no SDK pattern spells', (r) => { byId(r, 'proxycurl').packages.npm.push('not-a-real-sdk'); }, /not spelled/],
  ['a replacement url that is not https', (r) => { r.apis.push(newEntry({ replacement_url: 'http://example.com/new' })); }, /replacement_url/],
  ['a verification with no note', (r) => { byId(r, 'alexa-awis').endpoints[0].mapping.verification.note = ''; }, /verification/],
  ['a baseline id that is missing', (r) => { r.apis = r.apis.filter((a) => a.id !== 'yahoo-boss'); }, /baseline id is missing/],
];
for (const [name, mutate, expected] of broken) {
  test(`validation fails on ${name}`, () => {
    const r = clone();
    mutate(r);
    const { problems } = validateRegistry(r, { today: TODAY });
    assert.ok(problems.some((p) => expected.test(p.problem)), `expected ${expected}, got ${JSON.stringify(problems)}`);
  });
}

test('a valid new entry passes, and a scheduled date in the past is a warning, never a problem or a status change', () => {
  const r = clone();
  r.apis.push(newEntry(), newEntry({ id: 'old-date', date: '2026-01-01' }));
  const { problems, warnings } = validateRegistry(r, { today: TODAY });
  assert.deepEqual(problems, []);
  assert.ok(warnings.some((w) => w.id === 'old-date'));
  assert.equal(byId(r, 'old-date').status, 'scheduled');
});

test('isRealDate and daysLeft', () => {
  assert.equal(isRealDate('2026-12-01'), true);
  assert.equal(isRealDate('2026-02-29'), false);
  assert.equal(isRealDate('2028-02-29'), true);
  assert.equal(isRealDate('26-12-01'), false);
  assert.equal(isRealDate(null), false);
  assert.equal(daysLeft('2027-01-01', '2026-12-01'), 31);
  assert.equal(daysLeft('2026-12-01', '2026-12-01'), 0);
  assert.equal(daysLeft('2026-11-30', '2026-12-01'), -1);
});

// ---- replacement state and coverage ------------------------------------------------------------

test('replacement state of the 22 starting entries: 6 mapped, 1 unverified (Alexa), 15 none', () => {
  const counts = { mapped: 0, unverified: 0, none: 0 };
  for (const a of registry.apis) counts[replacementState(a, baseline).state] += 1;
  assert.deepEqual(counts, { mapped: 6, unverified: 1, none: 15 });
  const alexa = replacementState(byId(registry, 'alexa-awis'), baseline);
  assert.equal(alexa.state, 'unverified');
  assert.match(alexa.note, /^unverified: endpoint not in the published contract/);
  assert.equal(alexa.url, 'https://scriptsold.com/dead/alexa-awis/');
  assert.equal(replacementState(byId(registry, 'proxycurl'), baseline).url, 'https://scriptsold.com/dead/proxycurl/');
  const none = replacementState(byId(registry, 'bing-search'), baseline);
  assert.deepEqual([none.state, none.url, none.hasPage], ['none', null, true]);
});

test('a new entry has a replacement only when the maintainer recorded a replacement_url', () => {
  assert.deepEqual(replacementState(newEntry(), baseline), { state: 'none', url: null, note: null, hasPage: false, pageUrl: null });
  const r = replacementState(newEntry({ replacement_url: 'https://example.com/v2', replacement_note: 'v2 is the successor' }), baseline);
  assert.deepEqual([r.state, r.url, r.note, r.hasPage], ['mapped', 'https://example.com/v2', 'v2 is the successor', false]);
});

test('coverage counts come from the data: 16 ended, 1 scheduled, 5 moved', () => {
  assert.deepEqual(coverageCounts(registry), { total: 22, ended: 16, scheduled: 1, moved: 5 });
});

test('toServiceRow maps an entry to a row, with the unverified note kept apart from the replacement note', () => {
  const alexa = toServiceRow(byId(registry, 'alexa-awis'), 'rev1', '2026-12-01T00:00:00.000Z', baseline);
  assert.equal(alexa.replacement_state, 'unverified');
  assert.match(alexa.unverified_note, /unverified/);
  assert.equal(alexa.replacement_note, null);
  assert.equal(alexa.has_page, 1);
  assert.equal(alexa.quote, null);
  const row = toServiceRow(newEntry(), 'rev1', '2026-12-01T00:00:00.000Z', baseline);
  assert.deepEqual([row.has_page, row.replacement_state, row.quote], [0, 'none', 'The v1 API will be retired on June 30, 2027.']);
});

// ---- sync diff -------------------------------------------------------------------------------

const rowsOf = (r) => r.apis.map((a) => toServiceRow(a, 'old', '2026-11-30T00:00:00.000Z', baseline));

test('the very first sync (seed) writes 22 rows and no events', async () => {
  const { rows, events } = await diffRegistry([], registry, { seed: true, nowIso: '2026-12-01T00:00:00.000Z', rev: 'r' });
  assert.equal(rows.length, 22);
  assert.deepEqual(events, []);
});

test('an unchanged registry gives no events', async () => {
  const { events } = await diffRegistry(rowsOf(registry), registry, { nowIso: 'x', rev: 'r' });
  assert.deepEqual(events, []);
});

test('a new entry gives one "new" event holding its full state', async () => {
  const r = clone();
  r.apis.push(newEntry());
  const { events, rows } = await diffRegistry(rowsOf(registry), r, { nowIso: 'x', rev: 'r' });
  assert.equal(rows.length, 23);
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].service_id, events[0].kind, events[0].old_json], ['example-api', 'new', null]);
  assert.deepEqual(JSON.parse(events[0].new_json), stateOf(newEntry()));
  assert.match(events[0].new_hash, /^[0-9a-f]{64}$/);
});

test('a changed date gives one "update" event with the old and the new state', async () => {
  const r = clone();
  byId(r, 'google-custom-search').date = '2027-03-01';
  const { events } = await diffRegistry(rowsOf(registry), r, { nowIso: 'x', rev: 'r' });
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'update');
  assert.equal(JSON.parse(events[0].old_json).date, '2027-01-01');
  assert.equal(JSON.parse(events[0].new_json).date, '2027-03-01');
});

test('moved to scheduled, and scheduled to ended, are "update" events (status and date)', async () => {
  const r = clone();
  Object.assign(byId(r, 'x-v11-search'), { status: 'scheduled', date: '2027-02-01' });
  const before = clone();
  byId(before, 'lusha-person-v2').status = 'scheduled';
  const { events } = await diffRegistry(rowsOf(before), r, { nowIso: 'x', rev: 'r' });
  assert.deepEqual(events.map((e) => [e.service_id, e.kind]).sort(), [['lusha-person-v2', 'update'], ['x-v11-search', 'update']]);
});

test('a source that moved, with the same status and date, is a "source_moved" event', async () => {
  const r = clone();
  byId(r, 'proxycurl').source.url = 'https://example.com/new-notice';
  const { events } = await diffRegistry(rowsOf(registry), r, { nowIso: 'x', rev: 'r' });
  assert.deepEqual(events.map((e) => [e.service_id, e.kind]), [['proxycurl', 'source_moved']]);
});

test('a changed summary or read date alone updates the row and creates no event', async () => {
  const r = clone();
  byId(r, 'proxycurl').summary = 'A reworded summary.';
  byId(r, 'proxycurl').source.read_on = '2026-12-01';
  const { events, rows } = await diffRegistry(rowsOf(registry), r, { nowIso: 'x', rev: 'r' });
  assert.deepEqual(events, []);
  assert.equal(rows.find((x) => x.id === 'proxycurl').summary, 'A reworded summary.');
});

test('the event hash is the same every time for the same change (so sync is idempotent)', async () => {
  const r = clone();
  byId(r, 'google-custom-search').date = '2027-03-01';
  const a = await diffRegistry(rowsOf(registry), r, { nowIso: 'a', rev: 'a' });
  const b = await diffRegistry(rowsOf(registry), r, { nowIso: 'b', rev: 'b' });
  assert.equal(a.events[0].new_hash, b.events[0].new_hash);
});

test('canonicalJson sorts keys at every depth and drops undefined', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined }], c: null } }), '{"a":{"c":null,"d":[3,{"z":1}]},"b":1}');
});

// ---- generated files -----------------------------------------------------------------------------

test('src/generated/registry.js is current and its revision is the registry\'s hash', async () => {
  assert.equal(readFileSync(join(root, 'src', 'generated', 'registry.js'), 'utf8'), generatedRegistryModule(full));
  assert.deepEqual(REGISTRY, full);
  assert.equal(REGISTRY_REV, await registryRev(full));
});

test('public/registry.json is current, has no mapping data, and carries the replacement state and counts', () => {
  const file = readFileSync(join(root, 'public', 'registry.json'), 'utf8');
  // Row 5992: the browser copy also carries the AI model retirements, after the APIs; counts are the APIs'.
  const retirements = JSON.parse(readFileSync(join(root, 'data', 'retirements.json'), 'utf8'));
  const apis = JSON.parse(file).apis;
  assert.deepEqual({ ...JSON.parse(file), apis: apis.filter((a) => !a.retirement) }, JSON.parse(JSON.stringify(browserRegistry(full))));
  assert.equal(apis.filter((a) => a.retirement).length, retirements.items.length);
  assert.ok(!file.includes('"mapping"'));
  const b = JSON.parse(file);
  assert.deepEqual(b.counts, { total: 143, ended: 108, scheduled: 29, moved: 6 }, 'row 7162: + 9 announced endings; row 7189: Lusha v2 ended; row 6669: + 12 research services and library calls; row 6429: + Drift API and Changebot; row 6144: + CQA and CLU; row 6136: 4 Azure services ended; 22 starting entries, 6 announced shutdowns, 71 graveyard entries (row 5994), 19 more (row 6022)');
  assert.equal(b.apis.find((a) => a.id === 'alexa-awis').replacement.state, 'unverified');
  assert.deepEqual(b.apis.find((a) => a.id === 'proxycurl').packages, { npm: ['proxycurl'], pypi: ['proxycurl'] });
});
