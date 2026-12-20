// Row 5905: the remote MCP server (src/api/mcp.js) on scriptsold.com/mcp. ASSETS reads the real public/ files; the
// package lookups answer from a fake fetch, so no test touches the network. watch uses the local D1 stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcp } from '../src/api/mcp.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const ASSETS = {
  fetch: async (r) => {
    let p = new URL(r.url).pathname;
    if (p.endsWith('/')) p += 'index.html';
    const f = join(root, 'public', p);
    return existsSync(f) ? new Response(readFileSync(f)) : new Response('no', { status: 404 });
  },
};
const FAKE = {
  'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated' },
  'https://registry.npmjs.org/express/latest': { version: '5.1.0' },
  'https://endoflife.date/api/nodejs.json': [{ cycle: '14', eol: '2023-04-30', latest: '14.21.3' }, { cycle: '22', eol: '2027-04-30', latest: '22.12.0' }],
};
const fakeFetch = async (url) => (FAKE[url] ? new Response(JSON.stringify(FAKE[url])) : new Response('{}', { status: 404 }));

async function setup() {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.env.ASSETS = ASSETS;
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = (url, init) => (String(url).includes('amazonaws.com') ? sesFetch(url, init) : fakeFetch(String(url)));
  return t;
}
const post = (body) => new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) });
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
async function call(ctx, name, args) {
  const r = await mcp(ctx, post(rpc('tools/call', { name, arguments: args })));
  const j = await r.json();
  return j.result;
}

test('initialize, tools/list, notifications and GET', async () => {
  const { ctx } = await setup();
  const init = await (await mcp(ctx, post(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } })))).json();
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'scriptsold');
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
  const note = await mcp(ctx, post({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  assert.equal(note.status, 202);
  const list = await (await mcp(ctx, post(rpc('tools/list', {})))).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['api_status', 'get_replacement', 'rewrite_call', 'scan_dependencies', 'watch', 'scan_repository', 'scan_sbom']);
  // descriptions name no model and no data source. Row 6032: scan_repository names GitHub and GitLab, because those are
  // the addresses it takes; every other source word is still refused there.
  const all = JSON.stringify(list.result.tools.map((t) => (t.name === 'scan_repository' ? { ...t, description: t.description.replace(/github|gitlab/gi, 'HOST'), inputSchema: JSON.parse(JSON.stringify(t.inputSchema).replace(/github|gitlab/gi, 'HOST')) } : t)));
  assert.ok(!/claude|gpt|gemini|openai|anthropic|endoflife|osv\.dev|npmjs|pypi\.org|github/i.test(all), 'a tool description names a source');
  assert.match(list.result.tools.find((t) => t.name === 'rewrite_call').description, /Only the snippet you send is read/);
  assert.equal((await mcp(ctx, new Request('https://scriptsold.com/mcp'))).status, 405);
});

