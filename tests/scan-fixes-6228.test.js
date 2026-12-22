// Row 6228 (rival test): the misses that were bugs in our scanner.
// 1. A JSON file (config, n8n workflow, package.json settings) was never read for AI model ids.
// 2. Server scans (scan_repository, saved projects, the GitHub App, the badge) used the detector copy without model ids,
//    and the Worker's registry carried only upcoming retirements: a model already shut down was never found there.
// 3. Anthropic family names (claude-1, claude-instant-1, claude-1-100k, claude-2) were not matched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detect, modelRegistry, MODEL_ONLY_FILE } from '../public/scan/engine/detect.js';
import { apiFindings, fileRole } from '../cli/core.js';
import { main } from '../cli/scriptsold.js';
import { scanText } from '../guard/lib/scan-core.js';
import { makeData } from '../guard/lib/core.js';
import { withRetirements, familyAliases } from '../src/lib/retirements.js';
import { generatedRetirementsModule } from '../scripts/build-site.mjs';
import { pickFiles } from '../public/scan/repo.js';

const item = (vendor, id, status, date, extra = {}) => ({
  id: `${vendor}-${id.replace(/\./g, '-')}`, vendor, vendorName: vendor === 'openai' ? 'OpenAI' : 'Anthropic', kind: 'model', call: 'body',
  ids: [id], date, status, replacement: ['new-model'], replacementText: 'new-model', noticeDate: null,
  source: { url: `https://${vendor}.example/deprecations`, read_on: '2026-12-20', official: true }, quote: `${id} retired ${date}`, ...extra,
});
const DATA = { items: [
  item('openai', 'gpt-3.5-turbo-0301', 'ended', '2024-09-13'),
  item('openai', 'gpt-4o', 'scheduled', '2027-01-14'),
  item('anthropic', 'claude-1.0', 'ended', '2024-11-06'),
  item('anthropic', 'claude-1.3', 'ended', '2024-11-06'),
  item('anthropic', 'claude-instant-1.2', 'ended', '2024-11-06'),
  item('anthropic', 'claude-2.0', 'ended', '2025-07-21'),
  item('anthropic', 'claude-2.1', 'ended', '2025-07-21'),
  item('anthropic', 'claude-9.0', 'ended', '2026-01-01'),
  item('anthropic', 'claude-9.1', 'scheduled', '2027-06-01'),
] };
const API = { id: 'deadhost', name: 'Dead Host', status: 'ended', date: '2025-01-01', hosts: ['api.deadhost.example'], requirePath: false, endpoints: [], source: { url: 'https://deadhost.example/bye', read_on: '2026-01-01' } };
const REG = withRetirements({ apis: [API], copied: { baseline_ids: [] } }, DATA, 'all');

test('JSON files are read for AI model ids only, never for hosts', () => {
  assert.equal(fileRole('config/models.json'), 'config');
  assert.equal(fileRole('workflows/support.json'), 'config');
  assert.equal(fileRole('package.json'), 'manifest');
  assert.equal(fileRole('dist/out.json'), null);
  assert.ok(MODEL_ONLY_FILE.test('a/b.json') && !MODEL_ONLY_FILE.test('a/b.js'));
  assert.ok(modelRegistry(REG).apis.every((a) => a.retirement));
  const json = '{\n  "url": "https://api.deadhost.example/v1/x",\n  "model": "gpt-3.5-turbo-0301"\n}';
  const f = apiFindings([{ path: 'config/app.json', text: json }], REG);
  assert.deepEqual(f.map((x) => [x.id, x.line]), [['openai-gpt-3-5-turbo-0301', 3]]);
  // the same text as code still finds the host
  assert.ok(apiFindings([{ path: 'app.js', text: `fetch("https://api.deadhost.example/v1/x")` }], REG).some((x) => x.id === 'deadhost'));
});

