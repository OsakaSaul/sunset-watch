import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { cookieFrom, makeTestCtx, req, tokenFromText } from './helpers/ctx.js';

const EMAIL = 'dev@example.com';

async function signedIn(t, email = EMAIL, services = ['proxycurl', 'google-custom-search']) {
  await handle(t.ctx, req('/api/subscribe', { body: { email, services } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  return cookieFrom(await handle(t.ctx, req('/api/confirm', { body: { token } })));
}
const json = (res) => res.json();

test('the account data needs a session: no cookie, a made-up cookie and an expired session all get 401', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t);
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null }))).status, 401);
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie: `__Host-sw=${'A'.repeat(43)}` }))).status, 401);
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie }))).status, 200);
  t.clock.days(31);
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie }))).status, 401);
});

test('GET /api/me shows the address, the watch list with sourced status, and what was sent', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t);
  const me = await json(await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie })));
  assert.equal(me.email, EMAIL);
  assert.deepEqual(me.watches.map((w) => [w.id, w.status, w.date]), [['google-custom-search', 'scheduled', '2027-01-01'], ['proxycurl', 'ended', '2025-07-04']]);
  for (const w of me.watches) { assert.match(w.source_url, /^https:\/\//); assert.match(w.source_read_on, /^\d{4}-\d{2}-\d{2}$/); }
  assert.deepEqual(me.sent, []);
});

test('the sent list shows the date, the service and the change for each alert that was accepted', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t);
  const sub = t.db.row('SELECT id FROM subscribers');
  const ev = await t.db.prepare("INSERT INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES ('google-custom-search', 'update', ?, ?, 'h', ?) RETURNING id").bind(JSON.stringify({ status: 'scheduled', date: '2027-01-01' }), JSON.stringify({ status: 'scheduled', date: '2027-03-01' }), t.clock.iso()).all();
  await t.db.prepare("INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at, sent_at) VALUES (?, ?, 'alert', ?, 'accepted', 1, ?, ?, ?)").bind(sub.id, EMAIL, JSON.stringify({ eventIds: [ev.results[0].id] }), t.clock.iso(), t.clock.iso(), t.clock.iso()).run();
  const me = await json(await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie })));
  assert.deepEqual(me.sent, [{ sent_at: t.clock.iso(), items: [{ service: 'Google Custom Search JSON API', change: 'end date changed from 2027-01-01 to 2027-03-01' }] }]);
});

test('adding and removing services works, and an unknown or malformed id is refused', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t);
  const post = (body, opts = {}) => handle(t.ctx, req('/api/watch', { body, cookie, ...opts }));
  const res = await post({ add: ['bing-search', 'proxycurl'], remove: ['google-custom-search'] });
  assert.equal(res.status, 200);
  assert.deepEqual((await json(res)).watches.map((w) => w.id), ['Bing Search APIs', 'Proxycurl'].map((n) => ({ 'Bing Search APIs': 'bing-search', Proxycurl: 'proxycurl' })[n]));
  assert.equal((await post({ add: ['nope'] })).status, 400);
  assert.equal((await post({ add: [7] })).status, 400);
  assert.equal((await post({ add: ['proxycurl'] }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await handle(t.ctx, req('/api/watch', { body: { add: ['proxycurl'] } }))).status, 401, 'no session');
});

