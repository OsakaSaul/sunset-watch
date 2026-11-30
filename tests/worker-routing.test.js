import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { handle, makeCtx } from '../src/worker.js';
import { formLimiter } from '../src/lib/limits.js';
import { createLimiter } from '../src/lib/limits.js';
import { normalizeEmail } from '../src/lib/email-address.js';
import { parseCookies, readJson, sameOrigin } from '../src/lib/http.js';
import { makeTestCtx, req } from './helpers/ctx.js';
import { spyConsole } from './helpers/console-spy.js';

test('GET /api/health answers {ok:true}, no-store', async () => {
  const t = await makeTestCtx();
  const res = await handle(t.ctx, req('/api/health', { method: 'GET', origin: null }));
  assert.deepEqual([res.status, await res.json()], [200, { ok: true }]);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('an unknown /api path is a JSON 404, and a wrong method on a known path is too', async () => {
  const t = await makeTestCtx();
  for (const r of [req('/api/nothing', { method: 'GET', origin: null }), req('/api/subscribe', { method: 'GET', origin: null }), req('/api/me', { method: 'POST', body: {} })]) {
    const res = await handle(t.ctx, r);
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
  }
});

test('anything else goes to the static assets, and a missing asset is their 404', async () => {
  const t = await makeTestCtx();
  const calls = [];
  t.ctx.env.ASSETS = { fetch: async (r) => { calls.push(new URL(r.url).pathname); return new Response(r.url.endsWith('/x') ? 'gone' : 'page', { status: r.url.endsWith('/x') ? 404 : 200 }); } };
  assert.equal((await handle(t.ctx, req('/privacy', { method: 'GET', origin: null }))).status, 200);
  assert.equal((await handle(t.ctx, req('/x', { method: 'GET', origin: null }))).status, 404);
  assert.deepEqual(calls, ['/privacy', '/x']);
});

test('/u accepts GET and POST only', async () => {
  const t = await makeTestCtx();
  const res = await handle(t.ctx, req('/u/abc', { method: 'DELETE', body: {} }));
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, POST');
});

test('a failure answers a fixed message: nothing from the error, nothing logged', async () => {
  const spy = spyConsole();
  let res;
  try {
    const t = await makeTestCtx();
    t.ctx.db = { prepare: () => { throw new Error('SELECT secret FROM x WHERE email = dev@example.com'); } };
    res = await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie: `__Host-sw=${'A'.repeat(43)}` }));
  } finally {
    spy.restore();
  }
  assert.equal(res.status, 500);
  const text = await res.text();
  assert.ok(!/SELECT|secret|example\.com/.test(text));
  assert.match(text, /Something went wrong on our side/);
  assert.deepEqual(spy.lines, []);
});

test('the default export has fetch and scheduled, and makeCtx wires the bindings', async () => {
  assert.equal(typeof worker.fetch, 'function');
  assert.equal(typeof worker.scheduled, 'function');
  const waited = [];
  const ctx = makeCtx({ DB: 'db' }, { waitUntil: (p) => waited.push(p) });
  assert.equal(ctx.db, 'db');
  assert.equal(typeof ctx.now(), 'number');
  assert.equal(ctx.limiter, formLimiter);
  ctx.waitUntil(Promise.resolve(1));
  assert.equal(waited.length, 1);
});

test('sameOrigin: only an Origin equal to the request address passes', () => {
  const r = (origin) => new Request('https://watch.scriptsold.com/api/x', { method: 'POST', headers: origin ? { origin } : {} });
  assert.equal(sameOrigin(r('https://watch.scriptsold.com')), true);
  for (const o of ['https://watch.scriptsold.com.evil.example', 'http://watch.scriptsold.com', 'https://scriptsold.com', 'null', undefined]) assert.equal(sameOrigin(r(o)), false, String(o));
});

test('readJson refuses what is not a JSON object', async () => {
  const mk = (body, type = 'application/json') => new Request('https://x/', { method: 'POST', headers: { 'content-type': type }, body });
  assert.equal((await readJson(mk('[1]'))).response.status, 400);
  assert.equal((await readJson(mk('null'))).response.status, 400);
  assert.equal((await readJson(mk('"s"'))).response.status, 400);
  assert.equal((await readJson(mk('{}', 'text/plain'))).response.status, 415);
  assert.deepEqual((await readJson(mk('{"a":1}'))).value, { a: 1 });
});

test('parseCookies', () => {
  assert.deepEqual(parseCookies('a=1; b=2; __Host-sw=xyz'), { a: '1', b: '2', '__Host-sw': 'xyz' });
  assert.deepEqual(parseCookies(null), {});
});

test('limiter: counts per key inside the window, forgets after it, and stays small', () => {
  const l = createLimiter({ max: 2, windowMs: 1000 });
  assert.deepEqual([l.hit('a', 0), l.hit('a', 1), l.hit('a', 2), l.hit('b', 2)], [true, true, false, true]);
  assert.equal(l.hit('a', 1000), true, 'a new window');
  for (let i = 0; i < 6000; i += 1) l.hit(`k${i}`, 5000);
  l.hit('late', 7000);
  assert.ok(l.size() < 6100);
});

test('address checks accept ordinary addresses and refuse the dangerous ones', () => {
  assert.equal(normalizeEmail('  Dev@Example.COM '), 'dev@example.com');
  assert.equal(normalizeEmail('a.b+tag@sub.example.co.uk'), 'a.b+tag@sub.example.co.uk');
  for (const bad of ['', 'a@b', 'a@b.c', '@example.com', 'a@@example.com', 'a b@example.com', 'a@exa mple.com', 'a@example..com', 'a\r\nBcc: x@example.com@example.com', '<a@example.com>', 'a,b@example.com', 'a@example.com;b@example.com', `${'a'.repeat(65)}@example.com`, `a@${'b'.repeat(250)}.com`, null, 42, undefined]) {
    assert.equal(normalizeEmail(bad), null, String(bad).slice(0, 30));
  }
});