test('CLI folder scan finds a retired model in package.json settings and in a plain JSON config', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptsold-6228-'));
  mkdirSync(join(dir, 'conf'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', preferences: [{ data: [{ value: 'claude-instant-1.2' }] }] }, null, 2));
  writeFileSync(join(dir, 'conf', 'llm.json'), '{ "model": "claude-2.1" }');
  const out = [];
  const code = await main(['scan', dir, '--offline', '--json'], (s) => out.push(s));
  assert.equal(code, 1, out.join('\n'));
  const ids = JSON.parse(out.join('\n')).findings.filter((x) => x.kind === 'api').map((x) => `${x.name}@${x.file}`);
  assert.ok(ids.some((s) => /claude-instant-1\.2@package\.json/.test(s)), ids.join(' | '));
  assert.ok(ids.some((s) => /claude-2\.1@conf\/llm\.json/.test(s)), ids.join(' | '));
});

test('server scans (Guard) find a retired model, with the quick pre-check on', () => {
  const data = makeData(REG, { endpoints: [], alternatives: [] });
  const hits = scanText('src/app.py', 'r = client.chat.completions.create(model="gpt-3.5-turbo-0301")\n', data, '2026-12-22');
  assert.deepEqual(hits.map((h) => [h.id, h.line]), [['openai-gpt-3-5-turbo-0301', 1]]);
  const pj = scanText('package.json', JSON.stringify({ name: 'x', models: ['claude-instant-1.2'] }, null, 2), data, '2026-12-22');
  assert.ok(pj.some((h) => h.id === 'anthropic-claude-instant-1-2'), JSON.stringify(pj));
  assert.equal(scanText('src/app.py', 'print("hello")\n', data, '2026-12-22').length, 0);
});

test('Anthropic family names match the newest retired version; a family with a version still served gets none', () => {
  const al = familyAliases(DATA.items);
  assert.deepEqual(al.get('anthropic-claude-1-3'), ['claude-1', 'claude-1-100k']);
  assert.deepEqual(al.get('anthropic-claude-instant-1-2'), ['claude-instant-1', 'claude-instant-1-100k']);
  assert.deepEqual(al.get('anthropic-claude-2-1'), ['claude-2']);
  assert.equal(al.has('anthropic-claude-1-0'), false);
  assert.ok(![...al.values()].flat().includes('claude-9'), 'claude-9.1 is still served');
  const hit = (s) => detect(s, REG).map((h) => h.apiId);
  assert.deepEqual(hit('model: "claude-instant-1"'), ['anthropic-claude-instant-1-2']);
  assert.deepEqual(hit("model='claude-1-100k'"), ['anthropic-claude-1-3']);
  assert.deepEqual(hit('model: "claude-2"'), ['anthropic-claude-2-1']);
  assert.deepEqual(hit('model: "claude-2.5-something"'), []);
  assert.deepEqual(hit('model: "claude-9"'), []);
});

test('the Worker module keeps upcoming retirements for Watch and adds past ones for scans only', async () => {
  const src = generatedRetirementsModule(DATA);
  const m = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  assert.deepEqual(m.RETIREMENTS.map((a) => a.id).sort(), ['anthropic-claude-9-1', 'openai-gpt-4o']);
  assert.ok(m.RETIREMENTS_PAST.length === DATA.items.length - 2 && m.RETIREMENTS_PAST.every((a) => a.status === 'ended'));
  assert.ok(m.RETIREMENTS_PAST.find((a) => a.id === 'anthropic-claude-1-3').tokens.includes('claude-1'));
});

test('browser repository scan reads JSON files only in the room code leaves', () => {
  const tree = [
    { type: 'blob', path: 'a.json', size: 10 },
    { type: 'blob', path: 'b.js', size: 10 },
    { type: 'blob', path: 'c.py', size: 10 },
    { type: 'blob', path: 'package-lock.json', size: 10 },
  ];
  assert.deepEqual(pickFiles(tree, { codeFiles: 2 }).code.map((t) => t.path), ['b.js', 'c.py']);
  assert.deepEqual(pickFiles(tree, { codeFiles: 5 }).code.map((t) => t.path), ['b.js', 'c.py', 'a.json']);
});

test('config files: an unquoted model id that is a whole key or value is found; comments and code are not', () => {
  const yml = ['models:', '  claude-1:', '    max_tokens: 100', '  default: gpt-3.5-turbo-0301', '# old: gpt-3.5-turbo-0301', 'name: gpt-3.5-turbo-0301-extra'].join('\n');
  const f = apiFindings([{ path: 'config/app.yaml', text: yml }], REG);
  assert.deepEqual(f.map((x) => [x.id, x.line]), [['anthropic-claude-1-3', 2], ['openai-gpt-3-5-turbo-0301', 4]]);
  assert.deepEqual(apiFindings([{ path: 'settings.toml', text: 'model = gpt-3.5-turbo-0301\n' }], REG).map((x) => x.line), [1]);
  assert.equal(fileRole('pyproject.toml'), 'manifest');
  assert.equal(fileRole('conf/llm.toml'), 'code');
  // in code an unquoted word is not a model id (a comment, a variable name)
  assert.equal(apiFindings([{ path: 'app.py', text: '# moved off claude-1\nx = 1\n' }], REG).length, 0);
  const data = makeData(REG, { endpoints: [], alternatives: [] });
  assert.deepEqual(scanText('deploy/values.yml', 'model: claude-instant-1\n', data, '2026-12-22').map((h) => h.id), ['anthropic-claude-instant-1-2']);
});
