// Row 6010: Scriptsold Runtime Watch. The watchers (runtime/node, runtime/node/edge.js) against a local test server that
// answers Sunset + Deprecation + Link and a 410: each reports exactly the metadata fields, nothing else. Then the server:
// the runtime key, the report, the Vercel drain and the webhook receiver, "Seen in your live traffic", the held
// candidate queue, the weekly watch email, and the Fix-it hand-off staying off unless both keys are on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { handle } from '../src/worker.js';
import { runTick } from '../src/jobs/tick.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';
import { templatePath, signalsOf, deprecationDate, sunsetDate, linkRels, entriesFromAnyJson, entriesFromText } from '../src/lib/runtime-signals.js';
import { recordSignals } from '../src/api/runtime.js';
import { runtimeFixit } from '../src/api/fixit.js';
import * as watcher from '../runtime/node/index.js';
import { watchedFetch } from '../runtime/node/edge.js';

const SITE = 'https://scriptsold.com';
const SECRETS = ['BODYSECRET', 'querytoken123', 'userkey-abc', 's3cret-header', 'cookieval'];
const SUNSET = 'Sat, 31 Jan 2026 23:59:59 GMT';
const LINK = '<https://api.example.test/notice>; rel="sunset"';
const ENTRY_KEYS = ['at', 'headers', 'host', 'method', 'n', 'path', 'status'];

function listen(handler) {
  return new Promise((resolve) => { const s = createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)); });
}
const apiHandler = (req, res) => {
  if (req.url.startsWith('/v1/users/')) res.writeHead(200, { sunset: SUNSET, deprecation: '@1767225599', link: LINK, 'x-secret': 's3cret-header', 'set-cookie': 'sid=cookieval' });
  else if (req.url.startsWith('/v0/old')) res.writeHead(410);
  else res.writeHead(200);
  res.end('{"data":"BODYSECRET"}');
};

async function withServers(fn) {
  const api = await listen(apiHandler);
  const got = [];
  const col = await listen((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { got.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(202); res.end(); }); });
  try {
    await fn({ base: `http://127.0.0.1:${api.address().port}`, endpoint: `http://127.0.0.1:${col.address().port}/runtime/api/v1/signals`, got });
  } finally { api.close(); col.close(); }
}

const calls = async (get, base) => {
  for (const u of [`${base}/v1/users/12345/orders?token=querytoken123`, `${base}/v1/users/67890/orders?token=querytoken123`, `${base}/v0/old`, `${base}/v2/fine`]) {
    const r = await get(u);
    if (r && typeof r.text === 'function') await r.text();
  }
};

function checkPayload(got) {
  assert.equal(got.length, 1, 'one report');
  assert.equal(got[0].auth, 'Bearer ssrk_test');
  const raw = JSON.stringify(got[0].body);
  for (const s of SECRETS) assert.ok(!raw.includes(s), `nothing of ${s} is sent`);
  assert.deepEqual(Object.keys(got[0].body).sort(), ['signals', 'v']);
  const sig = [...got[0].body.signals].sort((a, b) => a.path.localeCompare(b.path));
  assert.equal(sig.length, 2);
  for (const e of sig) assert.deepEqual(Object.keys(e).sort(), ENTRY_KEYS);
  const [gone, users] = sig;
  assert.deepEqual([gone.path, gone.status, gone.headers, gone.method], ['/v0/old', 410, {}, 'GET']);
  assert.deepEqual([users.path, users.status, users.n, users.host], ['/v1/users/:id/orders', 200, 2, '127.0.0.1']);
  assert.deepEqual(users.headers, { sunset: SUNSET, deprecation: '@1767225599', link: LINK });
  return raw;
}

