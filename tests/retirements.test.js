// Row 5992: AI model retirements: the sourced data, detection by model id, the finding sentence, the calendar pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { RETIREMENTS } from '../src/generated/retirements.js';
import { detect } from '../public/scan/engine/detect.js';
import { apiFindings } from '../cli/core.js';
import { VENDORS, parseVendor, isoDate, itemsOf } from '../scripts/retirements.mjs';
import { browserCopy, generatedRetirementsModule } from '../scripts/build-site.mjs';
import { buildPages, publicFiles } from '../scripts/site-pages.mjs';
import { factCount, toEntry } from '../src/lib/retirements.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const data = JSON.parse(read('data', 'retirements.json'));
const browser = browserCopy(REGISTRY, data);

test('every retirement has an official vendor page as its source, a real date and at least one model id', () => {
  const urls = new Set(VENDORS.map((v) => v.url));
  assert.ok(data.items.length > 0);
  for (const it of data.items) {
    assert.ok(urls.has(it.source.url), it.id);
    assert.equal(it.source.official, true, it.id);
    assert.match(it.source.read_on, /^\d{4}-\d{2}-\d{2}$/, it.id);
    assert.match(it.date, /^\d{4}-\d{2}-\d{2}$/, it.id);
    assert.ok(it.ids.length && it.ids.every((x) => /^[a-z0-9][a-z0-9.:_-]*$/i.test(x)), it.id);
    assert.ok(['scheduled', 'ended'].includes(it.status), it.id);
  }
  const tokens = data.items.flatMap((i) => i.ids);
  assert.equal(new Set(tokens).size, tokens.length, 'a model id belongs to one retirement');
});

test('dates: a firm date is read, "or later" and blanks are not', () => {
  assert.equal(isoDate('Jan 14, 2027'), '2027-01-14');
  assert.equal(isoDate('January 22, 2027'), '2027-01-22');
  assert.equal(isoDate('2025-04-30'), '2025-04-30');
  assert.equal(isoDate('October 13, 2027 or later'), null);
  assert.equal(isoDate('Not sooner than November 9, 2027'), null);
  assert.equal(isoDate(''), null);
});

test('a vendor table row becomes one retirement with its ids, date and replacement', () => {
  const html = '<table><tr><th>Shutdown date</th><th>Affected model</th><th>Recommended replacement</th><th>Notice date</th></tr>'
    + '<tr><td>Jan 14, 2027</td><td><code>model-a</code>, <code>model-a-2024-01-01</code></td><td><code>model-b</code></td><td>Oct 14, 2026</td></tr>'
    + '<tr><td>TBD</td><td><code>model-c</code></td><td>-</td><td></td></tr></table>';
  const rows = parseVendor('openai', html);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].ids, ['model-a', 'model-a-2024-01-01']);
  assert.deepEqual(rows[0].replacement, ['model-b']);
  assert.equal(rows[0].noticeDate, '2026-10-14');
  const [it] = itemsOf(VENDORS[0], rows, '2026-12-20');
  assert.equal(it.id, 'openai-model-a');
  assert.equal(it.status, 'scheduled');
});

test('the scan engine finds a model id as a whole quoted string, and says when it retires and what replaces it', () => {
  const code = [
    'const r = await client.chat.completions.create({ model: "gpt-4o", messages });',
    "const small = 'gpt-4o-mini';",
    '// we moved off gpt-4o last year',
    'const other = "gpt-4o-something";',
  ].join('\n');
  const hits = detect(code, browser);
  assert.deepEqual(hits.map((h) => [h.apiId, h.line]), [['openai-gpt-4o', 0], ['openai-gpt-4o-mini', 1]]);
  assert.equal(hits[0].finding, 'gpt-4o retires 2027-01-14 (OpenAI notice). Replace with gpt-6-luna.');
});

test('a Vertex AI path names the model after models/', () => {
  const it = data.items.find((i) => i.vendor === 'vertex' && i.status === 'scheduled');
  const hits = detect(`fetch(\`\${base}/publishers/google/models/${it.ids[0]}:generateContent\`)`, browser);
  assert.deepEqual(hits.map((h) => h.apiId), [it.id]);
});

test('CLI, Action and VS Code findings carry the sentence with the file and line', () => {
  const f = apiFindings([{ path: 'src/ai.js', text: 'x\nconst model = "gpt-4o";\n' }], browser);
  assert.equal(f.length, 1);
  assert.equal(f[0].file, 'src/ai.js');
  assert.equal(f[0].line, 2);
  assert.equal(f[0].what, 'gpt-4o retires 2027-01-14 (OpenAI notice). Replace with gpt-6-luna.');
  assert.equal(f[0].notice, VENDORS.find((v) => v.vendor === 'openai').url);
});

test('the Worker module holds the upcoming retirements, as the build writes it', () => {
  assert.equal(read('src', 'generated', 'retirements.js'), generatedRetirementsModule(data));
  assert.deepEqual(RETIREMENTS.map((a) => a.id), data.items.filter((i) => i.status === 'scheduled').map((i) => i.id));
  for (const a of RETIREMENTS) assert.deepEqual(a.hosts, []);
});

test('one calendar page per upcoming retirement, with Watch this; fewer than 5 sourced facts = noindex and left out of the sitemap', () => {
  const pages = buildPages(browser);
  const listed = new Set(publicFiles(browser));
  const upcoming = data.items.filter((i) => i.status === 'scheduled');
  assert.ok(upcoming.length > 0);
  for (const it of upcoming) {
    const f = `calendar/${it.id}/index.html`;
    assert.ok(pages[f], f);
    assert.ok(pages[f].includes(`href="/#watch=${it.id}"`), f);
    const thin = factCount(it) < 5;
    assert.equal(pages[f].includes('<meta name="robots" content="noindex">'), thin, f);
    assert.equal(listed.has(f), !thin, f);
  }
  const gpt = pages['calendar/openai-gpt-4o/index.html'];
  assert.ok(factCount(data.items.find((i) => i.id === 'openai-gpt-4o')) >= 5);
  for (const s of ['Retirement date', 'Affected model ids', 'Replacement named in the notice', 'Notice date', 'Notice read on', 'The call before and after']) assert.ok(gpt.includes(s), s);
  // past retirements are found by scans but get no page, no service page and no graveyard entry
  for (const it of data.items.filter((i) => i.status === 'ended')) assert.equal(pages[`calendar/${it.id}/index.html`], undefined, it.id);
  assert.ok(!Object.keys(pages).some((f) => /^service\/(openai|anthropic|mistral|cohere|vertex)-/.test(f)));
});

test('toEntry gives every retirement the fields the registry checks need', () => {
  for (const it of data.items) {
    const e = toEntry(it);
    assert.ok(e.summary && e.breaks.length && e.steps.length && e.quote, it.id);
    assert.deepEqual(e.tokens, it.ids);
  }
});

// Row 6003: asking for a model id by name puts that exact model first, ahead of longer ids that contain it.
test('api_status by model name: the exact model comes first', async () => {
  const { findApis } = await import('../src/api/mcp.js');
  const reg = JSON.parse((await import('node:fs')).readFileSync(new URL('../public/registry.json', import.meta.url), 'utf8'));
  const found = findApis('gpt-4o', reg);
  assert.ok(found.length > 1);
  assert.equal(found[0].api.id, 'openai-gpt-4o');
  assert.equal(found[0].api.date, '2027-01-14');
  assert.equal(found[0].api.source.url, 'https://developers.openai.com/api/docs/deprecations');
});
