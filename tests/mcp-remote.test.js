// Row 5905: the remote MCP server (src/api/mcp.js) on scriptsold.com/mcp. ASSETS reads the real public/ files; the
// package lookups answer from a fake fetch, so no test touches the network. watch uses the local D1 stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcp, cleanVendorDomain, vendorLookupLimiter } from '../src/api/mcp.js';
import { VENDOR_API } from '../src/lib/vendor-risk.js';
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
  assert.deepEqual(list.result.tools.map((t) => t.name), ['api_status', 'get_replacement', 'rewrite_call', 'scan_dependencies', 'watch', 'scan_repository', 'scan_sbom', 'vendor_health', 'price_changes', 'forecast', 'upgrade_impact']);   // price_changes: row 6259
  // descriptions name no model and no data source. Row 6032: scan_repository names GitHub and GitLab, because those are
  // the addresses it takes; every other source word is still refused there.
  const all = JSON.stringify(list.result.tools.map((t) => (t.name === 'scan_repository' || t.name === 'forecast' || t.name === 'upgrade_impact' ? { ...t, description: t.description.replace(/github|gitlab/gi, 'HOST'), inputSchema: JSON.parse(JSON.stringify(t.inputSchema).replace(/github|gitlab/gi, 'HOST')) } : t)));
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

// Row 6067: forecast (Prescience): the ended runtime dies for sure, the deprecated package is likely or safe, in lanes.
test('forecast: a package.json gives the lanes, sorted by what breaks first, with the method', async () => {
  const { ctx } = await setup();
  const text = JSON.stringify({ engines: { node: '14' }, dependencies: { request: '^2.88.0', express: '^4.17.1' } });
  const s = (await call(ctx, 'forecast', { file_name: 'package.json', text })).structuredContent;
  assert.equal(s.kind, 'package.json');
  assert.ok(s.dies_for_sure.some((x) => x.kind === 'runtime' && x.chance.m6 === 1), JSON.stringify(s.dies_for_sure));
  const req = [...s.likely, ...s.safe_for_now].find((x) => x.name === 'request');
  assert.ok(req && req.reasons.length && req.chance.m24 > 0 && req.chance.m24 < 1);
  assert.match(s.method, /6, 12 and 24 months/);
  assert.match(s.project.text, /in 6 months/);
  assert.equal((await call(ctx, 'forecast', {})).isError, true);
  assert.equal((await call(ctx, 'forecast', { repo: 'not a repo' })).isError, true);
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

// Row 6047: vendor_health. A fresh stored lookup answers with no call; a miss makes one lookup (source mcp) inside its own
// daily cap; a domain is cut to the registered domain; no data-source names in the answer.
test('vendor_health: answers from the weekly cache, looks up a miss once, keeps its own daily cap', async () => {
  vendorLookupLimiter.reset?.();
  const t = await setup();
  const { ctx } = t;
  ctx.env.FOXAPIS_INTERNAL_KEY = 'internal-test-key';
  const calls = [];
  const inner = ctx.fetch;
  ctx.fetch = async (url, init) => {
    if (String(url) === VENDOR_API) {
      const d = JSON.parse(init.body).domain;
      calls.push(d);
      const n = d === 'shaky.example' ? 2 : 0;
      return new Response(JSON.stringify({ summary: 's', warning_signs: n, checks_run: 4, credits_charged: 10, signals: Array.from({ length: n }, (_, i) => ({ type: i ? 'executive_departure' : 'layoff_notice', date: `2026-11-0${i + 1}`, source_url: `https://records.example/${i}`, sentence: 'A WARN notice' })) }), { status: 200, headers: { 'x-credits-charged': '10' } });
    }
    if (String(url).startsWith('https://rdap.org/')) return new Response(JSON.stringify({ events: [{ eventAction: 'expiration', eventDate: '2031-01-01T00:00:00Z' }] }));
    return inner(url, init);
  };
  assert.equal(cleanVendorDomain('https://API.Stripe.com/v1/charges'), 'stripe.com');
  assert.equal(cleanVendorDomain('www.example.co.uk'), 'example.co.uk');
  assert.equal(cleanVendorDomain('not a domain'), null);
  assert.equal((await call(ctx, 'vendor_health', { domain: '' })).isError, true);

  const fine = (await call(ctx, 'vendor_health', { domain: 'https://api.stripe.com/v1' })).structuredContent;
  assert.deepEqual([fine.domain, fine.vendor, fine.tier, fine.label, fine.warning_signs], ['stripe.com', 'Stripe', 'healthy', 'Healthy', 0]);
  const shaky = (await call(ctx, 'vendor_health', { domain: 'shaky.example' })).structuredContent;
  assert.deepEqual([shaky.tier, shaky.warning_signs, shaky.signals.length], ['at_risk', 2, 2]);
  assert.equal(shaky.signals[1].record, 'https://records.example/0');
  assert.match(shaky.note, /Signals, not an announcement/);
  assert.doesNotMatch(JSON.stringify(shaky), /WARN|SEC|Form D|8-K/);
  assert.deepEqual(calls, ['stripe.com', 'shaky.example']);
  // asked again inside the week: no new lookup
  await call(ctx, 'vendor_health', { domain: 'stripe.com' });
  assert.deepEqual(calls, ['stripe.com', 'shaky.example'], 'the 7-day cache answers');
  assert.deepEqual(t.db.rows("SELECT source, count(*) AS n FROM vendor_risk_calls GROUP BY source"), [{ source: 'mcp', n: 2 }]);
  // the daily cap for new lookups: an unknown vendor then answers "not checked" with a note, and nothing is called
  ctx.env.VENDOR_HEALTH_MCP_DAILY_MAX = '2';
  const capped = (await call(ctx, 'vendor_health', { domain: 'new.example' })).structuredContent;
  assert.equal(capped.tier, 'unknown');
  assert.match(capped.note, /budget of new lookups is spent/);
  assert.equal(calls.length, 2);
});

