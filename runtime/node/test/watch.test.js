// A local test server answers Sunset + Deprecation + Link and a 410; each watcher must report exactly the metadata
// fields and nothing else. Run: node --test test/watch.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReporter, watchFetch, watchUndici } from '../index.js';
import { watchedFetch } from '../edge.js';

const SECRETS = ['BODYSECRET', 'querytoken123', 'userkey-abc', 's3cret-header', 'cookieval'];
const LINK = '<https://api.example.test/notice>; rel="sunset"';
const listen = (h) => new Promise((r) => { const s = createServer(h); s.listen(0, '127.0.0.1', () => r(s)); });

async function servers(fn) {
  const api = await listen((req, res) => {
    if (req.url.startsWith('/v1/users/')) res.writeHead(200, { sunset: 'Sat, 31 Jan 2026 23:59:59 GMT', deprecation: '@1767225599', link: LINK, 'x-secret': 's3cret-header', 'set-cookie': 'sid=cookieval' });
    else if (req.url.startsWith('/v0/old')) res.writeHead(410);
    else res.writeHead(200);
    res.end('{"data":"BODYSECRET"}');
  });
  const got = [];
  const col = await listen((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { got.push(JSON.parse(b)); res.writeHead(202); res.end(); }); });
  try { await fn(`http://127.0.0.1:${api.address().port}`, `http://127.0.0.1:${col.address().port}/runtime/api/v1/signals`, got); } finally { api.close(); col.close(); }
}
const run = async (get, base) => { for (const u of [`${base}/v1/users/12345/orders?token=querytoken123`, `${base}/v1/users/67890/orders`, `${base}/v0/old`, `${base}/v2/fine`]) await (await get(u)).text(); };
function check(bodies) {
  const raw = JSON.stringify(bodies);
  for (const s of SECRETS) assert.ok(!raw.includes(s), s);
  const sig = bodies.flatMap((b) => b.signals).sort((a, b) => a.path.localeCompare(b.path));
  for (const e of sig) assert.deepEqual(Object.keys(e).sort(), ['at', 'headers', 'host', 'method', 'n', 'path', 'status']);
  assert.deepEqual(sig.map((e) => [e.path, e.status, Object.keys(e.headers)]), [['/v0/old', 410, []], ['/v1/users/:id/orders', 200, ['sunset', 'deprecation', 'link']]]);
  console.log(raw);
}

test('fetch wrapper', () => servers(async (base, endpoint, got) => {
  const reporter = createReporter({ key: 'ssrk_test', endpoint, flushMs: 0 });
  const off = watchFetch({ reporter });
  try { await run((u) => fetch(u, { headers: { authorization: 'Bearer userkey-abc' } }), base); } finally { off(); }
  await reporter.flush();
  check(got);
}));

test('undici diagnostics channel', () => servers(async (base, endpoint, got) => {
  const reporter = createReporter({ key: 'ssrk_test', endpoint, flushMs: 0 });
  const off = await watchUndici({ reporter });
  try { await run((u) => fetch(u, { headers: { authorization: 'Bearer userkey-abc' } }), base); } finally { off(); }
  await reporter.flush();
  check(got);
}));

test('edge watched fetch', () => servers(async (base, endpoint, got) => {
  const waits = [];
  const f = watchedFetch(fetch, { key: 'ssrk_test', endpoint, waitUntil: (p) => waits.push(p) });
  await run((u) => f(u, { headers: { authorization: 'Bearer userkey-abc' } }), base);
  await Promise.all(waits);
  check(got);
}));
