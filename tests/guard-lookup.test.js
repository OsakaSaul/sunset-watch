import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkApi, loadData, describe } from '../guard/lib/lookup.js';
import { makeData } from '../guard/lib/core.js';
import { formatResult } from '../guard/lib/format.js';

const data = loadData();
const TODAY = '2026-12-02';
const check = (s) => checkApi(s, data, { today: TODAY });
const one = (s) => { const r = check(s); assert.equal(r.matches.length, 1, `${s}: ${r.matches.map((m) => m.id)}`); return r.matches[0]; };

test('the guard reads the repository registry and the checked FoxAPIs links, and nothing else', () => {
  assert.equal(data.registry.apis.length, 143); // row 7162: + 9; row 6669: + 12 research services and library calls; + 2 (row 6429: Drift API, Changebot) + 28 + 71 graveyard entries from vendor notices (row 5994) + 19 more (row 6022) + 2 (row 6144)
  assert.ok(data.links.endpoints.length >= 3);
});

test('an ended service is "dead", with its date, its official notice and the FoxAPIs endpoint and link', () => {
  const m = one('https://nubela.co/proxycurl/api/v2/linkedin');
  assert.equal(m.status, 'dead');
  assert.equal(m.shutdown_date, '2025-07-04');
  assert.deepEqual([m.notice.url, m.notice.official], ['https://nubela.co/blog/goodbye-proxycurl/', true]);
  const f = m.replacement.foxapis;
  assert.deepEqual(f.endpoints[0], { replaces: '/proxycurl/api/v2/linkedin', method: 'POST', path: '/v1/enrich_person', link: 'https://foxapis.com/api/research/enrich_person/' });
  assert.equal(f.verified, true);
  assert.equal(f.key_signup, 'https://foxapis.com/signup?from=scriptsold');
  assert.ok(m.replacement.foxapis.endpoints.every((e) => !e.link || e.link.startsWith('https://foxapis.com/')));
});

test('a scheduled service is "deprecated" with its date, and a passed date says so and is not called dead', () => {
  const soon = one('customsearch.googleapis.com/customsearch/v1?q=x');
  assert.equal(soon.status, 'deprecated');
  assert.equal(soon.shutdown_date, '2027-01-01');
  assert.equal(soon.date_passed, false);
  assert.match(soon.message, /ends on 2027-01-01/);
  assert.equal(soon.replacement.vendor.name, 'Vertex AI Search');
  assert.equal(soon.replacement.foxapis, null, 'no FoxAPIs equivalent, so no FoxAPIs link');
  const late = describe(data.registry.apis.find((a) => a.id === 'google-custom-search'), data, ['x'], '2027-02-01');
  assert.equal(late.status, 'deprecated');
  assert.equal(late.date_passed, true);
  assert.match(late.message, /date has passed, so check the notice/);
});

test('a moved service is "deprecated" with no date and is never called dead or ended', () => {
  const m = one('pip install clearbit');
  assert.equal(m.status, 'deprecated');
  assert.equal(m.shutdown_date, null);
  assert.match(m.message, /no end date is published/);
  assert.ok(!/ended|dead|shut down/i.test(m.message));
});

test('an unverified FoxAPIs mapping is shown as unverified with its note, never as a working replacement', () => {
  const m = one('https://awis.amazonaws.com/api?Action=UrlInfo');
  assert.equal(m.id, 'alexa-awis');
  assert.equal(m.replacement.foxapis.verified, false);
  assert.match(m.replacement.foxapis.note, /unverified/i);
  assert.equal(m.notice.official, false, 'a news report is not the vendor notice');
  assert.match(formatResult(check('https://awis.amazonaws.com/api?Action=UrlInfo')), /NOT confirmed/);
});

test('a vendor replacement from the notice is returned for entries without a FoxAPIs equivalent', () => {
  const m = one('graphql-unstable');
  assert.equal(m.id, 'circleci-graphql-unstable');
  assert.equal(m.replacement.vendor.url, 'https://circleci.com/docs/api/v3/');
  assert.equal(m.replacement.foxapis, null);
  assert.equal(m.notice.official, true);
});

test('Lusha has both: a FoxAPIs endpoint and the vendor V3 replacement', () => {
  const m = one('GET https://api.lusha.com/v2/person?firstName=a');
  assert.equal(m.id, 'lusha-person-v2');
  assert.equal(m.replacement.foxapis.endpoints[0].path, '/v1/enrich_person');
  assert.equal(m.replacement.vendor.name, 'Lusha API V3');
});

