// Row 6006: alerts to a webhook or Slack as well as email.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { handle } from '../src/worker.js';
import { drainOutbox } from '../src/jobs/outbox.js';
import { cleanupJob } from '../src/jobs/cleanup.js';
import { hmacHex } from '../src/lib/crypto.js';
import { checkWebhookUrl, postWebhook, signingSecret, PAUSE_AFTER } from '../src/lib/webhook.js';
import { addEvent, addSubscriber, cookieFrom, makeTestCtx, req, tokenFromText } from './helpers/ctx.js';

const HOOK = 'https://hooks.example.com/in/abc';
const SLACK = 'https://hooks.slack.com/services/T000/B000/XXXXXXXX';
const isSes = (r) => r.url.includes('amazonaws.com');
const posts = (t) => t.ses.requests.filter((r) => !isSes(r));
const mails = (t) => t.ses.requests.filter(isSes);

// webhook answers by status; SES always accepts
function ctxWith(hookStatus = 200) {
  let status = hookStatus;
  return makeTestCtx({ sesScript: (r, n) => (isSes(r) ? { status: 200, body: { MessageId: `m-${n}` } } : (status === 'network' ? 'network' : { status, body: {} })) }).then((t) => Object.assign(t, { setHook: (s) => { status = s; } }));
}

async function signedIn(t, email = 'dev@example.com', plan = 'pro') {
  await handle(t.ctx, req('/api/subscribe', { body: { email, services: ['google-custom-search'] } }));
  await t.flush();
  const token = tokenFromText(mails(t).at(-1).body.Content.Simple.Body.Text.Data, '/confirm');
  const cookie = cookieFrom(await handle(t.ctx, req('/api/confirm', { body: { token } })));
  if (plan) await t.db.prepare('UPDATE subscribers SET plan = ? WHERE email = ?').bind(plan, email).run();   // row 6169: webhooks are Pro and Team
  return cookie;
}

async function queueAlert(t, sub, serviceId = 'google-custom-search') {
  const ev = await addEvent(t, serviceId, 'update');
  const email = t.db.row('SELECT email FROM subscribers WHERE id = ?', sub).email;
  await t.db.prepare("INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at) VALUES (?, ?, 'alert', ?, 'queued', 0, ?, ?)").bind(sub, email, JSON.stringify({ eventIds: [ev] }), t.clock.iso(), t.clock.iso()).run();
  return ev;
}
const addHook = async (t, sub, url = HOOK, plan = 'pro') => {
  await t.db.prepare('UPDATE subscribers SET plan = ? WHERE id = ?').bind(plan, sub).run();
  return t.db.prepare('INSERT INTO webhooks (subscriber_id, url, created_at) VALUES (?, ?, ?)').bind(sub, url, t.clock.iso()).run();
};

test('addresses: https on 443 to a public host only; private, loopback, link-local and local names are refused', () => {
  for (const ok of [HOOK, SLACK, 'https://example.com:443/x', 'https://93.184.216.34/hook', 'https://[2606:4700::1111]/x']) assert.ok(checkWebhookUrl(ok).url, ok);
  for (const bad of ['http://example.com/x', 'ftp://example.com', 'https://localhost/x', 'https://a.localhost/x', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f.1/x',
    'https://10.1.2.3/x', 'https://172.20.0.1/x', 'https://192.168.1.1/x', 'https://169.254.169.254/latest', 'https://100.64.0.1/', 'https://0.0.0.0/',
    'https://[::1]/x', 'https://[fd00::1]/x', 'https://[fe80::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://printer.local/x', 'https://intranet/x', 'https://svc.internal/x',
    'https://user:pw@example.com/x', 'https://example.com:8443/x', '', 'not a url', `https://example.com/${'a'.repeat(600)}`]) {
    assert.ok(checkWebhookUrl(bad).error, `should refuse ${bad}`);
  }
});

test('the manage API: save needs a session and the site, refuses a private address, shows the secret only to the owner, removes', async () => {
  const t = await ctxWith();
  const cookie = await signedIn(t);
  assert.equal((await handle(t.ctx, req('/api/webhook', { body: { url: HOOK } }))).status, 401);
  assert.equal((await handle(t.ctx, req('/api/webhook', { body: { url: HOOK }, cookie, origin: 'https://evil.example' }))).status, 403);
  const bad = await handle(t.ctx, req('/api/webhook', { body: { url: 'https://192.168.0.10/hook' }, cookie }));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /private or local/);
  const res = await handle(t.ctx, req('/api/webhook', { body: { url: SLACK }, cookie }));
  assert.equal(res.status, 200);
  const w = (await res.json()).webhook;
  assert.equal(w.url, SLACK);
  assert.equal(w.slack, true);
  assert.match(w.signing_secret, /^whsec_[0-9a-f]{64}$/);
  const me = await (await handle(t.ctx, req('/api/me', { method: 'GET', origin: null, cookie }))).json();
  assert.equal(me.webhook.signing_secret, w.signing_secret);
  t.clock.minutes(1);
  const again = (await (await handle(t.ctx, req('/api/webhook', { body: { url: SLACK }, cookie }))).json()).webhook;
  assert.notEqual(again.signing_secret, w.signing_secret, 'saving again makes a new secret');
  assert.equal(t.db.count('outbox', "payload_json LIKE '%hooks.slack.com/services%'"), 0, 'the address is never copied into the outbox');
  const gone = await handle(t.ctx, req('/api/webhook', { body: { url: null }, cookie }));
  assert.equal((await gone.json()).webhook, null);
  assert.equal(t.db.count('webhooks'), 0);
});

