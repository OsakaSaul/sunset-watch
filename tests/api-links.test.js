// Subscribe, confirm, sign in: the double opt-in and the link flows, end to end through the Worker's router.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { NEUTRAL } from '../src/api/links.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { suppress } from '../src/lib/email-address.js';
import { createLimiter } from '../src/lib/limits.js';
import { answers } from './helpers/fake-ses.js';
import { spyConsole } from './helpers/console-spy.js';
import { cookieFrom, makeTestCtx, req, tokenFromText } from './helpers/ctx.js';

const EMAIL = 'dev@example.com';
const SERVICES = ['proxycurl', 'google-custom-search'];
const subscribe = (t, body = { email: EMAIL, services: SERVICES }, opts = {}) => handle(t.ctx, req('/api/subscribe', { body, ...opts }));

async function confirmedSession(t, email = EMAIL, services = SERVICES) {
  await subscribe(t, { email, services });
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  const res = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  assert.equal(res.status, 200);
  return cookieFrom(res);
}

test('subscribing queues one confirmation email and answers "sending", never "sent"', async () => {
  const t = await makeTestCtx();
  const res = await subscribe(t);
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.deepEqual(body, { ok: true, message: NEUTRAL });
  assert.match(body.message, /we are sending a link/);
  assert.ok(!/\b(was|has been|have been) sent\b|we sent\b/i.test(body.message));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(t.db.row('SELECT email, status FROM subscribers'), { email: EMAIL, status: 'pending' });
  assert.deepEqual(t.db.rows('SELECT service_id FROM watches ORDER BY service_id').map((r) => r.service_id), ['google-custom-search', 'proxycurl']);
  assert.equal(t.db.count('tokens', "purpose = 'confirm'"), 1);
  assert.ok(['queued', 'sending'].includes(t.db.row('SELECT kind, status FROM outbox').status), 'queued, or already being tried');
  await t.flush();
  assert.equal(t.ses.count, 1, 'the confirmation is tried once straight away');
  assert.deepEqual(t.ses.recipients(), [EMAIL]);
  assert.equal(t.db.row('SELECT status, attempts FROM outbox').status, 'accepted');
  const mail = t.ses.last().body.Content.Simple;
  assert.equal(mail.Subject.Data, 'Confirm your Scriptsold watch list');
  assert.ok(mail.Body.Text.Data.includes('Proxycurl: ended 2025-07-04.'));
});

test('double opt-in: nothing is watched until the confirm link is used, once', async () => {
  const t = await makeTestCtx();
  await subscribe(t);
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  assert.match(token, /^\d+\.[A-Za-z0-9_-]{43}$/);
  assert.equal(t.db.row('SELECT status FROM subscribers').status, 'pending');
  const ok = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.watches.map((w) => w.id).sort(), ['google-custom-search', 'proxycurl']);
  const row = t.db.row('SELECT status, confirmed_at, pending_until FROM subscribers');
  assert.deepEqual([row.status, row.confirmed_at, row.pending_until], ['confirmed', t.clock.iso(), null]);
  const again = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /expired or was already used/);
});

