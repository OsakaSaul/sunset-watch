import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry } from '../src/lib/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const real = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const TODAY = '2026-12-01';
const NO_SUCCESSOR_NAMED = ['changebot', 'leancloud', 'tomtom-notifications-api']; // row 6429: the shutdown notice names no replacement
const withEntry = (id, change) => {
  const r = structuredClone(real);
  change(r.apis.find((a) => a.id === id));
  return validateRegistry(r, { today: TODAY }).problems.map((p) => `${p.id}: ${p.problem}`).join('\n');
};

test('the real registry has 143 entries and passes every rule, with no warning', () => {
  const { problems, warnings } = validateRegistry(real, { today: TODAY });
  assert.deepEqual(problems, []);
  assert.equal(real.apis.length, 143); // row 7162: + 9; row 6669: + 12 research services and library calls; row 6429: + Drift API, Changebot; row 6144: + CQA and CLU // row 6022: 19 more vendor-notice entries
  assert.deepEqual(warnings.map((w) => w.id), []); // row 7189: Lusha v2 ended // row 6136: the 4 Azure services confirmed ended from their own notices (read 2026-12-21)
});

test('every announced shutdown carries its notice facts: official source, what breaks, steps, a replacement', () => {
  const scheduled = real.apis.filter((a) => a.status === 'scheduled');
  assert.equal(scheduled.length, 29); // row 7162: + 9; row 7189: Lusha v2 ended // row 6669: + USGS WaterServices; row 6429: + Drift API, Changebot; row 6136: 4 Azure services ended; row 6144: + CQA and CLU
  for (const a of scheduled) {
    assert.equal(a.source.official, true, `${a.id}: official`);
    assert.ok(a.breaks.length >= 1 && a.steps.length >= 2, `${a.id}: breaks and steps`);
    // Row 6429: `successor` is only what the vendor's own notice names. Changebot's notice names none, so it has no successor
    // (its options come from data/replacements.json, never labelled "Official successor").
    if (NO_SUCCESSOR_NAMED.includes(a.id)) assert.equal(a.successor, undefined, `${a.id}: no successor invented`);
    else assert.ok(a.successor && a.successor.url.startsWith('https://'), `${a.id}: successor`);
    assert.ok(a.quote || real.copied.baseline_ids.includes(a.id), `${a.id}: a new entry has a quote`);
  }
});

test('an entry added with an override says why, and the reason is kept', () => {
  const overridden = real.apis.filter((a) => a.source.override_reason);
  assert.deepEqual(overridden.map((a) => a.id).sort(), ['aws-elastic-transcoder', 'aws-elemental-mediastore', 'aws-inspector-classic', 'aws-iot-analytics', 'aws-iot-events', 'aws-lookout-for-vision', 'aws-proton', 'aws-qldb', 'aws-robomaker', 'contentful-periodic-usages', 'drift-api', 'fcm-device-groups', 'fcm-instanceid-server-apis', 'google-container-registry', 'google-fusion-tables', 'newrelic-rest-v2-deployments', 'pandas-dataframe-append', 'sheerid-static-tokens', 'usgs-waterservices', 'zendesk-incremental-third-party']);
  for (const a of overridden) assert.ok(a.source.override_reason.length >= 40, a.id);
  for (const a of overridden.filter((x) => ['newrelic-rest-v2-deployments', 'sheerid-static-tokens'].includes(x.id))) assert.match(a.source.override_reason, /rendered copy of the page on 2026-12-01/);
});

test('the new fields are checked', () => {
  assert.match(withEntry('lusha-person-v2', (a) => { a.breaks = []; }), /breaks must be a list/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.steps = ['short']; }), /steps must be a list/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.steps = 'one string'; }), /steps must be a list/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.successor = { name: 'x', url: 'http://x.example' }; }), /successor needs/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.successor = { url: 'https://x.example' }; }), /successor needs/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.aliases = ['short']; }), /aliases/);
  assert.match(withEntry('lusha-person-v2', (a) => { a.source.official = 'yes'; }), /official must be true or false/);
  assert.match(withEntry('circleci-graphql-unstable', (a) => { a.source.official = false; }), /only written from an official notice/);
  assert.equal(withEntry('lusha-person-v2', () => {}), '');
});