test('runtime signals: path templates, header dates, Link rels, 410, Warning 299, Shopify; nothing else read', () => {
  assert.equal(templatePath('/v1/users/12345/orders?token=abc#x'), '/v1/users/:id/orders');
  assert.equal(templatePath('/repos/a/b/commits/3f2a9c0e1b7d4e5f6a7b8c9d'), '/repos/a/b/commits/:id');
  assert.equal(templatePath('/u/jane@example.com/x'), '/u/:id/x');
  assert.equal(templatePath('/v2/items/550e8400-e29b-41d4-a716-446655440000'), '/v2/items/:id');
  assert.equal(templatePath('/v1/charges'), '/v1/charges');
  assert.equal(sunsetDate(SUNSET), '2026-01-31');
  assert.equal(deprecationDate('@1767225599'), '2025-12-31');
  assert.equal(deprecationDate('true'), null);
  assert.deepEqual(linkRels('<https://a.test/n>; rel="sunset", <https://a.test/d>; rel="deprecation", <https://a.test/next>; rel="next"'), [{ rel: 'sunset', url: 'https://a.test/n' }, { rel: 'deprecation', url: 'https://a.test/d' }]);
  const s = signalsOf({ host: 'API.Example.com:443', path: '/v1/x/123?k=SECRET', method: 'post', status: 200, n: 3, body: 'SECRET', headers: { Sunset: SUNSET, Deprecation: '@1767225599', Link: LINK, Authorization: 'SECRET', Warning: '299 - "extensions/v1beta1 Ingress is deprecated in v1.14+, unavailable in v1.22+"', 'X-Shopify-API-Deprecated-Reason': 'https://shopify.dev/changelog/x' } });
  assert.deepEqual(s.map((x) => [x.kind, x.host, x.path, x.method, x.n, x.date]), [
    ['sunset', 'api.example.com', '/v1/x/:id', 'POST', 3, '2026-01-31'],
    ['deprecation', 'api.example.com', '/v1/x/:id', 'POST', 3, '2025-12-31'],
    ['link', 'api.example.com', '/v1/x/:id', 'POST', 3, null],
    ['warning', 'api.example.com', '/v1/x/:id', 'POST', 3, null],
    ['vendor', 'api.example.com', '/v1/x/:id', 'POST', 3, null],
  ]);
  assert.ok(!JSON.stringify(s).includes('SECRET'));
  assert.deepEqual(signalsOf({ url: 'https://api.example.com/old?x=1', status: 410 }).map((x) => [x.kind, x.path]), [['gone', '/old']]);
  assert.deepEqual(signalsOf({ host: 'api.example.com', path: '/', status: 200, headers: { warning: '199 - "misc"', link: '<x>; rel="next"' } }), []);
  assert.deepEqual(signalsOf({ host: 'not a host', path: '/', status: 410 }), []);
});

test('runtime signals: watcher log lines and service JSON (Vercel drain, Sentry or Datadog style) are read', () => {
  const line = `info scriptsold-runtime {"host":"api.example.com","path":"/v1/a","method":"GET","status":410,"headers":{},"at":"x","n":2} done`;
  assert.equal(entriesFromText(line).length, 1);
  const sentryish = { event: { breadcrumbs: [{ category: 'http', data: { url: 'https://api.example.com/v1/old?k=1', method: 'GET', status_code: 200, response_headers: { Sunset: SUNSET } } }] }, message: `x ${line}` };
  const e = entriesFromAnyJson(sentryish);
  assert.equal(e.length, 2);
});

test('runtime watcher (Node fetch wrapper): exactly the metadata fields, nothing else', async () => {
  await withServers(async ({ base, endpoint, got }) => {
    const reporter = watcher.createReporter({ key: 'ssrk_test', endpoint, flushMs: 0 });
    const unwatch = watcher.watchFetch({ reporter });
    try {
      await calls((u) => fetch(u, { headers: { authorization: 'Bearer userkey-abc', cookie: 'c=cookieval' } }), base);
    } finally { unwatch(); }
    await reporter.flush();
    console.log('fetch payload:', checkPayload(got));
  });
});

test('runtime watcher (undici diagnostics channel, which Node fetch uses): same fields', async () => {
  await withServers(async ({ base, endpoint, got }) => {
    const reporter = watcher.createReporter({ key: 'ssrk_test', endpoint, flushMs: 0 });
    const off = await watcher.watchUndici({ reporter });
    try { await calls((u) => fetch(u, { headers: { authorization: 'Bearer userkey-abc' } }), base); } finally { off(); }
    await reporter.flush();
    console.log('undici payload:', checkPayload(got));
  });
});

test('runtime watcher (axios interceptor, a minimal axios stand-in): same fields; errors with a response are read', async () => {
  await withServers(async ({ base, endpoint, got }) => {
    const handlers = [];
    const axios = {
      interceptors: { response: { use: (ok, bad) => { handlers.push([ok, bad]); return handlers.length - 1; } } },
      async get(url, config = {}) {
        const r = await fetch(url, { headers: config.headers });
        const headers = Object.fromEntries([...r.headers.entries()]);
        const resp = { status: r.status, headers, data: await r.text(), config: { url, method: 'get', headers: config.headers } };
        if (r.status >= 400) { const err = Object.assign(new Error('failed'), { response: resp }); await handlers[0][1](err).catch(() => {}); return resp; }
        return handlers[0][0](resp);
      },
    };
    const { id, reporter } = watcher.watchAxios(axios, { key: 'ssrk_test', endpoint, flushMs: 0 });
    assert.equal(id, 0);
    await calls((u) => axios.get(u, { headers: { authorization: 'Bearer userkey-abc' } }), base);
    await reporter.flush();
    console.log('axios payload:', checkPayload(got));
  });
});