test('the session cookie is HttpOnly, Secure, SameSite=Lax, 30 days, and only its hash is stored', async () => {
  const t = await makeTestCtx();
  await subscribe(t);
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  const res = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  const set = res.headers.get('set-cookie');
  assert.match(set, /^__Host-sw=[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  const value = /^__Host-sw=([^;]+)/.exec(set)[1];
  const s = t.db.row('SELECT hash FROM sessions');
  assert.equal(s.hash, await sha256Hex(value));
  assert.notEqual(s.hash, value);
});

test('no token, address-derived secret or link is stored anywhere in the database', async () => {
  const t = await makeTestCtx();
  await subscribe(t);
  await t.flush();
  const text = t.ses.last().body.Content.Simple.Body.Text.Data;
  const token = tokenFromText(text, '/confirm');
  const mac = token.split('.')[1];
  const dump = ['services', 'subscribers', 'watches', 'tokens', 'sessions', 'outbox', 'jobs'].map((n) => JSON.stringify(t.db.rows(`SELECT * FROM ${n}`))).join('\n');
  assert.ok(!dump.includes(mac), 'the token MAC is not stored');
  assert.ok(!dump.includes('/confirm#'), 'no link is stored');
  assert.ok(!dump.includes(t.ctx.env.APP_SECRET));
});

test('the form refuses what it should: bad address, no services, an unknown service, wrong origin, no origin, not JSON', async () => {
  const t = await makeTestCtx();
  const cases = [
    [{ email: 'nope', services: SERVICES }, {}, 400, /valid email address/],
    [{ email: EMAIL, services: 'proxycurl' }, {}, 400, /not readable/],
    [{ email: EMAIL, services: ['not-a-service'] }, {}, 400, /not on the list/],
    [{ email: EMAIL, services: [42] }, {}, 400, /not on the list/],
    [{ email: EMAIL, services: SERVICES }, { origin: 'https://evil.example' }, 403, /did not come from/],
    [{ email: EMAIL, services: SERVICES }, { origin: null }, 403, /did not come from/],
  ];
  for (const [body, opts, status, err] of cases) {
    const res = await subscribe(t, body, opts);
    assert.equal(res.status, status, JSON.stringify(body));
    assert.match((await res.json()).error, err);
  }
  const notJson = await handle(t.ctx, req('/api/subscribe', { raw: 'email=a', headers: { 'content-type': 'text/plain' } }));
  assert.equal(notJson.status, 415);
  const broken = await handle(t.ctx, req('/api/subscribe', { raw: '{oops', headers: { 'content-type': 'application/json' } }));
  assert.equal(broken.status, 400);
  const big = await handle(t.ctx, req('/api/subscribe', { raw: JSON.stringify({ email: EMAIL, services: SERVICES, pad: 'x'.repeat(11000) }), headers: { 'content-type': 'application/json' } }));
  assert.equal(big.status, 413);
  assert.equal(t.db.count('subscribers'), 0, 'a refused request writes nothing');
  assert.equal(t.db.count('outbox'), 0);
});

test('the limit per network address: the third request in the window passes, the fourth gets 429', async () => {
  const t = await makeTestCtx({ limiter: createLimiter({ max: 3, windowMs: 3600 * 1000 }) });
  for (let i = 0; i < 3; i += 1) assert.equal((await subscribe(t, { email: `p${i}@example.com`, services: SERVICES })).status, 202);
  const res = await subscribe(t, { email: 'p9@example.com', services: SERVICES });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('retry-after'), '3600');
  assert.equal((await subscribe(t, { email: 'p9@example.com', services: SERVICES }, { ip: '198.51.100.9' })).status, 202, 'another address is not limited');
});

test('the answer is the same for a new, a known and a bounced address; only the mail differs', async () => {
  const t = await makeTestCtx();
  const cookie = await confirmedSession(t, 'known@example.com');
  assert.ok(cookie);
  await t.flush();
  const before = t.ses.count;
  const asked = async (email) => { const r = await subscribe(t, { email, services: SERVICES }); await t.flush(); return [r.status, await r.json()]; };
  const known = await asked('known@example.com');
  const fresh = await asked('fresh@example.com');
  await t.db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES ('gone@example.com', 'bounced', 'x')").run();
  await suppress(t.ctx, 'gone@example.com', 'bounce');
  const gone = await asked('gone@example.com');
  assert.deepEqual(known, fresh);
  assert.deepEqual(known, gone);
  assert.equal(t.ses.count - before, 2, 'a sign-in link for the known address and a confirmation for the new one; nothing for the bounced');
  assert.ok(t.ses.requests.slice(before).some((r) => /sign-in link/.test(r.body.Content.Simple.Subject.Data)), 'a known address gets a sign-in link');
});

test('a confirmed address submitting the form gets a sign-in link and its list is not changed', async () => {
  const t = await makeTestCtx();
  await confirmedSession(t);
  await t.flush();
  const res = await subscribe(t, { email: EMAIL, services: ['bing-search'] });
  assert.equal(res.status, 202);
  await t.flush();
  assert.deepEqual(t.db.rows('SELECT service_id FROM watches ORDER BY service_id').map((r) => r.service_id), ['google-custom-search', 'proxycurl']);
  assert.match(t.ses.last().body.Content.Simple.Subject.Data, /sign-in link/);
});

test('at most 3 link emails per address in 24 hours, then the same answer and no mail; a day later it works again', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 4; i += 1) { assert.equal((await subscribe(t)).status, 202); await t.flush(); }
  assert.equal(t.ses.count, 3);
  assert.equal(t.db.count('outbox'), 3);
  t.clock.hours(25);
  await subscribe(t);
  await t.flush();
  assert.equal(t.ses.count, 4);
});