test('api_status: a Proxycurl call is Ended with the vendor notice; an unknown host is not listed', async () => {
  const { ctx } = await setup();
  const r = await call(ctx, 'api_status', { query: "fetch('https://nubela.co/proxycurl/api/v2/linkedin?url=' + u)" });
  const a = r.structuredContent.apis[0];
  assert.equal(a.id, 'proxycurl');
  assert.equal(a.status, 'ended');
  assert.match(a.vendor_notice, /^https:\/\//);
  assert.equal(a.endpoints[0].id, 'person_profile');
  const tw = await call(ctx, 'api_status', { query: 'https://api.twitter.com/1.1/search/tweets.json?q=x' });
  assert.ok(tw.structuredContent.listed);
  const no = await call(ctx, 'api_status', { query: 'https://api.stripe.com/v1/charges' });
  assert.equal(no.structuredContent.listed, false);
  assert.match(no.structuredContent.message, /not proof/);
  const byName = await call(ctx, 'api_status', { query: 'proxycurl' });
  assert.equal(byName.structuredContent.apis[0].id, 'proxycurl');
});

test('get_replacement lists options with effort and the fields each cannot fill', async () => {
  const { ctx } = await setup();
  const r = await call(ctx, 'get_replacement', { api: 'proxycurl' });
  const o = r.structuredContent.apis[0].options;
  assert.ok(o.some((x) => x.kind === 'foxapis'));
  assert.ok(o.every((x) => Array.isArray(x.cannot_fill)));
  assert.ok(o.some((x) => x.effort));
  assert.equal((await call(ctx, 'get_replacement', { api: 'not-a-thing' })).isError, true);
});

test('rewrite_call writes the replacement in the language asked, only for the snippet sent', async () => {
  const { ctx } = await setup();
  const code = "import requests\nr = requests.get('https://nubela.co/proxycurl/api/v2/linkedin', params={'url': u}, headers={'Authorization': 'Bearer ' + k})";
  const r = await call(ctx, 'rewrite_call', { code, language: 'py' });
  const f = r.structuredContent.found[0];
  assert.equal(f.id, 'proxycurl');
  assert.deepEqual(f.lines, [2]);
  assert.match(f.rewrites[0].code, /\/v1\/enrich_person/);
  assert.match(f.rewrites[0].new_call, /^POST https:\/\/api\.foxapis\.com\/v1\/enrich_person$/);
  const none = await call(ctx, 'rewrite_call', { code: 'console.log(1)' });
  assert.deepEqual(none.structuredContent.found, []);
});

test('scan_dependencies: an old package.json gives the end-of-life runtime and the deprecated package', async () => {
  const { ctx } = await setup();
  const text = JSON.stringify({ engines: { node: '14' }, dependencies: { request: '^2.88.0', express: '^4.17.1' } });
  const r = await call(ctx, 'scan_dependencies', { file_name: 'package.json', text });
  const s = r.structuredContent;
  assert.equal(s.kind, 'package.json');
  assert.ok(s.runtimes.some((x) => x.product === 'nodejs' && /end|eol|ended/i.test(JSON.stringify(x))));
  assert.ok(s.packages_flagged.some((p) => p.name === 'request' && p.deprecated));
  assert.ok(s.packages_flagged.some((p) => p.name === 'express' && p.behind_major));
  assert.equal((await call(ctx, 'scan_dependencies', { file_name: 'notes.txt', text: '# just a note' })).isError, true);
});

test('watch sends a confirmation through the same double opt-in path; unknown ids are refused', async () => {
  const t = await setup();
  const r = await call(t.ctx, 'watch', { email: 'dev@example.com', apis: ['proxycurl'] });
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.started, false);
  const row = await t.db.prepare("SELECT status FROM subscribers WHERE email = 'dev@example.com'").first();
  assert.equal(row.status, 'pending');
  const bad = await call(t.ctx, 'watch', { email: 'dev@example.com', apis: ['nope'] });
  assert.equal(bad.isError, true);
});

test('a batch is answered in one array; an unknown tool is a JSON-RPC error', async () => {
  const { ctx } = await setup();
  const out = await (await mcp(ctx, post([rpc('ping', {}, 1), rpc('tools/call', { name: 'nope', arguments: {} }, 2)]))).json();
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].result, {});
  assert.equal(out[1].error.code, -32602);
});

// Row 6042: scan_sbom, the SBOM sibling of scan_dependencies. CycloneDX and SPDX JSON, every component through the same checks.
test('scan_sbom: a CycloneDX SBOM gives the end-of-life runtime and the deprecated package, with the risk score', async () => {
  const { ctx } = await setup();
  const bom = { bomFormat: 'CycloneDX', specVersion: '1.5', version: 1, components: [
    { type: 'library', name: 'request', version: '2.88.2', purl: 'pkg:npm/request@2.88.2' },
    { type: 'library', name: 'express', version: '4.17.1', purl: 'pkg:npm/express@4.17.1' },
    { type: 'platform', name: 'node', version: '14.21.3', purl: 'pkg:generic/node@14.21.3' },
  ] };
  const r = await call(ctx, 'scan_sbom', { text: JSON.stringify(bom) });
  assert.equal(r.isError, undefined);
  const s = r.structuredContent;
  assert.deepEqual(s.sbom, { format: 'CycloneDX 1.5', components: 3 });
  assert.equal(s.kind, 'sbom');
  assert.ok(s.runtimes.some((x) => x.product === 'nodejs'));
  assert.ok(s.packages_flagged.some((p) => p.name === 'request' && p.deprecated));
  assert.ok(s.risk_score.score < 100);
});
test('scan_sbom: SPDX JSON is read; anything else is refused with a pointer to scan_dependencies', async () => {
  const { ctx } = await setup();
  const spdx = { spdxVersion: 'SPDX-2.3', packages: [{ name: 'request', versionInfo: '2.88.2', externalRefs: [{ referenceType: 'purl', referenceLocator: 'pkg:npm/request@2.88.2' }] }] };
  const r = await call(ctx, 'scan_sbom', { text: JSON.stringify(spdx), file_name: 'app.spdx.json' });
  assert.deepEqual(r.structuredContent.sbom, { format: 'SPDX-2.3', components: 1 });
  assert.ok(r.structuredContent.packages_flagged.some((p) => p.name === 'request' && p.deprecated));
  const bad = await call(ctx, 'scan_sbom', { text: JSON.stringify({ dependencies: { express: '4' } }) });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /scan_dependencies/);
  assert.equal((await call(ctx, 'scan_sbom', { text: '' })).isError, true);
});