test('runtime watcher (edge fetch, Cloudflare/Vercel Edge): sends the first sighting through waitUntil', async () => {
  await withServers(async ({ base, endpoint, got }) => {
    const waits = [];
    const f = watchedFetch(fetch, { key: 'ssrk_test', endpoint, waitUntil: (p) => waits.push(p) });
    await calls((u) => f(u, { headers: { authorization: 'Bearer userkey-abc' } }), base);
    await Promise.all(waits);
    // Edge sends at once: two reports (the users path, then the 410); the second users call is inside the hour.
    assert.equal(got.length, 2);
    const raw = JSON.stringify(got.map((g) => g.body));
    for (const s of SECRETS) assert.ok(!raw.includes(s));
    assert.deepEqual(got.map((g) => g.body.signals.map((e) => [e.path, e.status])), [[['/v1/users/:id/orders', 200]], [['/v0/old', 410]]]);
  });
});

test('runtime watcher (log mode): one line per signal for a log drain; same host + path at most once an hour', async () => {
  const lines = [];
  let now = 1_000_000;
  const r = watcher.createReporter({ mode: 'log', log: (l) => lines.push(l), flushMs: 0, now: () => now });
  r.note({ url: 'https://api.example.com/v0/old?k=querytoken123', status: 410, headers: {} });
  await r.flush();
  r.note({ url: 'https://api.example.com/v0/old', status: 410, headers: {} });
  await r.flush();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^scriptsold-runtime \{"host":"api\.example\.com","path":"\/v0\/old"/);
  assert.ok(!lines[0].includes('querytoken123'));
  now += 3601 * 1000;
  await r.flush();
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"n":1/);
});

// ---- server ----
function siteReq(path, { method = 'POST', body, cookie, origin = SITE, headers = {} } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9', ...headers };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: body !== undefined && method !== 'GET' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
}

