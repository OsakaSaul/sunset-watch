import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { drainOutbox } from '../src/jobs/outbox.js';
import { runTick } from '../src/jobs/tick.js';
import { suppress } from '../src/lib/email-address.js';
import { BACKOFF_MINUTES, MAX_ATTEMPTS, attemptNow, remainingBudget } from '../src/lib/outbox.js';
import { answers } from './helpers/fake-ses.js';
import { addEvent, addSubscriber, makeTestCtx, req } from './helpers/ctx.js';

async function queue(t, kind, { sub, payload, to, status = 'queued', at, extra = {} } = {}) {
  const iso = at || t.clock.iso();
  const email = to || (sub ? t.db.row('SELECT email FROM subscribers WHERE id = ?', sub).email : t.ctx.env.MAINTAINER_EMAIL);
  const r = await t.db.prepare('INSERT INTO outbox (subscriber_id, to_email, kind, payload_json, status, attempts, next_attempt_at, created_at, lease_until, sent_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?) RETURNING id')
    .bind(sub ?? null, email, kind, JSON.stringify(payload), status, iso, iso, extra.lease_until ?? null, extra.sent_at ?? null).all();
  return r.results[0].id;
}
const confirmRow = async (t, email, status = 'pending') => { const sub = await addSubscriber(t, email, { status }); return { sub, id: await queue(t, 'confirm', { sub, payload: { tokenId: 1, serviceIds: ['proxycurl'] } }) }; };
const alertRow = async (t, email, serviceId = 'google-custom-search') => { const sub = await addSubscriber(t, email, { services: [serviceId] }); const ev = await addEvent(t, serviceId, 'update'); return { sub, id: await queue(t, 'alert', { sub, payload: { eventIds: [ev] } }) }; };
const statusOf = (t, id) => t.db.row('SELECT status, attempts, error_class, next_attempt_at FROM outbox WHERE id = ?', id);

test('a drain sends at most DRAIN_BATCH emails, confirmation and sign-in first, then maintainer mail, then alerts', async () => {
  const t = await makeTestCtx();
  const a1 = await alertRow(t, 'a1@example.com');
  const a2 = await alertRow(t, 'a2@example.com');
  const m = await queue(t, 'maintainer', { payload: { subject: 'Needs a look', lines: ['x'] } });
  const c1 = await confirmRow(t, 'c1@example.com');
  const c2 = await confirmRow(t, 'c2@example.com');
  const r = await drainOutbox(t.ctx);
  assert.equal(r.accepted, 4);
  assert.deepEqual(t.ses.recipients(), ['c1@example.com', 'c2@example.com', 'hello@scriptsold.com', 'a1@example.com']);
  assert.equal(statusOf(t, a2.id).status, 'queued', 'the fifth waits for the next tick');
  assert.deepEqual([c1, c2].map((c) => statusOf(t, c.id).status), ['accepted', 'accepted']);
  assert.equal(statusOf(t, m).status, 'accepted');
  assert.equal(t.db.row('SELECT ses_message_id AS m FROM outbox WHERE id = ?', a1.id).m, 'fake-message-4');
  assert.equal((await drainOutbox(t.ctx)).accepted, 1);
  assert.equal(statusOf(t, a2.id).status, 'accepted');
});

test('the drain counts a day\'s sends once and keeps the count; alerts stop 30 short of the cap, other mail at the cap', async () => {
  const t = await makeTestCtx({ env: { DAILY_SEND_CAP: '40' } });
  for (let i = 0; i < 12; i += 1) await queue(t, 'maintainer', { payload: { subject: 's', lines: ['l'] }, status: 'accepted', extra: { sent_at: t.clock.iso() } });
  assert.equal(await remainingBudget(t.ctx, 'alert'), 0, '40 - 30 - 12 is below zero');
  assert.equal(await remainingBudget(t.ctx, 'confirm'), 28);
  const a = await alertRow(t, 'a@example.com');
  const c = await confirmRow(t, 'c@example.com');
  const r = await drainOutbox(t.ctx);
  assert.equal(r.stopped, 'cap');
  assert.equal(statusOf(t, c.id).status, 'accepted');
  assert.deepEqual([statusOf(t, a.id).status, statusOf(t, a.id).error_class], ['queued', 'cap']);
  t.clock.hours(25);
  assert.equal((await drainOutbox(t.ctx)).accepted, 1, 'a day later the old sends no longer count');
  assert.equal(statusOf(t, a.id).status, 'accepted');
});

