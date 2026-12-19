import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { isSuppressed } from '../src/lib/email-address.js';
import { mintToken } from '../src/lib/tokens.js';
import { cookieFrom, makeTestCtx, req, tokenFromText } from './helpers/ctx.js';

const EMAIL = 'dev@example.com';

async function confirmed(t, email = EMAIL, services = ['proxycurl', 'google-custom-search']) {
  await handle(t.ctx, req('/api/subscribe', { body: { email, services } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  const res = await handle(t.ctx, req('/api/confirm', { body: { token } }));
  assert.equal(res.status, 200);
  const id = t.db.row('SELECT id FROM subscribers WHERE email = ?', email).id;
  return { id, unsub: await mintToken(t.ctx.env.APP_SECRET, 'unsub', id), cookie: cookieFrom(res) };
}
const get = (t, path) => handle(t.ctx, req(path, { method: 'GET', origin: null }));
const status = (t, email = EMAIL) => t.db.row('SELECT status, prev_status, unsubscribed_at FROM subscribers WHERE email = ?', email);

test('one click unsubscribes: no sign-in, a page that says so, Undo offered, address suppressed, queued mail cancelled', async () => {
  const t = await makeTestCtx();
  const { id, unsub } = await confirmed(t);
  await t.db.prepare("INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at) VALUES (?, ?, 'alert', '{\"eventIds\":[1]}', 'queued', 0, 'x', 'x')").bind(id, EMAIL).run();
  const res = await get(t, `/u/${unsub}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1>You are unsubscribed<\/h1>/);
  assert.match(html, /We will not email this address again/);
  assert.match(html, new RegExp(`<form method="post" action="/u/${unsub.replace('.', '\\.')}/undo"><button type="submit" title="[^"]+" aria-label="Undo: keep sending me alerts">`));
  assert.deepEqual(status(t), { status: 'unsubscribed', prev_status: 'confirmed', unsubscribed_at: t.clock.iso() });
  assert.equal(await isSuppressed(t.ctx, EMAIL), true);
  assert.equal(t.db.count('outbox', "subscriber_id = ? AND status IN ('queued','sending')", id), 0);
  assert.equal(t.db.row("SELECT status FROM outbox WHERE kind = 'alert'").status, 'cancelled');
});

test('the unsubscribe page is no-store, sends no referrer, and has a policy with no script', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  const res = await get(t, `/u/${unsub}`);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.ok(!/<script/i.test(await res.text()));
});

test('the one-click POST from a mail app (RFC 8058) unsubscribes and answers 200 plain text', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  const res = await handle(t.ctx, req(`/u/${unsub}`, { raw: 'List-Unsubscribe=One-Click', origin: null, headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/plain/);
  assert.equal(await res.text(), 'Unsubscribed.\n');
  assert.equal(status(t).status, 'unsubscribed');
  assert.equal((await handle(t.ctx, req(`/u/${unsub}`, { raw: 'List-Unsubscribe=One-Click', origin: null, headers: { 'content-type': 'application/x-www-form-urlencoded' } }))).status, 200, 'repeating it is harmless');
});

test('Undo within 24 hours restores the list and lifts the suppression; after 24 hours it is too late', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  await get(t, `/u/${unsub}`);
  t.clock.hours(23);
  const back = await handle(t.ctx, req(`/u/${unsub}/undo`, { origin: null, raw: '' }));
  assert.match(await back.text(), /You are back on the list/);
  assert.deepEqual(status(t), { status: 'confirmed', prev_status: null, unsubscribed_at: null });
  assert.equal(await isSuppressed(t.ctx, EMAIL), false);
  assert.equal(t.db.count('watches'), 2);

  await get(t, `/u/${unsub}`);
  t.clock.hours(25);
  const late = await handle(t.ctx, req(`/u/${unsub}/undo`, { origin: null, raw: '' }));
  assert.match(await late.text(), /Too late to undo/);
  assert.equal(status(t).status, 'unsubscribed');
  assert.equal(await isSuppressed(t.ctx, EMAIL), true);
});

test('an unsubscribed address gets no alerts and no sign-in link; signing in or up again sends a confirmation, and only a new double opt-in restores it', async () => {
  const t = await makeTestCtx();
  const { unsub, id } = await confirmed(t);
  await get(t, `/u/${unsub}`);
  await t.flush();
  const before = t.ses.count;
  await handle(t.ctx, req('/api/signin', { body: { email: EMAIL } }));
  await t.flush();
  // "Sign in" for an address with no active account sends a sign-up link, never a sign-in link, and restores nothing
  assert.equal(t.ses.count, before + 1);
  assert.equal(t.ses.last().body.Content.Simple.Subject.Data, 'Confirm your email for Scriptsold');
  assert.equal(await isSuppressed(t.ctx, EMAIL), true, 'still suppressed until a new link is used');
  assert.equal(status(t).status, 'pending');

  // an explicit new request: one confirmation, nothing watched until it is used
  const res = await handle(t.ctx, req('/api/subscribe', { body: { email: EMAIL, services: ['bing-search'] } }));
  assert.equal(res.status, 202);
  await t.flush();
  assert.equal(t.ses.count, before + 2);
  assert.match(t.ses.last().body.Content.Simple.Subject.Data, /Confirm your Scriptsold watch list/);
  assert.equal(status(t).status, 'pending');
  assert.deepEqual(t.db.rows('SELECT service_id FROM watches WHERE subscriber_id = ?', id).map((r) => r.service_id), ['bing-search']);
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/confirm');
  assert.equal((await handle(t.ctx, req('/api/confirm', { body: { token } }))).status, 200);
  assert.equal(status(t).status, 'confirmed');
  assert.equal(await isSuppressed(t.ctx, EMAIL), false, 'the suppression is lifted by the new confirmation');
});

test('"this was not me" is final: the address is never mailed again, not even by signing up', async () => {
  const t = await makeTestCtx();
  await handle(t.ctx, req('/api/subscribe', { body: { email: EMAIL, services: ['proxycurl'] } }));
  await t.flush();
  const id = t.db.row('SELECT id FROM subscribers').id;
  await get(t, `/u/${await mintToken(t.ctx.env.APP_SECRET, 'unsub', id)}`);
  const before = t.ses.count;
  for (let i = 0; i < 2; i += 1) {
    const res = await handle(t.ctx, req('/api/subscribe', { body: { email: EMAIL, services: ['proxycurl'] } }));
    assert.equal(res.status, 202);
  }
  await t.flush();
  assert.equal(t.ses.count, before);
  assert.equal(status(t).status, 'unsubscribed');
});

test('"this was not me" on a confirmation: a pending address is unsubscribed and suppressed', async () => {
  const t = await makeTestCtx();
  await handle(t.ctx, req('/api/subscribe', { body: { email: EMAIL, services: ['proxycurl'] } }));
  await t.flush();
  const id = t.db.row('SELECT id FROM subscribers').id;
  const unsub = await mintToken(t.ctx.env.APP_SECRET, 'unsub', id);
  const res = await get(t, `/u/${unsub}`);
  assert.equal(res.status, 200);
  assert.deepEqual([status(t).status, status(t).prev_status], ['unsubscribed', 'pending']);
  assert.equal(await isSuppressed(t.ctx, EMAIL), true);
  const token = tokenFromText(t.ses.requests[0].body.Content.Simple.Body.Text.Data, '/confirm');
  assert.equal((await handle(t.ctx, req('/api/confirm', { body: { token } }))).status, 400, 'the confirm link no longer works');
});

test('stopping one service removes only that service and says so', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  const res = await get(t, `/u/${unsub}/s/google-custom-search`);
  const html = await res.text();
  assert.match(html, /<h1>You no longer watch Google Custom Search JSON API<\/h1>/);
  assert.deepEqual(t.db.rows('SELECT service_id FROM watches').map((r) => r.service_id), ['proxycurl']);
  assert.equal(status(t).status, 'confirmed');
  const unknown = await get(t, `/u/${unsub}/s/not-a-service`);
  assert.equal(unknown.status, 200);
  assert.match(await unknown.text(), /that service/);
});

test('"cancel this sign-in link" uses up unused links and changes nothing else', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  await handle(t.ctx, req('/api/signin', { body: { email: EMAIL } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, '/manage#signin=');
  assert.match(await (await get(t, `/u/${unsub}/discard`)).text(), /Sign-in link cancelled/);
  assert.equal((await handle(t.ctx, req('/api/session', { body: { token } }))).status, 400);
  assert.equal(status(t).status, 'confirmed');
});

test('a made-up, changed or other-subscriber token gets a 404 page and changes nothing', async () => {
  const t = await makeTestCtx();
  const a = await confirmed(t, 'a@example.com');
  const b = await confirmed(t, 'b@example.com', ['bing-search']);
  const forged = `${b.id}.${a.unsub.split('.')[1]}`;
  for (const token of ['nope', `${a.id}.${'A'.repeat(43)}`, forged, `${a.unsub.slice(0, -1)}${a.unsub.endsWith('A') ? 'B' : 'A'}`, `999.${'A'.repeat(43)}`]) {
    const res = await get(t, `/u/${token}`);
    assert.equal(res.status, 404, token);
    assert.match(await res.text(), /This link is not valid/);
  }
  assert.equal(status(t, 'a@example.com').status, 'confirmed');
  assert.equal(status(t, 'b@example.com').status, 'confirmed');
  assert.equal(t.db.count('suppressions'), 0);
});

test('Worker-rendered pages have a skip link, one main, a title and aria-label on every control and link, and the disclaimer', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  for (const path of [`/u/${unsub}`, `/u/${unsub}/undo`, `/u/${unsub}/s/proxycurl`, `/u/${unsub}/discard`, '/u/bad']) {
    const html = await (await get(t, path)).text();
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<a class="skip" href="#main-content" title="[^"]+" aria-label="[^"]+">/);
    assert.equal((html.match(/<main\b/g) || []).length, 1);
    assert.match(html, /Not affiliated with, endorsed by or sponsored by the services named here\./);
    for (const tag of html.match(/<(a|button)\b[^>]*>/g)) {
      assert.match(tag, /title="[^"]{5,}"/, tag);
      assert.match(tag, /aria-label="[^"]{3,}"/, tag);
    }
  }
});

test('service names in the pages are escaped', async () => {
  const t = await makeTestCtx();
  const { unsub } = await confirmed(t);
  await t.db.prepare("UPDATE services SET name = '<img src=x onerror=alert(1)>' WHERE id = 'proxycurl'").run();
  const html = await (await get(t, `/u/${unsub}/s/proxycurl`)).text();
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x'));
});