async function signUp(t, email = 'builder@example.com') {
  await handle(t.ctx, siteReq('/projects/api/signin', { body: { email } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, siteReq('/projects/api/confirm', { body: { token } }));
  return { cookie: c.headers.get('set-cookie').split(';')[0], sub: t.db.row('SELECT id FROM subscribers WHERE email = ?', email).id };
}

async function projectWithKey(t, { kind = 'repo', target = 'octo/app', watched = 1, fixit = 0 } = {}) {
  const { cookie, sub } = await signUp(t);
  const iso = new Date(t.ctx.now()).toISOString();
  const id = t.db.row("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, watched, fixit_enabled, result_json, checked_at, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?) RETURNING id", sub, kind, target, target, watched, fixit, JSON.stringify({ checked_at: iso, items: [], notes: [] }), iso, iso, iso).id;
  const r = await handle(t.ctx, siteReq(`/projects/api/projects/${id}/runtime-key`, { body: { on: true }, cookie }));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.match(j.key, /^ssrk_[A-Za-z0-9_-]{43}$/);
  assert.equal(j.project.runtime.has_key, true);
  assert.equal(t.db.row('SELECT runtime_key_hash FROM projects WHERE id = ?', id).runtime_key_hash.length, 64, 'only the hash is kept');
  return { cookie, sub, id, key: j.key };
}

test('runtime server: the watcher reports into the project; "Seen in your live traffic"; held candidates; watch email', async () => {
  const t = await makeTestCtx();
  const { cookie, id, key } = await projectWithKey(t);
  // The real watcher, sending to the Worker.
  const reporter = watcher.createReporter({ key, endpoint: `${SITE}/runtime/api/v1/signals`, flushMs: 0, fetch: (u, init) => handle(t.ctx, new Request(u, init)) });
  reporter.note({ url: 'https://api.example.com/v1/users/42/orders?token=querytoken123', method: 'GET', status: 200, headers: new Headers({ sunset: SUNSET, deprecation: '@1767225599', link: LINK, 'x-secret': 's3cret-header' }) });
  reporter.note({ url: 'https://api.example.com/v0/old', method: 'GET', status: 410, headers: new Headers() });
  await reporter.flush();
  const rows = t.db.rows('SELECT host, path, kind, status, detail, date, count FROM runtime_signals WHERE project_id = ? ORDER BY kind', id);
  console.log('signal rows:', JSON.stringify(rows));
  assert.deepEqual(rows.map((r) => [r.kind, r.host, r.path, r.date, r.count]), [
    ['deprecation', 'api.example.com', '/v1/users/:id/orders', '2025-12-31', 1],
    ['gone', 'api.example.com', '/v0/old', null, 1],
    ['link', 'api.example.com', '/v1/users/:id/orders', null, 1],
    ['sunset', 'api.example.com', '/v1/users/:id/orders', '2026-01-31', 1],
  ]);
  assert.ok(!JSON.stringify(t.db.rows('SELECT * FROM runtime_signals')).match(/querytoken123|s3cret/));
  assert.deepEqual(t.db.rows("SELECT kind, status, projects FROM runtime_candidates ORDER BY kind").map((r) => [r.kind, r.status, r.projects]), [['deprecation', 'held', 1], ['gone', 'held', 1], ['link', 'held', 1], ['sunset', 'held', 1]]);
  // The projects page shows them.
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie }))).json();
  const p = me.projects.find((x) => x.id === id);
  assert.equal(p.runtime.signals.length, 4);
  assert.deepEqual(Object.keys(p.runtime.signals[0]).sort(), ['api_id', 'count', 'date', 'detail', 'first_seen', 'host', 'kind', 'last_seen', 'method', 'path', 'status']);
  // A second report of the same thing an hour later: counts add up, no new change, no second candidate.
  t.clock.hours(2);
  await recordSignals(t.ctx, t.db.row('SELECT * FROM projects WHERE id = ?', id), signalsOf({ url: 'https://api.example.com/v0/old', status: 410, n: 5 }));
  assert.equal(t.db.row("SELECT count FROM runtime_signals WHERE kind = 'gone'").count, 6);
  assert.equal(t.db.count('project_changes'), 1);
  assert.equal(t.db.row("SELECT projects FROM runtime_candidates WHERE kind = 'gone'").projects, 1);
  // The weekly watch email carries the first sighting.
  const before = t.ses.requests.length;
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const mail = t.ses.requests.slice(before).map((m) => m.body.Content.Simple.Body.Text.Data);
  assert.equal(mail.length, 1);
  assert.match(mail[0], /Seen in your live traffic: api\.example\.com\/v1\/users\/:id\/orders answered with Sunset: Sat, 31 Jan 2026 23:59:59 GMT \(date given: 2026-01-31\)/);
  // Removing the project removes its signals.
  await handle(t.ctx, siteReq(`/projects/api/projects/${id}`, { method: 'DELETE', cookie }));
  assert.equal(t.db.count('runtime_signals'), 0);
});