test('submitting again while pending replaces the list and sends a new confirmation', async () => {
  const t = await makeTestCtx();
  await subscribe(t);
  await subscribe(t, { email: EMAIL, services: ['bing-search'] });
  await t.flush();
  assert.equal(t.db.count('subscribers'), 1);
  assert.deepEqual(t.db.rows('SELECT service_id FROM watches').map((r) => r.service_id), ['bing-search']);
  assert.equal(t.db.count('tokens', "purpose = 'confirm'"), 2);
});

test('a confirm link expires after 48 hours, and a changed, foreign or wrong-purpose token never works', async () => {
  const t = await makeTestCtx();
  await subscribe(t);
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  const post = (tk) => handle(t.ctx, req('/api/confirm', { body: { token: tk } }));
  assert.equal((await post(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)).status, 400, 'changed');
  assert.equal((await post(`9${token}`)).status, 400, 'another id');
  assert.equal((await post(undefined)).status, 400, 'missing');
  const wrongPurpose = await handle(t.ctx, req('/api/session', { body: { token } }));
  assert.equal(wrongPurpose.status, 400, 'a confirm token is not a sign-in token');
  t.clock.hours(49);
  assert.equal((await post(token)).status, 400, 'expired');
  assert.equal(t.db.row('SELECT status FROM subscribers').status, 'pending');
});

test('sign in: a link by email, a button that uses it once, a session, and expiry after 15 minutes', async () => {
  const t = await makeTestCtx();
  await confirmedSession(t);
  await t.flush();
  const ask = () => handle(t.ctx, req('/api/signin', { body: { email: EMAIL } }));
  assert.equal((await ask()).status, 202);
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/manage#signin=');
  assert.ok(token);
  const res = await handle(t.ctx, req('/api/session', { body: { token } }));
  assert.equal(res.status, 200);
  const cookie = cookieFrom(res);
  const mine = await handle(t.ctx, req('/api/me', { method: 'GET', cookie, origin: null }));
  assert.equal(mine.status, 200);
  assert.equal((await mine.json()).email, EMAIL);
  assert.equal((await handle(t.ctx, req('/api/session', { body: { token } }))).status, 400, 'once');
  await ask();
  await t.flush();
  const late = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/manage#signin=');
  t.clock.minutes(16);
  assert.equal((await handle(t.ctx, req('/api/session', { body: { token: late } }))).status, 400, 'expired');
});

test('signing in with an address that has no account sends a sign-up link instead, with the same answer on screen', async () => {
  const t = await makeTestCtx();
  const res = await handle(t.ctx, req('/api/signin', { body: { email: 'nobody@example.com' } }));
  assert.deepEqual([res.status, (await res.json()).message], [202, NEUTRAL]);
  await t.flush();
  assert.equal(t.ses.count, 1);
  const mail = t.ses.last().body.Content.Simple;
  assert.equal(mail.Subject.Data, 'Confirm your email for Scriptsold');
  assert.match(mail.Body.Text.Data, /After that you choose which services to watch/);
  assert.equal(t.db.row("SELECT status FROM subscribers WHERE email = 'nobody@example.com'").status, 'pending');
  assert.equal(t.db.count('watches'), 0);
  // confirming it opens a session on an empty list, chosen afterwards on /manage
  const token = tokenFromText(mail.Body.Text.Data, '/confirm');
  const done = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  assert.equal(done.status, 200);
  assert.deepEqual((await done.json()).watches, []);
  assert.ok(cookieFrom(done));
});