test('package names are matched: a bare name, name@version, an install command, package.json and requirements.txt', () => {
  assert.equal(one('proxycurl').id, 'proxycurl');
  assert.equal(one('proxycurl@1.2.3').id, 'proxycurl');
  assert.equal(one('npm install --save proxycurl').id, 'proxycurl');
  assert.equal(one('pip install Proxycurl==2.0').id, 'proxycurl');
  assert.equal(one('{"dependencies":{"clearbit":"^1"}}').id, 'clearbit-enrichment');
  assert.equal(one('requests==2.31\nproxycurl>=1\n').id, 'proxycurl');
  assert.equal(check('express').status, 'unlisted');
});

test('SDK imports and names found in notices are matched', () => {
  assert.equal(one('from google.cloud import bigquery_storage_v1beta1').id, 'bigquery-storage-v1beta1');
  assert.equal(one('await admin.mutate({ scriptTagCreate: {} })').id, 'shopify-script-tags');
  assert.equal(one('Is the Static API Access Token going away?').id, 'sheerid-static-tokens');
  assert.equal(one('shopify script tags').id, 'shopify-script-tags');
});

test('no match is "unlisted", says so plainly, and never says the API is live', () => {
  for (const s of ['https://api.example.com/v1/things', 'fetch("https://httpbin.org/get")', '', '   ', 'import os']) {
    const r = check(s);
    assert.equal(r.status, 'unlisted', s);
    assert.deepEqual(r.matches, []);
    assert.match(r.message, /does not mean it is live/);
  }
  assert.notEqual(check('proxycurl').status, 'live');
});

test('several matches are all returned, worst status first, and the result carries no input text', () => {
  const r = check('requests.get("https://nubela.co/proxycurl/api/v2/linkedin")\nrequests.get("https://api.lusha.com/v2/person")');
  assert.deepEqual(r.matches.map((m) => m.id).sort(), ['lusha-person-v2', 'proxycurl']);
  assert.equal(r.status, 'dead');
  assert.equal(r.matches[0].status, 'dead');
  assert.ok(!JSON.stringify(r).includes('requests.get'));
});

test('very long input is cut, and non-string input does not throw', () => {
  assert.equal(check('x'.repeat(500000)).status, 'unlisted');
  assert.equal(checkApi(undefined, data).status, 'unlisted');
  assert.equal(checkApi(12345, data).status, 'unlisted');
});

test('every entry\'s replacement links point at https addresses on known hosts, and FoxAPIs links come from the checked list', () => {
  const checked = new Set(data.links.endpoints.map((l) => l.url));
  for (const e of data.registry.apis) {
    const m = describe(e, data, ['t'], TODAY);
    const f = m.replacement.foxapis;
    if (f) for (const ep of f.endpoints) if (ep.link) assert.ok(checked.has(ep.link), `${e.id}: ${ep.link}`);
    if (m.replacement.vendor) assert.match(m.replacement.vendor.url, /^https:\/\//);
    assert.match(m.notice.url, /^https:\/\//);
    assert.ok(['dead', 'deprecated'].includes(m.status));
  }
});

test('a status note is shown by the guard, and a passed date alone stays deprecated, never dead', () => {
  // Row 7189: Lusha v2 has ended; an entry whose date has passed with no word from the vendor is made here.
  const held = structuredClone(loadData().registry);
  Object.assign(held.apis.find((a) => a.id === 'lusha-person-v2'), { status: 'scheduled', status_note: 'retirement date 2026-11-30 passed; no shutdown confirmed by vendor' });
  const data = makeData(held, loadData().links);
  const m = checkApi('GET https://api.lusha.com/v2/person', data, { today: '2026-12-02' }).matches[0];
  assert.equal(m.status, 'deprecated');
  assert.equal(m.date_passed, true);
  assert.equal(m.status_note, 'retirement date 2026-11-30 passed; no shutdown confirmed by vendor');
  assert.match(m.message, /Note: retirement date 2026-11-30 passed; no shutdown confirmed by vendor\.$/);
  assert.ok(!/dead|ended/i.test(m.message));
  assert.match(formatResult(checkApi('GET https://api.lusha.com/v2/person', data, { today: '2026-12-02' })), /Note: retirement date 2026-11-30 passed/);
  assert.equal(checkApi('proxycurl', data).matches[0].status_note, null);
});