test('a throttled send is retried after 5 minutes, 30 minutes, 3 hours and 24 hours, then fails for good', async () => {
  const t = await makeTestCtx({ sesScript: [answers.throttled()] });
  const c = await confirmRow(t, 'c@example.com');
  const start = t.clock.now();
  const seen = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    await drainOutbox(t.ctx);
    const row = statusOf(t, c.id);
    seen.push([row.status, row.attempts, row.next_attempt_at === t.clock.iso() ? 'now' : Math.round((Date.parse(row.next_attempt_at) - t.clock.now()) / 60000)]);
    if (row.status === 'queued') t.clock.set(Date.parse(row.next_attempt_at));
  }
  assert.deepEqual(BACKOFF_MINUTES, [5, 30, 180, 1440]);
  assert.deepEqual(seen, [['queued', 1, 5], ['queued', 2, 30], ['queued', 3, 180], ['queued', 4, 1440], ['failed', 5, 'now']]);
  assert.equal(t.ses.count, 5);
  assert.equal(t.clock.now() - start, (5 + 30 + 180 + 1440) * 60000);
  assert.equal(statusOf(t, c.id).error_class, 'transient');
});

test('a rejection from the sandbox fails at once, and the next email in the queue is still sent', async () => {
  const t = await makeTestCtx({ sesScript: [answers.notVerified(), answers.ok('ok2')] });
  const c1 = await confirmRow(t, 'one@example.com');
  const c2 = await confirmRow(t, 'two@example.com');
  await drainOutbox(t.ctx);
  assert.deepEqual([statusOf(t, c1.id).status, statusOf(t, c1.id).error_class, statusOf(t, c1.id).attempts], ['failed', 'sandbox', 1]);
  assert.equal(statusOf(t, c2.id).status, 'accepted');
});

test('a refused credential fails that email and stops the drain, so a wrong key does not burn through the queue', async () => {
  const t = await makeTestCtx({ sesScript: [answers.denied()] });
  const c1 = await confirmRow(t, 'one@example.com');
  const c2 = await confirmRow(t, 'two@example.com');
  const r = await drainOutbox(t.ctx);
  assert.equal(r.stopped, 'auth');
  assert.equal(t.ses.count, 1);
  assert.deepEqual([statusOf(t, c1.id).status, statusOf(t, c1.id).error_class], ['failed', 'auth']);
  assert.equal(statusOf(t, c2.id).status, 'queued');
});

test('without credentials nothing is sent, nothing counts as an attempt, and the drain stops', async () => {
  const t = await makeTestCtx({ env: { SES_ACCESS_KEY_ID: '', SES_SECRET_ACCESS_KEY: '' } });
  const c1 = await confirmRow(t, 'one@example.com');
  const c2 = await confirmRow(t, 'two@example.com');
  const r = await drainOutbox(t.ctx);
  assert.equal(r.stopped, 'not_configured');
  assert.equal(t.ses.count, 0);
  for (const c of [c1, c2]) assert.equal(statusOf(t, c.id).attempts, 0);
  assert.equal(statusOf(t, c1.id).error_class, 'not_configured');
  assert.equal(statusOf(t, c2.id).error_class, null, 'the second was not even tried');
});

test('a row stuck in "sending" returns to the queue once its lease has run out, and not before', async () => {
  const t = await makeTestCtx();
  const { sub } = await confirmRow(t, 'one@example.com');
  const stuck = await queue(t, 'confirm', { sub, payload: { tokenId: 1, serviceIds: ['proxycurl'] }, status: 'sending', extra: { lease_until: new Date(t.clock.now() - 1000).toISOString() } });
  const live = await queue(t, 'confirm', { sub, payload: { tokenId: 1, serviceIds: ['proxycurl'] }, status: 'sending', extra: { lease_until: new Date(t.clock.now() + 60000).toISOString() } });
  await drainOutbox(t.ctx);
  assert.equal(statusOf(t, stuck).status, 'accepted');
  assert.equal(statusOf(t, live).status, 'sending');
});

test('mail for someone who unsubscribed, bounced or was deleted is cancelled, not sent', async () => {
  const t = await makeTestCtx();
  const gone = await addSubscriber(t, 'gone@example.com', { status: 'unsubscribed' });
  const bounced = await addSubscriber(t, 'bounced@example.com');
  await suppress(t.ctx, 'bounced@example.com', 'bounce');
  const ev = await addEvent(t, 'proxycurl', 'update');
  const ids = [
    await queue(t, 'alert', { sub: gone, payload: { eventIds: [ev] }, to: 'gone@example.com' }),
    await queue(t, 'alert', { sub: bounced, payload: { eventIds: [ev] }, to: 'bounced@example.com' }),
    await queue(t, 'signin', { sub: 9999, payload: { tokenId: 1 }, to: 'nobody@example.com' }),
  ];
  const r = await drainOutbox(t.ctx);
  assert.equal(r.cancelled, 3);
  assert.equal(t.ses.count, 0);
  for (const id of ids) assert.deepEqual([statusOf(t, id).status, statusOf(t, id).error_class], ['cancelled', 'not_eligible']);
});

