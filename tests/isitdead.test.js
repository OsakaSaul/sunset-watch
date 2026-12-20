// Row 6011: isitdead.scriptsold.com (src/api/isitdead.js). ASSETS reads the real public/ files; package registries
// answer from a fake fetch, so no test touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, upcoming, isItDead, packageQuery, matchEntries } from '../src/api/isitdead.js';
import { handle } from '../src/worker.js';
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
  'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated, see https://github.com/request/request/issues/3142' },
  'https://registry.npmjs.org/express/latest': { version: '5.1.0' },
};
const fakeFetch = async (url) => (FAKE[url] ? new Response(JSON.stringify(FAKE[url])) : new Response('{}', { status: 404 }));
const reg = JSON.parse(readFileSync(join(root, 'public', 'registry.json'), 'utf8'));

async function setup(nowIso = '2026-12-20T05:00:00Z') {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.env.ASSETS = ASSETS;
  t.ctx.fetch = (url) => fakeFetch(String(url));
  t.ctx.now = () => Date.parse(nowIso);
  return t.ctx;
}
const get = (path) => new Request(`https://isitdead.scriptsold.com${path}`, { headers: { 'cf-connecting-ip': '203.0.113.7' } });
const rpc = (method, params) => new Request('https://isitdead.scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.8' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });

test('proxycurl is DEAD with its date, the vendor notice and replacements', async () => {
  const ctx = await setup();
  const r = await check(ctx, 'proxycurl');
  assert.equal(r.verdict, 'DEAD');
  assert.equal(r.date, '2025-07-04');
  assert.match(r.headline, /^DEAD since 2025-07-04$/);
  assert.match(r.source, /^https:\/\//);
  assert.ok(r.replacements.length >= 1);
  assert.equal(r.watch, null);
});

test('gpt-4o is RETIRING ON its date with the new model id, and only the exact model is the answer', async () => {
  const ctx = await setup();
  const r = await check(ctx, 'gpt-4o');
  const entry = reg.apis.find((a) => a.id === 'openai-gpt-4o');
  assert.equal(r.id, 'openai-gpt-4o');
  assert.equal(r.verdict, 'RETIRING');
  assert.equal(r.headline, `RETIRING ON ${entry.date}`);
  assert.deepEqual(r.replacements.map((x) => x.name), entry.retirement.replacement);
  assert.match(r.watch, /#watch=openai-gpt-4o$/);
  assert.equal(r.also_matched.length, 0);
});

test('a scheduled date that has passed reads DEAD', async () => {
  const entry = reg.apis.find((a) => a.id === 'openai-gpt-4o');
  const ctx = await setup(`${entry.date}T12:00:00Z`);
  assert.equal((await check(ctx, 'gpt-4o')).verdict, 'DEAD');
});

test('packages: npm deprecation is DEPRECATED with the maintainer message; a live package and an unknown name are ALIVE', async () => {
  const ctx = await setup();
  const dep = await check(ctx, 'npm:request');
  assert.equal(dep.verdict, 'DEPRECATED');
  assert.match(dep.summary, /request has been deprecated/);
  const ok = await check(ctx, 'express');
  assert.equal(ok.verdict, 'ALIVE');
  assert.match(ok.summary, /latest 5\.1\.0/);
  const unknown = await check(ctx, 'Totally Unknown Service 123');
  assert.equal(unknown.verdict, 'ALIVE');
  assert.equal(unknown.headline, 'ALIVE AS FAR AS WE KNOW');
  assert.match(unknown.summary, /not proof it works/);
});

test('same input, same answer', async () => {
  const ctx = await setup();
  const strip = ({ query, ...rest }) => rest;
  assert.deepEqual(strip(await check(ctx, '  Proxycurl ')), strip(await check(ctx, 'proxycurl')));
  assert.equal((await check(ctx, '')).ok, false);
});

test('packageQuery reads npm:/pypi:/install forms and leaves hosts alone', () => {
  assert.deepEqual(packageQuery('pip install requests'), { eco: 'pypi', name: 'requests' });
  assert.deepEqual(packageQuery('npm install @scope/x'), { eco: 'npm', name: '@scope/x' });
  assert.equal(packageQuery('api.example.com'), null);
  assert.equal(packageQuery('two words'), null);
});

test('matchEntries prefers exact names over partial matches', () => {
  assert.deepEqual(matchEntries('gpt-4o-mini', reg).map((a) => a.id), ['openai-gpt-4o-mini']);
});

test('upcoming retirements are scheduled, in the window, soonest first, filterable by vendor', async () => {
  const ctx = await setup();
  const items = await upcoming(ctx, { days: 90 });
  assert.ok(items.length > 0);
  for (const it of items) assert.ok(it.date >= '2026-12-20' && it.date <= '2027-03-20');
  assert.deepEqual(items.map((i) => i.date), [...items.map((i) => i.date)].sort());
  const oa = await upcoming(ctx, { days: 90, vendor: 'openai' });
  assert.ok(oa.length && oa.every((i) => /openai/i.test(i.name)));
});

test('MCP: tools/list has the three tools; is_api_dead answers proxycurl and gpt-4o', async () => {
  const ctx = await setup();
  const list = await (await isItDead(ctx, rpc('tools/list', {}))).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['is_api_dead', 'list_upcoming_retirements', 'suggest_replacement']);
  const init = await (await isItDead(ctx, rpc('initialize', { protocolVersion: '2025-06-18' }))).json();
  assert.equal(init.result.serverInfo.name, 'isitdead');
  for (const [q, v] of [['proxycurl', 'DEAD'], ['gpt-4o', 'RETIRING']]) {
    const j = await (await isItDead(ctx, rpc('tools/call', { name: 'is_api_dead', arguments: { query: q } }))).json();
    assert.equal(j.result.structuredContent.verdict, v);
  }
  const s = await (await isItDead(ctx, rpc('tools/call', { name: 'suggest_replacement', arguments: { query: 'gpt-4o' } }))).json();
  assert.ok(s.result.structuredContent.replacements.length);
});

test('page: verdict rendered, input escaped, robots and 404s; the host is routed by the Worker', async () => {
  const ctx = await setup();
  const html = await (await handle(ctx, get('/?q=proxycurl'))).text();
  assert.match(html, /DEAD since 2025-07-04/);
  assert.match(html, /scriptsold\.com\/scan\//);
  const xss = await (await isItDead(ctx, get('/?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E'))).text();
  assert.doesNotMatch(xss, /<script>alert/);
  assert.match(await (await isItDead(ctx, get('/robots.txt'))).text(), /Disallow: \//);
  assert.equal((await isItDead(ctx, get('/graveyard/'))).status, 404);
  const j = await (await isItDead(ctx, get('/api/check?q=gpt-4o'))).json();
  assert.equal(j.verdict, 'RETIRING');
  // other hosts still get their own assets for "/"
  const home = await handle(ctx, new Request('https://watch.scriptsold.com/'));
  assert.equal(home.status, 200);
  assert.doesNotMatch(await home.text(), /Is this API dead\?<\/h1>/);
});