test('signing in with a pending address sends its confirmation again and keeps the list it chose', async () => {
  const t = await makeTestCtx();
  await handle(t.ctx, req('/api/subscribe', { body: { email: 'p@example.com', services: ['proxycurl', 'bing-search'] } }));
  await t.flush();
  await handle(t.ctx, req('/api/signin', { body: { email: 'p@example.com' } }));
  await t.flush();
  assert.equal(t.ses.count, 2);
  assert.equal(t.ses.last().body.Content.Simple.Subject.Data, 'Confirm your Scriptsold watch list');
  assert.deepEqual(t.db.rows("SELECT service_id FROM watches ORDER BY service_id").map((r) => r.service_id), ['bing-search', 'proxycurl']);
});

test('signing up with no services is allowed: one confirmation email, nothing watched, list chosen after confirming', async () => {
  const t = await makeTestCtx();
  for (const body of [{ email: 'a@example.com' }, { email: 'b@example.com', services: [] }]) {
    const res = await handle(t.ctx, req('/api/subscribe', { body }));
    assert.deepEqual([res.status, (await res.json()).message], [202, NEUTRAL]);
  }
  await t.flush();
  assert.equal(t.ses.count, 2);
  assert.ok(t.ses.requests.every((r) => r.body.Content.Simple.Subject.Data === 'Confirm your email for Scriptsold'));
  assert.equal(t.db.count('watches'), 0);
});

test('the address limits and blocks apply to sign-in links that become sign-up links', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 4; i += 1) await handle(t.ctx, req('/api/signin', { body: { email: 'n@example.com' }, ip: `198.51.100.${i}` }));
  await t.flush();
  assert.equal(t.ses.count, 3, 'at most 3 link emails per address per day');
  const { suppress } = await import('../src/lib/email-address.js');
  await suppress(t.ctx, 'gone@example.com', 'not_me');
  await handle(t.ctx, req('/api/signin', { body: { email: 'gone@example.com' } }));
  await t.flush();
  assert.equal(t.ses.count, 3, '"this was not me" is never mailed, not even a sign-up link');
});

test('GET /api/whoami: the signed-in address, or 401 without touching the database when there is no cookie', async () => {
  const t = await makeTestCtx();
  const cookie = await confirmedSession(t);
  const yes = await handle(t.ctx, req('/api/whoami', { method: 'GET', cookie, origin: null }));
  assert.equal(yes.status, 200);
  assert.deepEqual(await yes.json(), { email: EMAIL });
  assert.equal(yes.headers.get('cache-control'), 'no-store');
  t.db.resetStats();
  const no = await handle(t.ctx, req('/api/whoami', { method: 'GET', origin: null }));
  assert.equal(no.status, 401);
  assert.equal(t.db.stats.queries, 0);
});

test('if SES refuses the first try, the visitor still sees "sending" and the row records why it failed', async () => {
  const t = await makeTestCtx({ sesScript: [answers.notVerified()] });
  const res = await subscribe(t);
  assert.equal(res.status, 202);
  await t.flush();
  const row = t.db.row('SELECT status, error_class, error_text, attempts FROM outbox');
  assert.deepEqual([row.status, row.error_class, row.attempts], ['failed', 'sandbox', 1]);
  assert.match(row.error_text, /MessageRejected: Email address is not verified/);
});

test('with no SES credentials yet, the row stays queued for a later try and nothing is sent', async () => {
  const t = await makeTestCtx({ env: { SES_ACCESS_KEY_ID: '', SES_SECRET_ACCESS_KEY: '' } });
  await subscribe(t);
  await t.flush();
  assert.equal(t.ses.count, 0);
  const row = t.db.row('SELECT status, attempts, error_class, next_attempt_at FROM outbox');
  assert.deepEqual([row.status, row.attempts, row.error_class], ['queued', 0, 'not_configured']);
  assert.equal(row.next_attempt_at, new Date(t.clock.now() + 15 * 60 * 1000).toISOString());
});

test('a whole sign-up writes nothing to the console: no address, no token, no header', async () => {
  const spy = spyConsole();
  try {
    const t = await makeTestCtx();
    await confirmedSession(t);
    await t.flush();
  } finally {
    spy.restore();
  }
  assert.deepEqual(spy.lines, []);
});
