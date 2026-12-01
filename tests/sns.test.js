// What this proves: the key-reading and signature-checking code, with a key made on the spot and a hand-built minimal
// certificate structure. It does not prove anything about AWS's real certificate. That is a live check (S13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleSesEvents } from '../src/api/ses-events.js';
import { spkiFromCertificate, stringToSign, isSnsUrl, regionOfTopic, verifySnsMessage } from '../src/lib/sns.js';
import { suppressionReason } from '../src/lib/email-address.js';
import { createFakePages } from './helpers/fake-pages.js';
import { makeTestCtx, addSubscriber } from './helpers/ctx.js';
import { spyConsole } from './helpers/console-spy.js';

const TOPIC = 'arn:aws:sns:us-east-2:123456789012:sunset-watch-events';
const CERT_URL = 'https://sns.us-east-2.amazonaws.com/SimpleNotificationService-test.pem';
// ---- tiny DER writer ----
const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const tlv = (tag, bytes) => Uint8Array.from([tag, ...len(bytes.length), ...bytes]);
const cat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const seq = (...parts) => tlv(0x30, cat(...parts));
function buildCertificate(spki, { withVersion = true } = {}) {
  const oid = tlv(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]);
  const name = seq(tlv(0x31, seq(tlv(0x06, [0x55, 0x04, 0x03]), tlv(0x0c, [0x61]))));
  const validity = seq(tlv(0x17, [...'261201000000Z'].map((c) => c.charCodeAt(0))), tlv(0x17, [...'361201000000Z'].map((c) => c.charCodeAt(0))));
  const tbs = seq(...(withVersion ? [tlv(0xa0, tlv(0x02, [2]))] : []), tlv(0x02, [1, 2, 3]), seq(oid, tlv(0x05, [])), name, validity, name, spki);
  return seq(tbs, seq(oid, tlv(0x05, [])), tlv(0x03, [0, 1, 2, 3]));
}
const pem = (der) => `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der)).match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

let keys;
async function setupKeys() {
  if (keys) return keys;
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  keys = { pair, spki };
  return keys;
}
async function signed(fields, { version = '2', topic = TOPIC, certUrl = CERT_URL } = {}) {
  const { pair } = await setupKeys();
  const msg = { Type: 'Notification', MessageId: 'm-1', TopicArn: topic, Timestamp: '2026-12-01T00:00:00.000Z', SignatureVersion: version, SigningCertURL: certUrl, ...fields };
  const data = new TextEncoder().encode(stringToSign(msg));
  // SHA-1 for version 1: sign with a key imported for SHA-1
  let key = pair.privateKey;
  if (version === '1') {
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
    key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-1' }, false, ['sign']);
  }
  msg.Signature = b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data));
  return msg;
}
async function world(over = {}) {
  const t = await makeTestCtx({ env: { SNS_TOPIC_ARN: TOPIC, ...over } });
  const { spki } = await setupKeys();
  const pages = createFakePages({ [CERT_URL]: { status: 200, body: pem(buildCertificate(spki)), headers: { 'content-type': 'application/x-pem-file' } } });
  t.ctx.fetch = pages.fetch;
  return { t, pages };
}
const post = (body) => new Request('https://watch.scriptsold.com/ses/events', { method: 'POST', headers: { 'content-type': 'text/plain; charset=UTF-8' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const bounce = (type, ...emails) => JSON.stringify({ notificationType: 'Bounce', bounce: { bounceType: type, bouncedRecipients: emails.map((e) => ({ emailAddress: e })) } });

test('the DER reader finds the public key in a certificate with and without a version field', async () => {
  const { spki } = await setupKeys();
  assert.deepEqual([...spkiFromCertificate(buildCertificate(spki))], [...spki]);
  assert.deepEqual([...spkiFromCertificate(buildCertificate(spki, { withVersion: false }))], [...spki]);
  assert.throws(() => spkiFromCertificate(Uint8Array.from([1, 2, 3])));
  assert.throws(() => spkiFromCertificate(Uint8Array.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff])));
});

test('certificate and topic address checks', () => {
  assert.ok(isSnsUrl(CERT_URL, 'us-east-2'));
  for (const bad of ['http://sns.us-east-2.amazonaws.com/a.pem', 'https://sns.us-east-1.amazonaws.com/a.pem', 'https://evil.example.com/a.pem', 'https://sns.us-east-2.amazonaws.com.evil.com/a.pem', 'https://user@sns.us-east-2.amazonaws.com/a.pem', 'https://sns.us-east-2.amazonaws.com:8443/a.pem', 'not a url']) assert.ok(!isSnsUrl(bad, 'us-east-2'), bad);
  assert.equal(regionOfTopic(TOPIC), 'us-east-2');
  assert.equal(regionOfTopic('arn:aws:sqs:us-east-2:123456789012:q'), null);
});

test('a message signed with the key is accepted (versions 1 and 2) and the subject is part of the signed text', async () => {
  const { t } = await world();
  for (const version of ['1', '2']) {
    assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'hello' }, { version }), TOPIC), true, `v${version}`);
  }
  assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'hello', Subject: 's' }), TOPIC), true);
  const withSubject = await signed({ Message: 'hello', Subject: 's' });
  assert.equal(await verifySnsMessage(t.ctx, { ...withSubject, Subject: 'other' }, TOPIC), false);
});

test('a changed message, a wrong topic, a bad certificate address and an unknown version are rejected', async () => {
  const { t, pages } = await world();
  const good = await signed({ Message: 'hello' });
  assert.equal(await verifySnsMessage(t.ctx, { ...good, Message: 'hellO' }, TOPIC), false);
  assert.equal(await verifySnsMessage(t.ctx, { ...good, Signature: good.Signature.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }, TOPIC), false);
  const other = 'arn:aws:sns:us-east-2:123456789012:other-topic';
  assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'x' }, { topic: other }), TOPIC), false);
  pages.calls.length = 0;
  for (const certUrl of ['https://evil.example.com/a.pem', 'http://sns.us-east-2.amazonaws.com/a.pem', 'https://sns.us-east-2.amazonaws.com/a.txt']) {
    assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'x' }, { certUrl }), TOPIC), false);
  }
  assert.equal(pages.calls.length, 0, 'a bad certificate address is never fetched');
  assert.equal(await verifySnsMessage(t.ctx, { ...good, SignatureVersion: '3' }, TOPIC), false);
  assert.equal(await verifySnsMessage(t.ctx, { ...good, Type: 'Other' }, TOPIC), false);
  assert.equal(await verifySnsMessage(t.ctx, null, TOPIC), false);
  assert.equal(await verifySnsMessage(t.ctx, good, ''), false);
});

test('a signature from a different key is rejected', async () => {
  const { t } = await world();
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const msg = await signed({ Message: 'hello' });
  msg.Signature = b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', other.privateKey, new TextEncoder().encode(stringToSign(msg))));
  assert.equal(await verifySnsMessage(t.ctx, msg, TOPIC), false);
});

test('a certificate that cannot be fetched or read makes the message unverified', async () => {
  const { t, pages } = await world();
  pages.set(CERT_URL, { status: 500, body: 'no' });
  assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'x' }), TOPIC), false);
  pages.set(CERT_URL, { status: 200, body: 'garbage' });
  assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'x' }), TOPIC), false);
  pages.set(CERT_URL, 'network');
  assert.equal(await verifySnsMessage(t.ctx, await signed({ Message: 'x' }), TOPIC), false);
});

// ---- the endpoint ----
test('without a configured topic the endpoint does not exist', async () => {
  const { t } = await world({ SNS_TOPIC_ARN: '' });
  assert.equal((await handleSesEvents(t.ctx, post({ Type: 'Notification' }))).status, 404);
});

test('a Permanent bounce suppresses, marks the subscriber, removes the list and cancels queued mail', async () => {
  const { t } = await world();
  const id = await addSubscriber(t, 'dead@example.com', { services: ['proxycurl'] });
  const other = await addSubscriber(t, 'fine@example.com', { services: ['proxycurl'] });
  const iso = t.clock.iso();
  for (const to of ['dead@example.com', 'fine@example.com']) await t.db.prepare("INSERT INTO outbox (to_email, kind, payload_json, status, next_attempt_at, created_at) VALUES (?, 'alert', '{}', 'queued', ?, ?)").bind(to, iso, iso).run();
  const res = await handleSesEvents(t.ctx, post(await signed({ Message: bounce('Permanent', 'Dead@Example.com') })));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(await suppressionReason(t.ctx, 'dead@example.com'), 'bounce');
  assert.equal(t.db.row('SELECT status FROM subscribers WHERE id = ?', id).status, 'bounced');
  assert.equal(t.db.count('watches', 'subscriber_id = ?', id), 0);
  assert.equal(t.db.row("SELECT status FROM outbox WHERE to_email = 'dead@example.com'").status, 'cancelled');
  assert.equal(t.db.row("SELECT status FROM outbox WHERE to_email = 'fine@example.com'").status, 'queued');
  assert.equal(t.db.row('SELECT status FROM subscribers WHERE id = ?', other).status, 'confirmed');
});

test('a complaint suppresses, and works with the event-publishing field names too', async () => {
  const { t } = await world();
  await addSubscriber(t, 'angry@example.com', { services: ['proxycurl'] });
  const msg = await signed({ Message: JSON.stringify({ eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: 'angry@example.com' }] } }) });
  assert.equal((await handleSesEvents(t.ctx, post(msg))).status, 200);
  assert.equal(await suppressionReason(t.ctx, 'angry@example.com'), 'complaint');
  assert.equal(t.db.row("SELECT status FROM subscribers WHERE email = 'angry@example.com'").status, 'complained');
});

test('a bounce for an address that is not a subscriber still suppresses it', async () => {
  const { t } = await world();
  await handleSesEvents(t.ctx, post(await signed({ Message: bounce('Permanent', 'stranger@example.com') })));
  assert.equal(await suppressionReason(t.ctx, 'stranger@example.com'), 'bounce');
});

test('a Transient bounce, a delivery and a non-JSON message do nothing', async () => {
  const { t } = await world();
  await addSubscriber(t, 'slow@example.com', { services: ['proxycurl'] });
  for (const m of [bounce('Transient', 'slow@example.com'), JSON.stringify({ notificationType: 'Delivery', delivery: { recipients: ['slow@example.com'] } }), 'not json']) {
    const res = await handleSesEvents(t.ctx, post(await signed({ Message: m })));
    assert.equal(res.status, 200);
  }
  assert.equal(await suppressionReason(t.ctx, 'slow@example.com'), null);
  assert.equal(t.db.row("SELECT status FROM subscribers WHERE email = 'slow@example.com'").status, 'confirmed');
});

test('a forged or replayed-with-changes message changes nothing and answers 403', async () => {
  const { t } = await world();
  await addSubscriber(t, 'safe@example.com', { services: ['proxycurl'] });
  const good = await signed({ Message: bounce('Permanent', 'x@example.com') });
  const forged = { ...good, Message: bounce('Permanent', 'safe@example.com') };
  assert.equal((await handleSesEvents(t.ctx, post(forged))).status, 403);
  assert.equal(await suppressionReason(t.ctx, 'safe@example.com'), null);
  const wrongTopic = await signed({ Message: bounce('Permanent', 'safe@example.com') }, { topic: 'arn:aws:sns:us-east-2:123456789012:evil' });
  assert.equal((await handleSesEvents(t.ctx, post(wrongTopic))).status, 403);
  assert.equal(await suppressionReason(t.ctx, 'safe@example.com'), null);
});

test('bad bodies: not JSON, an unknown type, an unsubscribe confirmation, too large', async () => {
  const { t } = await world();
  assert.equal((await handleSesEvents(t.ctx, post('{{'))).status, 400);
  assert.equal((await handleSesEvents(t.ctx, post([1]))).status, 400);
  assert.equal((await handleSesEvents(t.ctx, post({ Type: 'UnsubscribeConfirmation' }))).status, 400);
  assert.equal((await handleSesEvents(t.ctx, post({ Type: 'Nope' }))).status, 400);
  assert.equal((await handleSesEvents(t.ctx, post('x'.repeat(300 * 1024)))).status, 413);
});

test('a subscription confirmation is answered by fetching its link, only on an SNS host', async () => {
  const { t, pages } = await world();
  const link = 'https://sns.us-east-2.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=y';
  pages.set(link, { status: 200, body: '<ok/>' });
  const conf = await signed({ Type: 'SubscriptionConfirmation', Message: 'You have chosen to subscribe', SubscribeURL: link, Token: 'abc' });
  assert.equal((await handleSesEvents(t.ctx, post(conf))).status, 200);
  assert.ok(pages.calls.some((c) => c.url === link));
  const evil = await signed({ Type: 'SubscriptionConfirmation', Message: 'm', SubscribeURL: 'https://evil.example.com/confirm', Token: 'abc' });
  pages.calls.length = 0;
  assert.equal((await handleSesEvents(t.ctx, post(evil))).status, 400);
  assert.ok(!pages.calls.some((c) => c.url.includes('evil')));
});

test('nothing from the message is written to the console', async () => {
  const { t } = await world();
  const spy = spyConsole();
  try {
    await handleSesEvents(t.ctx, post(await signed({ Message: bounce('Permanent', 'quiet@example.com') })));
    await handleSesEvents(t.ctx, post({ Type: 'Notification', Message: 'quiet@example.com' }));
  } finally {
    spy.restore();
  }
  assert.ok(!spy.text().includes('quiet@example.com'));
});

test('the clean-up job removes a bounced row after 24 hours; the suppression stays', async () => {
  const { t } = await world();
  await addSubscriber(t, 'gone@example.com', { services: ['proxycurl'] });
  await handleSesEvents(t.ctx, post(await signed({ Message: bounce('Permanent', 'gone@example.com') })));
  const { cleanupJob } = await import('../src/jobs/cleanup.js');
  await cleanupJob.run(t.ctx);
  assert.equal(t.db.count('subscribers', "email = 'gone@example.com'"), 1);
  t.clock.hours(25);
  await cleanupJob.run(t.ctx);
  assert.equal(t.db.count('subscribers', "email = 'gone@example.com'"), 0);
  assert.equal(await suppressionReason(t.ctx, 'gone@example.com'), 'bounce');
});

test('Workers rule: no code asks fetch for redirect "error" (Workers throws on it; this is what kept the subscription pending)', async () => {
  const { readdirSync, statSync, readFileSync: rf } = await import('node:fs');
  const { join: j } = await import('node:path');
  const { fileURLToPath: f2p } = await import('node:url');
  const root = j(f2p(import.meta.url), '..', '..');
  const hits = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = j(d, n); if (statSync(p).isDirectory()) { if (!['node_modules', 'generated', 'engine'].includes(n)) walk(p); } else if (/\.(m?js)$/.test(n) && /redirect:\s*['"]error['"]/.test(rf(p, 'utf8'))) hits.push(p); } };
  for (const d of ['src', 'guard', 'scripts', 'public']) walk(j(root, d));
  assert.deepEqual(hits, []);
});

test('the confirmation is answered through a fetch that Workers accepts, and the log says it was confirmed, with no value from the message', async () => {
  const { t, pages } = await world();
  const link = 'https://sns.us-east-2.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=secret-token-value';
  pages.set(link, { status: 200, body: '<ok/>' });
  const conf = await signed({ Type: 'SubscriptionConfirmation', Message: 'You have chosen to subscribe', SubscribeURL: link, Token: 'secret-token-value' });
  const spy = spyConsole();
  let res;
  try { res = await handleSesEvents(t.ctx, post(conf)); } finally { spy.restore(); }
  assert.equal(res.status, 200);
  assert.ok(pages.calls.filter((c) => c.url === link).every((c) => c.init.redirect === 'manual'));
  assert.ok(pages.calls.filter((c) => c.url === CERT_URL).every((c) => c.init.redirect === 'manual'));
  assert.deepEqual(spy.lines, ['sns_subscription_confirmed 200']);
  assert.ok(!spy.text().includes('secret-token-value'));
});

test('a rejected message logs one fixed reason word, and a redirected certificate is refused', async () => {
  const { checkSnsMessage } = await import('../src/lib/sns.js');
  const { t, pages } = await world();
  const good = await signed({ Message: 'x' });
  assert.deepEqual(await checkSnsMessage(t.ctx, good, TOPIC), { ok: true, reason: null });
  assert.equal((await checkSnsMessage(t.ctx, { ...good, TopicArn: 'arn:aws:sns:us-east-2:123456789012:other' }, TOPIC)).reason, 'topic');
  assert.equal((await checkSnsMessage(t.ctx, { ...good, SignatureVersion: '9' }, TOPIC)).reason, 'version');
  assert.equal((await checkSnsMessage(t.ctx, { ...good, SigningCertURL: 'https://evil.example.com/a.pem' }, TOPIC)).reason, 'cert_url');
  assert.equal((await checkSnsMessage(t.ctx, { ...good, Message: 'changed' }, TOPIC)).reason, 'signature');
  pages.set(CERT_URL, { status: 302, location: 'https://evil.example.com/a.pem' });
  assert.equal((await checkSnsMessage(t.ctx, good, TOPIC)).reason, 'cert_status');
  pages.set(CERT_URL, { status: 200, body: 'not a certificate' });
  assert.equal((await checkSnsMessage(t.ctx, good, TOPIC)).reason, 'cert_parse_error');
  const spy = spyConsole();
  try { await handleSesEvents(t.ctx, post({ ...good, Message: 'changed' })); } finally { spy.restore(); }
  assert.match(spy.lines[0], /^sns_rejected Notification cert_parse_error$/);
});