test('deleting the account removes everything stored for it, and nothing for anyone else', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t, EMAIL);
  const other = await signedIn(t, 'other@example.com', ['bing-search']);
  assert.ok(other);
  await t.flush();
  const mine = t.db.row('SELECT id FROM subscribers WHERE email = ?', EMAIL).id;
  await t.db.prepare("INSERT INTO delivered_events (subscriber_id, event_id, outbox_id) VALUES (?, 1, 1)").bind(mine).run();
  // row 6227: the register and CRA fields of a project, and its quarterly packs, go with the account
  const proj = await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, created_at, updated_at) VALUES (?, 'repo', 'o/r', 'o/r', ?, ?) RETURNING id").bind(mine, t.clock.iso(), t.clock.iso()).all();
  const pid = proj.results[0].id;
  await t.db.prepare("INSERT INTO compliance_fields (project_id, subscriber_id, data_json, created_at, updated_at) VALUES (?, ?, '{}', ?, ?)").bind(pid, mine, t.clock.iso(), t.clock.iso()).run();
  await t.db.prepare("INSERT INTO compliance_packs (project_id, quarter, generated_at, pack_hash, snapshot_json) VALUES (?, '2026-Q4', ?, 'h', '{}')").bind(pid, t.clock.iso()).run();
  const refused = await handle(t.ctx, req('/api/me', { method: 'DELETE', body: { confirm: false }, cookie }));
  assert.equal(refused.status, 400);
  assert.equal(t.db.count('subscribers'), 2);
  const res = await handle(t.ctx, req('/api/me', { method: 'DELETE', body: { confirm: true }, cookie }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /^__Host-sw=; Max-Age=0;/);
  for (const [table, col] of [['subscribers', 'id'], ['watches', 'subscriber_id'], ['tokens', 'subscriber_id'], ['sessions', 'subscriber_id'], ['outbox', 'subscriber_id'], ['delivered_events', 'subscriber_id']]) {
    assert.equal(t.db.count(table, `${col} = ?`, mine), 0, `${table} still holds rows of the deleted account`);
  }
  assert.equal(t.db.count('compliance_fields', 'subscriber_id = ?', mine), 0);
  assert.equal(t.db.count('compliance_packs', 'project_id = ?', pid), 0);
  assert.equal(t.db.count('subscribers', 'email = ?', 'other@example.com'), 1);
  assert.equal(t.db.count('watches', "service_id = 'bing-search'"), 1);
  assert.equal(t.db.count('suppressions'), 0, 'an account that never unsubscribed leaves no trace, not even a hash');
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie }))).status, 401);
});

test('logging out ends the session', async () => {
  const t = await makeTestCtx();
  const cookie = await signedIn(t);
  const res = await handle(t.ctx, req('/api/logout', { body: {}, cookie }));
  assert.equal(res.status, 200);
  assert.equal(t.db.count('sessions'), 0);
  assert.equal((await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie }))).status, 401);
});

test('the request-a-service form stores a name and an https address, and no email or network address', async () => {
  const t = await makeTestCtx();
  const ok = await handle(t.ctx, req('/api/requests', { body: { name: 'Example Maps API', url: 'https://example.com/notice' } }));
  assert.equal(ok.status, 202);
  assert.deepEqual(t.db.row('SELECT name, url FROM service_requests'), { name: 'Example Maps API', url: 'https://example.com/notice' });
  assert.deepEqual(Object.keys(t.db.row('SELECT * FROM service_requests')).sort(), ['created_at', 'id', 'name', 'url']);
  for (const [body, status] of [[{ name: 'x' }, 400], [{ name: 'a'.repeat(101) }, 400], [{ name: 'bad\u0007name' }, 400], [{ name: 'Fine', url: 'http://example.com' }, 400], [{ name: 'Fine', url: 'not a url' }, 400], [{ name: 'Fine', url: `https://example.com/${'a'.repeat(200)}` }, 400]]) {
    assert.equal((await handle(t.ctx, req('/api/requests', { body }))).status, status, JSON.stringify(body).slice(0, 50));
  }
  assert.equal((await handle(t.ctx, req('/api/requests', { body: { name: 'Fine' } }))).status, 202, 'the address is optional');
});

test('at most 50 service requests a day in all', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 50; i += 1) assert.equal((await handle(t.ctx, req('/api/requests', { body: { name: `Service ${i}` } }))).status, 202);
  assert.equal((await handle(t.ctx, req('/api/requests', { body: { name: 'One too many' } }))).status, 429);
  t.clock.hours(25);
  assert.equal((await handle(t.ctx, req('/api/requests', { body: { name: 'Next day' } }))).status, 202);
});