test('an accepted alert email is also POSTed as signed JSON, with the same changes and their sources', async () => {
  const t = await ctxWith(202);
  const sub = await addSubscriber(t, 'a@example.com', { services: ['google-custom-search'] });
  await addHook(t, sub);
  await queueAlert(t, sub);
  const r = await drainOutbox(t.ctx);
  assert.equal(r.accepted, 1);
  assert.equal(mails(t).length, 1, 'the email still goes');
  const [p] = posts(t);
  assert.equal(p.url, HOOK);
  assert.equal(p.method, 'POST');
  assert.equal(p.headers['content-type'], 'application/json');
  assert.equal(p.headers['x-scriptsold-event'], 'alert');
  assert.equal(p.body.type, 'alert');
  assert.deepEqual(Object.keys(p.body.items[0]).sort(), ['change', 'date', 'kind', 'scan_url', 'service', 'service_id', 'source_read_on', 'source_url', 'status', 'what_to_do', 'where_note', 'where_you_use_it']);
  // Row 7189: no saved project shows it, said as it is; and one link to what to do
  assert.deepEqual(p.body.items[0].where_you_use_it, []);
  assert.match(p.body.items[0].where_note, /^We have not seen your code, so we cannot say where you use it\. To look yourself, search your code for: /);
  assert.equal(p.body.items[0].scan_url, 'https://scriptsold.com/scan/?service=google-custom-search');
  assert.equal(p.body.items[0].what_to_do.url, 'https://watch.scriptsold.com/service/google-custom-search/#replace-with');
  assert.equal(p.body.items[0].service_id, 'google-custom-search');
  assert.equal(p.body.items[0].change, 'end date changed from 2027-01-01 to 2027-03-01');
  assert.match(p.body.items[0].source_url, /^https:\/\//);
  const hook = t.db.row('SELECT * FROM webhooks');
  const secret = await signingSecret(t.ctx.env, hook);
  assert.equal(p.headers['x-scriptsold-signature'], `sha256=${await hmacHex(secret, `${p.headers['x-scriptsold-timestamp']}.${p.raw}`)}`);
  assert.equal(hook.failures, 0);
  assert.equal(hook.last_status, 202);
});

test('a Slack address gets Slack\'s { text } shape', async () => {
  const t = await ctxWith(200);
  const sub = await addSubscriber(t, 's@example.com', { services: ['google-custom-search'] });
  await addHook(t, sub, SLACK);
  await queueAlert(t, sub);
  await drainOutbox(t.ctx);
  const [p] = posts(t);
  assert.deepEqual(Object.keys(p.body), ['text']);
  assert.match(p.body.text, /Google Custom Search JSON API: end date changed from 2027-01-01 to 2027-03-01/);
  assert.match(p.body.text, /<https:\/\/watch\.scriptsold\.com\/manage\|/);
});

test('5 failures in a row pause the webhook and email the owner (host only); emails go on; a success in between resets the count', async () => {
  const t = await ctxWith(500);
  const sub = await addSubscriber(t, 'p@example.com', { services: ['google-custom-search'] });
  await addHook(t, sub);
  for (let i = 0; i < 3; i += 1) { await queueAlert(t, sub); await drainOutbox(t.ctx); }
  assert.equal(t.db.row('SELECT failures FROM webhooks').failures, 3);
  t.setHook(200);
  await queueAlert(t, sub); await drainOutbox(t.ctx);
  assert.equal(t.db.row('SELECT failures FROM webhooks').failures, 0, 'in a row');
  t.setHook('network');
  for (let i = 0; i < PAUSE_AFTER; i += 1) { await queueAlert(t, sub); await drainOutbox(t.ctx); }
  const hook = t.db.row('SELECT * FROM webhooks');
  assert.ok(hook.paused_at);
  assert.equal(hook.failures, PAUSE_AFTER);
  assert.equal(hook.last_error, 'the address could not be reached');
  await drainOutbox(t.ctx);
  const paused = t.db.row("SELECT * FROM outbox WHERE kind = 'webhook_paused'");
  assert.equal(paused.status, 'accepted');
  assert.deepEqual(JSON.parse(paused.payload_json), { host: 'hooks.example.com', failures: 5, error: 'the address could not be reached' });
  assert.match(mails(t).at(-1).body.Content.Simple.Subject.Data, /webhook to hooks\.example\.com is paused/);
  const before = posts(t).length;
  await queueAlert(t, sub); await drainOutbox(t.ctx);
  assert.equal(posts(t).length, before, 'a paused webhook gets nothing');
  assert.equal(t.db.count('outbox', "kind = 'alert' AND status = 'accepted'"), 10, 'every alert email still went');
  assert.equal(t.db.count('outbox', "kind = 'webhook_paused'"), 1, 'one email about the pause');
});

test('saving the address again resumes a paused webhook; the test button is signed, limited, and not counted', async () => {
  const t = await ctxWith(500);
  const cookie = await signedIn(t);
  await handle(t.ctx, req('/api/webhook', { body: { url: HOOK }, cookie }));
  await t.db.prepare("UPDATE webhooks SET failures = 5, paused_at = ?").bind(t.clock.iso()).run();
  const tr = await handle(t.ctx, req('/api/webhook/test', { body: {}, cookie }));
  assert.equal(tr.status, 200);
  assert.deepEqual(await tr.json(), { ok: false, status: 500, error: 'the address answered HTTP 500' });
  assert.equal(posts(t).at(-1).body.type, 'test');
  assert.equal((await handle(t.ctx, req('/api/webhook/test', { body: {}, cookie }))).status, 429);
  assert.equal(t.db.row('SELECT failures FROM webhooks').failures, 5, 'a test is not counted');
  await handle(t.ctx, req('/api/webhook', { body: { url: HOOK }, cookie }));
  const h = t.db.row('SELECT * FROM webhooks');
  assert.equal(h.paused_at, null);
  assert.equal(h.failures, 0);
  t.clock.minutes(1);
  t.setHook(200);
  assert.deepEqual(await (await handle(t.ctx, req('/api/webhook/test', { body: {}, cookie }))).json(), { ok: true, status: 200, error: null });
});

test('a redirect is not followed and counts as a failure', async () => {
  const t = await ctxWith(302);
  const sub = await addSubscriber(t, 'r@example.com', { services: ['google-custom-search'] });
  await addHook(t, sub);
  await queueAlert(t, sub); await drainOutbox(t.ctx);
  assert.equal(posts(t)[0].url, HOOK);
  assert.equal(t.db.row('SELECT last_error FROM webhooks').last_error, 'the address answered with a redirect, which is not followed');
});

test('deleting the account and the cleanup of a left account remove the webhook', async () => {
  const t = await ctxWith();
  const cookie = await signedIn(t);
  await handle(t.ctx, req('/api/webhook', { body: { url: HOOK }, cookie }));
  await handle(t.ctx, req('/api/me', { method: 'DELETE', body: { confirm: true }, cookie }));
  assert.equal(t.db.count('webhooks'), 0);
  const sub = await addSubscriber(t, 'left@example.com', { status: 'unsubscribed' });
  await t.db.prepare('UPDATE subscribers SET unsubscribed_at = ? WHERE id = ?').bind(t.clock.iso(), sub).run();
  await addHook(t, sub);
  t.clock.days(2);
  await cleanupJob.run(t.ctx);
  assert.equal(t.db.count('webhooks'), 0);
});

test('one real POST over the network to a local receiver this test runs: the receiver checks the signature', async () => {
  const got = [];
  const server = createServer((rq, rs) => { let b = ''; rq.on('data', (c) => { b += c; }); rq.on('end', () => { got.push({ headers: rq.headers, body: b, method: rq.method }); rs.writeHead(200).end('ok'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const t = await makeTestCtx();
    t.ctx.fetch = (u, i) => fetch(u, i); // the real fetch, not the fake
    // saving refuses a local address; the real POST goes to this test's own receiver through postWebhook directly
    const hook = { subscriber_id: 1, url: `http://127.0.0.1:${server.address().port}/hook`, created_at: t.clock.iso() };
    const r = await postWebhook(t.ctx, hook, { type: 'test', sent_at: t.clock.iso(), items: [] });
    assert.deepEqual(r, { ok: true, status: 200, error: null });
    assert.equal(got.length, 1);
    assert.equal(got[0].method, 'POST');
    const secret = await signingSecret(t.ctx.env, hook);
    assert.equal(got[0].headers['x-scriptsold-signature'], `sha256=${await hmacHex(secret, `${got[0].headers['x-scriptsold-timestamp']}.${got[0].body}`)}`);
    assert.equal(JSON.parse(got[0].body).type, 'test');
  } finally {
    server.close();
  }
});

// Row 6169: Slack and webhook alerts come with Pro and Team.
test('plans: Free cannot save a webhook (403 with an upgrade), and an old one on a Free account is not posted to', async () => {
  const t = await ctxWith(200);
  const cookie = await signedIn(t, 'free@example.com', null);
  const r = await handle(t.ctx, req('/api/webhook', { body: { url: HOOK }, cookie }));
  assert.equal(r.status, 403);
  const body = await r.json();
  assert.match(body.error, /Pro and Team/);
  assert.equal(body.upgrade.plan, 'pro');
  const sub = await addSubscriber(t, 'lapsed@example.com', { services: ['google-custom-search'] });
  await addHook(t, sub, HOOK, 'free');
  await queueAlert(t, sub);
  await drainOutbox(t.ctx);
  assert.equal(posts(t).length, 0, 'nothing was POSTed to the webhook');
});