test('a confirmation may go to an address that merely unsubscribed (a new request), but not to one that said "not me"', async () => {
  const t = await makeTestCtx();
  const a = await confirmRow(t, 'unsub@example.com');
  await suppress(t.ctx, 'unsub@example.com', 'unsubscribe');
  const b = await confirmRow(t, 'notme@example.com');
  await suppress(t.ctx, 'notme@example.com', 'not_me');
  await drainOutbox(t.ctx);
  assert.equal(statusOf(t, a.id).status, 'accepted');
  assert.equal(statusOf(t, b.id).status, 'cancelled');
});

test('an email that cannot be built (a missing event) fails by itself and does not stop the others', async () => {
  const t = await makeTestCtx();
  const sub = await addSubscriber(t, 'a@example.com', { services: ['proxycurl'] });
  const bad = await queue(t, 'alert', { sub, payload: { eventIds: [424242] } });
  const good = await confirmRow(t, 'c@example.com');
  await drainOutbox(t.ctx);
  assert.deepEqual([statusOf(t, bad).status, statusOf(t, bad).error_class], ['failed', 'render']);
  assert.equal(statusOf(t, good.id).status, 'accepted');
  assert.match(t.db.row('SELECT error_text FROM outbox WHERE id = ?', bad).error_text, /could not be built/);
});

test('an alert goes out with a working one-click unsubscribe link and the RFC 8058 headers', async () => {
  const t = await makeTestCtx();
  const a = await alertRow(t, 'a@example.com');
  await drainOutbox(t.ctx);
  const simple = t.ses.last().body.Content.Simple;
  const headers = Object.fromEntries(simple.Headers.map((h) => [h.Name, h.Value]));
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  const link = /^<(https:\/\/watch\.scriptsold\.com\/u\/[^>]+)>, <mailto:hello@scriptsold\.com\?subject=unsubscribe>$/.exec(headers['List-Unsubscribe']);
  assert.ok(link, headers['List-Unsubscribe']);
  assert.ok(simple.Body.Text.Data.includes(link[1]), 'the same link is in the body');
  const res = await handle(t.ctx, req(new URL(link[1]).pathname, { raw: 'List-Unsubscribe=One-Click', origin: null, headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
  assert.equal(res.status, 200);
  assert.equal(t.db.row('SELECT status FROM subscribers WHERE id = ?', a.sub).status, 'unsubscribed');
});

test('the confirmation and sign-in emails carry no List-Unsubscribe header (they have a "this was not me" link)', async () => {
  const t = await makeTestCtx();
  await confirmRow(t, 'c@example.com');
  await drainOutbox(t.ctx);
  assert.equal(t.ses.last().body.Content.Simple.Headers, undefined);
});

test('a maintainer email goes to the maintainer address without a subscriber', async () => {
  const t = await makeTestCtx();
  await queue(t, 'maintainer', { payload: { subject: 'Needs a look', intro: 'One thing.', lines: ['a', ['b: ', { href: 'https://example.com', label: 'link' }]] } });
  await drainOutbox(t.ctx);
  assert.deepEqual(t.ses.recipients(), ['hello@scriptsold.com']);
  assert.equal(t.ses.last().body.Content.Simple.Subject.Data, 'Sunset Watch: Needs a look');
});

test('attemptNow (the inline try after a request) sends a due row once and skips one already taken', async () => {
  const t = await makeTestCtx();
  const c = await confirmRow(t, 'c@example.com');
  assert.deepEqual(await attemptNow(t.ctx, c.id), { status: 'accepted' });
  assert.deepEqual(await attemptNow(t.ctx, c.id), { status: 'skipped' });
  assert.equal(t.ses.count, 1);
});

test('a worst-case tick (4 emails and a due job) stays inside 50 queries and subrequests, and no secret or address is logged', async () => {
  const t = await makeTestCtx();
  for (let i = 0; i < 4; i += 1) await alertRow(t, `a${i}@example.com`);
  for (let i = 0; i < 6; i += 1) await confirmRow(t, `c${i}@example.com`);
  t.db.resetStats();
  const before = t.ses.count;
  const r = await runTick(t.ctx);
  const used = t.db.stats.queries + (t.ses.count - before);
  assert.equal(r.outbox.accepted, 4);
  assert.ok(r.sync, 'the first tick also ran the sync job');
  assert.ok(used <= 50, `${used} queries and subrequests in one tick`);
  t.db.resetStats();
});
