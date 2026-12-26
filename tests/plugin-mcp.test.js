// Row 6823: the ChatGPT and Codex plugin address (src/api/plugin-mcp.js). ASSETS reads the real public/ files; package
// registries and support dates answer from a fake fetch, so no test touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../src/worker.js';
import { modelReplacement, packageOf, runtimeQuery, personLimiter } from '../src/api/plugin-mcp.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const reg = JSON.parse(readFileSync(join(root, 'public', 'registry.json'), 'utf8'));
let assetReads = 0;
const ASSETS = {
  fetch: async (r) => {
    assetReads += 1;
    const f = join(root, 'public', new URL(r.url).pathname);
    return existsSync(f) ? new Response(readFileSync(f)) : new Response('no', { status: 404 });
  },
};
const FAKE = {
  'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated, see https://github.com/request/request/issues/3142' },
  'https://registry.npmjs.org/express/latest': { version: '5.1.0' },
  'https://endoflife.date/api/nodejs.json': [
    { cycle: '24', releaseDate: '2025-05-06', eol: '2028-04-30', lts: '2025-10-28', latest: '24.9.0' },
    { cycle: '22', releaseDate: '2024-04-24', eol: '2027-04-30', lts: '2024-10-29', latest: '22.20.0' },
    { cycle: '18', releaseDate: '2022-04-19', eol: '2025-04-30', lts: '2022-10-25', latest: '18.20.8' },
  ],
};
let reads = 0;
async function setup(env = {}) {
  const t = await makeTestCtx({ registry: REGISTRY });
  Object.assign(t.ctx.env, { ASSETS, ...env });
  reads = 0;
  t.ctx.fetch = async (url) => { reads += 1; return FAKE[url] ? new Response(JSON.stringify(FAKE[url])) : new Response('{}', { status: 404 }); };
  t.ctx.now = () => Date.parse('2026-12-26T05:00:00Z');
  return t.ctx;
}
const post = (body, ip = '203.0.113.20') => new Request('https://isitdead.scriptsold.com/mcp/plugin', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
const rpc = async (ctx, method, params, ip) => (await handle(ctx, post({ jsonrpc: '2.0', id: 1, method, params }, ip))).json();
const call = async (ctx, name, args, meta, ip) => (await rpc(ctx, 'tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) }, ip)).result;
const one = async (ctx, item) => (await call(ctx, 'check_before_use', { items: [item] })).structuredContent.results[0];

test('three read-only tools, every hint set, nothing about plans, prices, keys to buy or our own products', async () => {
  const ctx = await setup();
  const { tools } = (await rpc(ctx, 'tools/list', {})).result;
  assert.deepEqual(tools.map((t) => t.name), ['check_before_use', 'check_file', 'ending_soon']);
  for (const t of tools) for (const h of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[h], 'boolean', `${t.name} ${h}`);
  const init = (await rpc(ctx, 'initialize', { protocolVersion: '2025-06-18' })).result;
  assert.doesNotMatch(JSON.stringify({ tools, init }), /pric(e|ing)|trial|upgrade to|subscri|\bPro\b|foxapis/i);
});

test('an ended API: date, notice, replacements, and never our own product among them', async () => {
  const ctx = await setup();
  for (const q of ['proxycurl', 'https://nubela.co/proxycurl/api/v2/linkedin', 'npm:proxycurl']) {
    const r = await one(ctx, q);
    assert.equal(r.verdict, 'DEAD', q);
    assert.equal(r.date, '2025-07-04');
    assert.match(r.owner_notice, /^https:\/\//);
    assert.doesNotMatch(JSON.stringify(r), /foxapis/i);
  }
});

test('no answer for any listed entry names our own product or an underbar key as a sentence', async () => {
  const ctx = await setup();
  const names = reg.apis.filter((a) => !a.retirement).map((a) => a.name);
  for (let i = 0; i < names.length; i += 20) {
    const r = (await call(ctx, 'check_before_use', { items: names.slice(i, i + 20) }, { 'openai/subject': `sweep-person-${i}` })).structuredContent;
    assert.doesNotMatch(JSON.stringify(r.results.map((x) => x.use_instead)), /foxapis/i);
    for (const x of r.results) assert.notEqual(x.verdict, 'NOT LISTED', x.asked);
  }
});

test('a model that is ending carries its date; a replacement that is itself ending is followed to one that is not', async () => {
  const ctx = await setup();
  const r = await one(ctx, 'gpt-4o');
  assert.equal(r.verdict, 'ENDING');
  assert.equal(r.date, reg.apis.find((a) => a.id === 'openai-gpt-4o').date);
  const old = await one(ctx, 'code-cushman-001');
  assert.equal(old.verdict, 'DEAD');
  assert.ok(!old.use_instead.some((x) => x.name === 'gpt-4o'));
  assert.match(old.replacement_note, /gpt-4o/);
  const listed = new Set(reg.apis.filter((a) => a.retirement).flatMap((a) => a.retirement.ids || []));
  for (const a of reg.apis.filter((x) => x.retirement)) for (const id of modelReplacement(a, reg, '2026-12-26')?.use || []) assert.ok(!listed.has(id), `${a.id} -> ${id}`);
});

test('a name that only resembles an entry gets no verdict from it', async () => {
  const ctx = await setup();
  for (const q of ['Google', 'Facebook', 'gpt-4', 'Azure', 'OpenAI']) {
    const r = await one(ctx, q);
    if (r.verdict === 'NOT LISTED') assert.match(r.what_happened, /not proof/);
    else assert.ok(reg.apis.some((a) => [a.id, a.name, ...(a.aliases || []), ...(a.retirement?.ids || [])].map((x) => x.toLowerCase()).includes(q.toLowerCase())), q);
  }
  assert.ok((await one(ctx, 'Google')).similar_entries.length > 0);
});

test('packages and runtimes: deprecated, in use, no such package, out of support, registry down', async () => {
  const ctx = await setup();
  assert.equal((await one(ctx, 'npm:request')).verdict, 'DEPRECATED');
  assert.equal((await one(ctx, 'npm install express')).verdict, 'IN USE');
  assert.equal((await one(ctx, 'npm:no-such-package-xyz')).verdict, 'NOT FOUND');
  const node = await one(ctx, 'Node.js 18');
  assert.equal(node.verdict, 'DEAD');
  assert.equal(node.date, '2025-04-30');
  assert.deepEqual(node.use_instead.map((x) => x.name), ['Node.js 24']);
  assert.equal((await one(ctx, 'node 22')).verdict, 'ENDING');
  ctx.fetch = async () => new Response('busy', { status: 503 });
  assert.equal((await one(ctx, 'npm:express')).verdict, 'NOT CHECKED');
});

test('packageOf and runtimeQuery read the usual forms and leave the rest alone', () => {
  assert.deepEqual(packageOf('npm install @scope/x@^2.1.0'), { eco: 'npm', name: '@scope/x', version: '2.1.0' });
  assert.deepEqual(packageOf('pip install boto==2.49.0'), { eco: 'pypi', name: 'boto', version: '2.49.0' });
  assert.equal(packageOf('stripe'), null);
  assert.deepEqual(runtimeQuery('Python 3.9'), { product: 'python', version: '3.9' });
  assert.equal(runtimeQuery('gpt-4'), null);
});

test('check_file: code gives lines; a dependency file gives its runtime, deprecated and listed packages', async () => {
  const ctx = await setup();
  const code = (await call(ctx, 'check_file', { file_name: 'app.js', text: "const a = 1;\nfetch('https://nubela.co/proxycurl/api/v2/linkedin?url=' + u);\nconst model = 'gpt-4o';\n" })).structuredContent;
  assert.deepEqual(code.findings.map((f) => [f.verdict, f.lines]), [['DEAD', [2]], ['ENDING', [3]]]);
  const deps = (await call(ctx, 'check_file', { file_name: 'package.json', text: JSON.stringify({ engines: { node: '18' }, dependencies: { request: '2.88.2', express: '5.1.0', 'aws-sdk': '2.1.0' } }, null, 2) })).structuredContent;
  const by = Object.fromEntries(deps.findings.map((f) => [f.name, f]));
  assert.equal(by['Node.js 18'].verdict, 'DEAD');
  assert.equal(by['request 2.88.2 (npm)'].verdict, 'DEPRECATED');
  assert.ok(deps.findings.some((f) => /AWS SDK/i.test(f.name) && f.lines.length === 1));
  assert.ok(!deps.findings.some((f) => /express/.test(f.name)));
  const clean = (await call(ctx, 'check_file', { file_name: 'a.py', text: 'print(1)' })).structuredContent;
  assert.equal(clean.findings.length, 0);
  assert.match(clean.message, /not proof/);
  assert.equal((await call(ctx, 'check_file', { file_name: 'a.js', text: 'x'.repeat(100_001) })).isError, true);
});

test('one call stays inside the 50 outside reads of the plan, the list itself included', async () => {
  const ctx = await setup();
  const deps = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`pkg-${i}`, '1.0.0']));
  assetReads = 0;
  await call(ctx, 'check_file', { file_name: 'package.json', text: JSON.stringify({ engines: { node: '18' }, dependencies: deps }) });
  assert.ok(reads + assetReads <= 50, `${reads} + ${assetReads}`);
  reads = 0;
  const r = (await call(ctx, 'check_before_use', { items: Array.from({ length: 30 }, (_, i) => `npm:p${i}@1.0.0`) })).structuredContent;
  assert.equal(r.results.length, 20);
  assert.ok(reads <= 48, String(reads));
});

test('ending_soon: only future dates in the window, one vendor when asked', async () => {
  const ctx = await setup();
  const r = (await call(ctx, 'ending_soon', { days: 60, vendor: 'openai' })).structuredContent;
  assert.ok(r.count > 0);
  for (const i of r.items) { assert.ok(i.date > '2026-12-26' && i.date <= r.until); assert.match(i.name, /openai/i); }
});

test('people behind one address are counted apart; one person stops at the limit without stopping the others', async () => {
  const ctx = await setup();
  const ip = '203.0.113.99';
  const a = { 'openai/subject': 'person-aaaaaaaa' };
  for (let i = 0; i < 200; i += 1) personLimiter.hit(a['openai/subject'], ctx.now());
  const stopped = await call(ctx, 'ending_soon', {}, a, ip);
  assert.equal(stopped.isError, true);
  const other = await call(ctx, 'ending_soon', {}, { 'openai/subject': 'person-bbbbbbbb' }, ip);
  assert.ok(!other.isError);
});

test('the domain proof: 404 until set, then the text; the old address still has its own three tools', async () => {
  const req = () => new Request('https://isitdead.scriptsold.com/.well-known/openai-apps-challenge');
  assert.equal((await handle(await setup(), req())).status, 404);
  const r = await handle(await setup({ OPENAI_APPS_CHALLENGE: 'abc123' }), req());
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'abc123');
  const old = await (await handle(await setup(), new Request('https://isitdead.scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }))).json();
  assert.equal(old.result.tools[0].name, 'is_api_dead');
});

test('a name that only resembles an entry comes with what happened to that entry', async () => {
  const r = await one(await setup(), 'Amazon Pinpoint');
  assert.equal(r.verdict, 'NOT LISTED');
  assert.match(r.similar_entries[0].what_happened, /push, OTP and phone-validate APIs are not affected/);
  assert.match(r.similar_entries[0].owner_notice, /^https:/);
});

test('the plugin page: its own words, no price, no checkout, and the front page links to it', async () => {
  const page = await handle(await setup(), new Request('https://isitdead.scriptsold.com/plugin'));
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /What a watched project adds/);
  assert.ok(!/\$\s?\d|stripe|checkout/i.test(html));
  assert.match(await (await handle(await setup(), new Request('https://isitdead.scriptsold.com/'))).text(), /href="\/plugin"/);
});

test('the upload package passes its own checks and its icon is square', async () => {
  const { problems, readPackage } = await import('../scripts/build-chatgpt-plugin.mjs');
  const { files, plugin, mcp } = readPackage();
  assert.deepEqual(problems(plugin, mcp, files), []);
  assert.equal(mcp.mcpServers[plugin.name].url, 'https://isitdead.scriptsold.com/mcp/plugin');
  const png = readFileSync(new URL('../docs/plugin/plugin/assets/scriptsold-icon-256.png', import.meta.url));
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
});

test('the paths the Worker must answer itself are on the run_worker_first list', () => {
  const line = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').split('\n').find((l) => l.startsWith('run_worker_first'));
  for (const p of ['"/plugin"', '"/.well-known/openai-apps-challenge"', '"/mcp/*"']) assert.ok(line.includes(p), p);
});

test('the privacy page says what the plugin keeps, for how long, and what is not done with it (row 6868)', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
  const part = html.slice(html.indexOf('id="plugin"'), html.indexOf('id="analytics"'));
  for (const said of [/not kept/, /one day/, /one hour/, /up to 7 days/, /about a month/, /no advertising, no sale, no profile of you, and no training/]) assert.match(part, said);
  const code = readFileSync(new URL('../src/api/plugin-mcp.js', import.meta.url), 'utf8');
  assert.ok(!/console\.|ctx\.db|waitUntil/.test(code), 'the plugin code must log and store nothing; if that changes, the page must say so');
  assert.match(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8'), /^OPENAI_APPS_CHALLENGE = "\S+"/m);
});
