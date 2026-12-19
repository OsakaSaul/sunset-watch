// Row 5896: replacement options (one table for the Scan page and the graveyard) and the result card helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replacementTable, trialLink, SAMPLE_INPUT, MAX_OPTIONS } from '../src/lib/replacements.js';
import { snippet, answerPreview } from '../public/scan/card-extra.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (...p) => JSON.parse(readFileSync(join(root, ...p), 'utf8'));
const registry = readJson('data', 'registry.json');
const extras = readJson('data', 'replacements.json');
const links = readJson('data', 'foxapis-links.json');
const table = replacementTable(registry, extras, links);

test('options table: every listed API exists, every option is checked, https, and says what it covers', () => {
  const ids = new Set(registry.apis.map((a) => a.id));
  for (const [id, opts] of Object.entries(extras.apis)) {
    assert.ok(ids.has(id), `${id} is not in the registry`);
    for (const o of opts) {
      assert.ok(['vendor', 'successor', 'open-source'].includes(o.kind), `${id}: kind ${o.kind}`);
      assert.match(o.url, /^https:\/\/[^\s]+$/, `${id}: url`);
      assert.match(o.checked, /^\d{4}-\d{2}-\d{2}$/, `${id}: checked date`);
      assert.ok(o.covers && o.covers.length > 20, `${id}: covers`);
      assert.ok(['drop-in', 'small change', 'rewrite'].includes(o.effort), `${id}: effort`);
      assert.ok(!/&(lt|gt|amp);/.test(JSON.stringify(o)), `${id}: HTML entities in plain text`);
    }
  }
});

test('options table: FoxAPIs first, at most 3, one of each kind before a second of any', () => {
  for (const [id, opts] of Object.entries(table.apis)) {
    assert.ok(opts.length <= MAX_OPTIONS, `${id}: ${opts.length} options`);
    const fox = opts.findIndex((o) => o.kind === 'foxapis');
    assert.ok(fox === -1 || fox === 0, `${id}: FoxAPIs is not first`);
    const kinds = opts.map((o) => (o.kind === 'successor' ? 'vendor' : o.kind));
    const firstRepeat = kinds.findIndex((k, i) => kinds.indexOf(k) !== i);
    if (firstRepeat !== -1) assert.equal(new Set(kinds.slice(0, firstRepeat)).size, firstRepeat, `${id}: a kind repeats before the others`);
    assert.equal(new Set(opts.map((o) => o.url)).size, opts.length, `${id}: the same link twice`);
  }
  // Proxycurl: FoxAPIs (needs a name the old call did not send: small change), then another vendor.
  const p = table.apis.proxycurl;
  assert.equal(p[0].kind, 'foxapis');
  assert.equal(p[0].effort, 'small change');
  assert.match(p[0].effort_why, /name/);
  assert.ok(p[0].fields.includes('full_name') && p[0].missing.some((m) => m.field === 'connections'));
  assert.equal(p[1].kind, 'vendor');
  // A written report answers nothing field for field: rewrite.
  assert.equal(table.apis['clearbit-enrichment'][0].effort, 'rewrite');
  // Search: the vendor's successor, open source and another vendor, one each.
  assert.deepEqual(table.apis['google-custom-search'].map((o) => o.kind).sort(), ['open-source', 'successor', 'vendor']);
});

test('trial link: a Scriptsold account, back to the Scan page, tagged with the API it replaces', () => {
  const u = new URL(trialLink('proxycurl'));
  assert.equal(u.origin + u.pathname, 'https://foxapis.com/trial');
  assert.equal(u.searchParams.get('from'), 'scriptsold');
  assert.equal(u.searchParams.get('return'), 'https://scriptsold.com/scan/');
  assert.equal(u.searchParams.get('utm_source'), 'scriptsold');
  assert.equal(u.searchParams.get('utm_medium'), 'replacement');
  assert.equal(u.searchParams.get('utm_campaign'), 'proxycurl');
  assert.equal(table.apis.proxycurl[0].trial, trialLink('proxycurl'));
});

test('free-run samples: only endpoints that answered a real run; the table carries them for the page', () => {
  assert.deepEqual(Object.keys(SAMPLE_INPUT).sort(), ['/v1/enrich_person', '/v1/find_email']);
  assert.deepEqual(table.samples, SAMPLE_INPUT);
  assert.deepEqual(table.apis.proxycurl[0].endpoint.sample, SAMPLE_INPUT['/v1/enrich_person']);
  const snap = table.apis['clearbit-enrichment'][0].endpoint;
  assert.equal(snap.async, true, 'a report that answers later is never run in the page');
});

test('the built file is the table', () => {
  assert.deepEqual(readJson('public', 'scan', 'replacements.json'), JSON.parse(JSON.stringify(table)));
});

test('snippet: the hit line marked, two lines before and one after, clipped at the ends', () => {
  const text = 'a\nb\nc\nfetch("https://nubela.co/proxycurl/api/v2/linkedin")\ne\nf';
  const s = snippet(text, 4);
  assert.deepEqual(s.rows.map((r) => [r.n, r.hit]), [[2, false], [3, false], [4, true], [5, false]]);
  assert.equal(snippet('only', 1).rows.length, 1);
  assert.equal(snippet(text, 99), null);
  assert.equal(snippet('', 1), null);
  assert.equal(snippet(`${'x'.repeat(500)}`, 1).rows[0].text.length, 240);
});

test('answer preview: the first fields with a value, counters left out', () => {
  const p = answerPreview({ success: true, profile: { full_name: 'A B', twitter_url: '', title: 'CEO', skills: [] }, free_runs_left: 3 });
  assert.deepEqual(p, [['full_name', 'A B'], ['title', 'CEO']]);
  assert.deepEqual(answerPreview({ success: true, email: 'x@y.co', credits_used: 10 }), [['email', 'x@y.co']]);
  assert.deepEqual(answerPreview(null), []);
});

test('new copy names no model and none of our data sources', () => {
  const words = /\b(claude|anthropic|openai|gpt-?\d|gemini|llama|mistral|deepseek|osv|endoflife|cisa|nvd|bright ?data|serpapi|apify|similarweb)\b/i;
  const text = readFileSync(join(root, 'public/scan/card-extra.js'), 'utf8');
  assert.ok(!words.test(text), `card-extra.js: ${text.match(words)?.[0]}`);
  // What the page shows of each option (not its link or the endpoint path, which is code).
  for (const [id, opts] of Object.entries(table.apis)) {
    for (const o of opts) {
      const shown = `${o.name} ${o.covers} ${o.input} ${o.effort_why} ${o.missing.map((m) => m.why).join(' ')}`;
      assert.ok(!words.test(shown), `${id}: ${o.name}: ${shown.match(words)?.[0]}`);
      // FoxAPIs input is a list of parameter names (code); a successor is the data source's own next API.
      if (o.kind !== 'successor') assert.ok(!/linkedin/i.test(`${o.covers} ${o.kind === 'foxapis' ? '' : o.input} ${o.effort_why}`), `${id}: ${o.name} names a data source`);
    }
  }
});