test('runtime server: keys, limits and the two log hookups', async () => {
  const t = await makeTestCtx();
  const { id, key, cookie } = await projectWithKey(t, { watched: 0 });
  const post = (path, body, headers = {}) => handle(t.ctx, new Request(`${SITE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  assert.equal((await post('/runtime/api/v1/signals', { signals: [] })).status, 401);
  assert.equal((await post('/runtime/api/v1/signals', { signals: [] }, { authorization: 'Bearer ssrk_' + 'x'.repeat(43) })).status, 401);
  assert.equal((await post('/runtime/api/v1/signals', 'not json', { authorization: `Bearer ${key}` })).status, 400);
  assert.equal((await handle(t.ctx, new Request(`${SITE}/runtime/api/v1/signals`, { method: 'GET' }))).status, 405);
  // Vercel log drain: the check echoes the value; a batch with one watcher line among other logs.
  const v = await handle(t.ctx, new Request(`${SITE}/runtime/api/v1/vercel?verify=abc123`, { method: 'GET' }));
  assert.equal(v.headers.get('x-vercel-verify'), 'abc123');
  const drain = [{ message: 'GET /api/thing 200', source: 'lambda' }, { message: `scriptsold-runtime {"host":"graph.example.com","path":"/v1.0/me/1234567890123","method":"GET","status":200,"headers":{"deprecation":"@1767225599","x-secret":"s3cret-header"},"at":"x","n":4}`, source: 'lambda' }];
  const d = await post(`/runtime/api/v1/vercel?key=${key}`, drain);
  assert.equal(d.status, 200);
  assert.deepEqual(await d.json(), { ok: true, stored: 1, new: 1 });
  // A Sentry or Datadog style webhook.
  const w = await post('/runtime/api/v1/webhook', { event: { breadcrumbs: [{ data: { url: 'https://api.vendor.example/v2/x?apikey=querytoken123', method: 'GET', status_code: 200, response_headers: { Sunset: SUNSET } } }] } }, { 'x-scriptsold-key': key });
  assert.deepEqual(await w.json(), { ok: true, stored: 1, new: 1 });
  const rows = t.db.rows('SELECT host, path, kind, count FROM runtime_signals WHERE project_id = ? ORDER BY host', id);
  assert.deepEqual(rows.map((r) => [r.host, r.path, r.kind, r.count]), [['api.vendor.example', '/v2/x', 'sunset', 1], ['graph.example.com', '/v1.0/me/:id', 'deprecation', 4]]);
  assert.ok(!JSON.stringify(t.db.rows('SELECT * FROM runtime_signals')).match(/querytoken123|s3cret/));
  assert.equal(t.db.count('project_changes'), 0, 'not watched: no email');
  // Replacing the key stops the old one; removing it stops all.
  const k2 = (await (await handle(t.ctx, siteReq(`/projects/api/projects/${id}/runtime-key`, { body: { on: true }, cookie }))).json()).key;
  assert.notEqual(k2, key);
  assert.equal((await post('/runtime/api/v1/signals', { signals: [] }, { authorization: `Bearer ${key}` })).status, 401);
  assert.equal((await post('/runtime/api/v1/signals', { signals: [] }, { authorization: `Bearer ${k2}` })).status, 202);
  // The owner's key route needs the site's Origin and the owner's cookie.
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${id}/runtime-key`, { body: { on: true }, cookie, origin: 'https://evil.example' }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${id}/runtime-key`, { body: { on: true } }))).status, 401);
});

test('runtime server: Fix-it hand-off stays off unless the site switch, the repository switch and the App are all there', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const ON = { FIXIT_ENABLED: '1', FIXIT_APP_ID: '424242', FIXIT_APP_PRIVATE_KEY: privateKey, FIXIT_APP_WEBHOOK_SECRET: 'w', FIXIT_APP_SLUG: 'scriptsold-fix-it' };
  // Off for the site: nothing reaches GitHub.
  const t = await makeTestCtx();
  const calls0 = [];
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = async (u, init) => { if (String(u).includes('api.github.com')) calls0.push(String(u)); return sesFetch(u, init); };
  const a = await projectWithKey(t, { fixit: 1 });
  const host = t.ctx.registry.apis[0].hosts[0];
  await recordSignals(t.ctx, t.db.row('SELECT * FROM projects WHERE id = ?', a.id), signalsOf({ url: `https://${host}/v1/x`, status: 410 }));
  await t.flush();
  assert.equal(calls0.length, 0);
  assert.equal(t.db.row('SELECT api_id FROM runtime_signals').api_id, t.ctx.registry.apis[0].id, 'the host is matched to the listed API');
  // On for the site and the repository, App not installed: one read, then it stops.
  const t2 = await makeTestCtx({ env: ON });
  const gh = [];
  t2.ctx.fetch = async (u, init) => {
    const s = String(u);
    if (s.startsWith('https://api.github.com')) { gh.push(`${init?.method || 'GET'} ${new URL(s).pathname}`); return new Response('{"message":"Not Found"}', { status: 404, headers: { 'content-type': 'application/json' } }); }
    return new Response('{}', { status: 200 });
  };
  const b = { id: 1, kind: 'repo', target: 'octo/app', fixit_enabled: 1 };
  t2.db.row("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, fixit_enabled, created_at, updated_at) VALUES (1, 'repo', 'octo/app', 'octo/app', '{}', 1, 'x', 'x') RETURNING id");
  const r = await runtimeFixit(t2.ctx, b, t2.ctx.registry.apis[0].id, [host]);
  assert.deepEqual(r, { ok: false, why: 'the Scriptsold App is not installed on this repository' });
  assert.deepEqual(gh, ['GET /repos/octo/app/installation']);
  // Repository switch off: nothing at all.
  t2.db.sqlite.exec('UPDATE projects SET fixit_enabled = 0');
  gh.length = 0;
  assert.deepEqual(await runtimeFixit(t2.ctx, b, 'x', [host]), { ok: false, why: 'not enabled for this repository' });
  assert.equal(gh.length, 0);
});
