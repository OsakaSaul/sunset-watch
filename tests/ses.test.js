import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSendBody, classifyError, sendEmail, sesConfigured, amzDateOf } from '../src/lib/ses.js';
import { answers, createFakeSes } from './helpers/fake-ses.js';
import { createClock } from './helpers/clock.js';
import { spyConsole } from './helpers/console-spy.js';

const KEY_ID = 'TESTKEYID0000000000';
const SECRET = 'test-secret-key-not-real-0000000000';
const env = (over = {}) => ({
  SES_ACCESS_KEY_ID: KEY_ID,
  SES_SECRET_ACCESS_KEY: SECRET,
  SES_REGION: 'us-east-2',
  MAIL_FROM: 'Sunset Watch <hello@scriptsold.com>',
  MAINTAINER_EMAIL: 'hello@scriptsold.com',
  SES_CONFIG_SET: '',
  ...over,
});
const message = { to: 'person@example.com', subject: 'Hello', text: 'plain', html: '<p>html</p>', headers: { 'List-Unsubscribe': '<https://watch.scriptsold.com/u/x>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
const mk = (script, e = env()) => {
  const ses = createFakeSes(script);
  const clock = createClock('2026-12-01T00:00:00.000Z');
  return { ses, ctx: { env: e, fetch: ses.fetch, now: clock.now } };
};

test('the request goes to the SES v2 address of the region, signed, with the body of the design', async () => {
  const { ses, ctx } = mk();
  const r = await sendEmail(ctx, message);
  assert.deepEqual([r.ok, r.messageId], [true, 'fake-message-1']);
  const req = ses.last();
  assert.equal(req.url, 'https://email.us-east-2.amazonaws.com/v2/email/outbound-emails');
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(req.headers['x-amz-date'], '20261201T000000Z');
  assert.match(req.headers.authorization, new RegExp(`^AWS4-HMAC-SHA256 Credential=${KEY_ID}/20261201/us-east-2/ses/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$`));
  assert.deepEqual(req.body, {
    FromEmailAddress: 'Sunset Watch <hello@scriptsold.com>',
    ReplyToAddresses: ['hello@scriptsold.com'],
    Destination: { ToAddresses: ['person@example.com'] },
    Content: { Simple: {
      Subject: { Data: 'Hello', Charset: 'UTF-8' },
      Body: { Text: { Data: 'plain', Charset: 'UTF-8' }, Html: { Data: '<p>html</p>', Charset: 'UTF-8' } },
      Headers: [{ Name: 'List-Unsubscribe', Value: '<https://watch.scriptsold.com/u/x>' }, { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }],
    } },
  });
});

test('the configuration set is sent only when one is set; no headers means no Headers field', () => {
  assert.equal(buildSendBody(env(), { ...message, headers: {} }).ConfigurationSetName, undefined);
  assert.equal(buildSendBody(env(), { ...message, headers: {} }).Content.Simple.Headers, undefined);
  assert.equal(buildSendBody(env({ SES_CONFIG_SET: 'sunset-watch' }), message).ConfigurationSetName, 'sunset-watch');
  assert.deepEqual(buildSendBody(env({ REPLY_TO: 'reply@scriptsold.com' }), message).ReplyToAddresses, ['reply@scriptsold.com']);
});

test('the secret key is in no part of what is sent: not the URL, the headers or the body', async () => {
  const { ses, ctx } = mk();
  await sendEmail(ctx, message);
  const req = ses.last();
  assert.ok(!JSON.stringify(req).includes(SECRET));
});

const cases = [
  ['not verified (the sandbox)', answers.notVerified(), 'sandbox', 400, 'MessageRejected'],
  ['another rejection', answers.rejected(), 'permanent', 400, 'MessageRejected'],
  ['throttled', answers.throttled(), 'transient', 429, 'TooManyRequestsException'],
  ['a server error', answers.server(), 'transient', 500, 'InternalFailure'],
  ['a wrong credential', answers.denied(), 'auth', 403, 'UnrecognizedClientException'],
];
for (const [name, answer, cls, status, errName] of cases) {
  test(`error class for ${name}: ${cls}`, async () => {
    const { ctx } = mk([answer]);
    const r = await sendEmail(ctx, message);
    assert.equal(r.ok, false);
    assert.equal(r.class, cls);
    assert.equal(r.status, status);
    assert.equal(r.name, errName);
    assert.match(r.errorText, new RegExp(`^${errName}: `));
    assert.ok(r.errorText.length <= 300);
  });
}

test('a network error is transient and says nothing about the request', async () => {
  const { ctx } = mk(['network']);
  const r = await sendEmail(ctx, message);
  assert.deepEqual([r.ok, r.class, r.status], [false, 'transient', 0]);
  assert.equal(r.errorText, 'NetworkError: the request to SES did not complete');
});

test('classifyError covers the documented cases', () => {
  assert.equal(classifyError(400, 'MessageRejected', 'Email address is not verified.'), 'sandbox');
  assert.equal(classifyError(400, 'BadRequestException', 'x'), 'permanent');
  assert.equal(classifyError(400, 'AccountSuspendedException', 'x'), 'permanent');
  assert.equal(classifyError(404, 'NotFoundException', 'config set'), 'permanent');
  assert.equal(classifyError(400, 'ThrottlingException', 'x'), 'transient');
  assert.equal(classifyError(503, 'ServiceUnavailable', 'x'), 'transient');
  assert.equal(classifyError(400, 'InvalidSignatureException', 'x'), 'auth');
  assert.equal(classifyError(403, 'AccessDeniedException', 'x'), 'auth');
});

test('without the two secrets nothing is sent and the class is not_configured', async () => {
  for (const e of [env({ SES_ACCESS_KEY_ID: undefined }), env({ SES_SECRET_ACCESS_KEY: '' }), env({ SES_ACCESS_KEY_ID: '', SES_SECRET_ACCESS_KEY: '' })]) {
    const { ses, ctx } = mk(undefined, e);
    const r = await sendEmail(ctx, message);
    assert.deepEqual([r.ok, r.class], [false, 'not_configured']);
    assert.equal(ses.count, 0);
    assert.equal(sesConfigured(e), false);
  }
  assert.equal(sesConfigured(env()), true);
});

test('an error message that echoes a credential is scrubbed before it can be stored', async () => {
  const { ctx } = mk([{ status: 403, body: { message: `The key ${KEY_ID} with secret ${SECRET} is bad` }, headers: { 'x-amzn-errortype': 'InvalidSignatureException:' } }]);
  const r = await sendEmail(ctx, message);
  assert.equal(r.class, 'auth');
  assert.ok(!JSON.stringify(r).includes(SECRET));
  assert.ok(!JSON.stringify(r).includes(KEY_ID));
  assert.match(r.errorText, /\[redacted\]/);
});

test('across every outcome, no secret, key id or signature reaches a result or the console', async () => {
  const spy = spyConsole();
  const seen = [];
  try {
    for (const script of [undefined, [answers.notVerified()], [answers.throttled()], [answers.server()], [answers.denied()], ['network']]) {
      const { ctx, ses } = mk(script);
      const r = await sendEmail(ctx, message);
      seen.push(JSON.stringify(r));
      const sig = ses.count ? ses.last().headers.authorization.split('Signature=')[1] : null;
      if (sig) seen.push(`sig:${sig}`);
    }
  } finally {
    spy.restore();
  }
  assert.deepEqual(spy.lines, [], 'sendEmail never writes to the console');
  const results = seen.filter((s) => !s.startsWith('sig:')).join('\n');
  assert.ok(!results.includes(SECRET) && !results.includes(KEY_ID));
  for (const s of seen.filter((x) => x.startsWith('sig:'))) assert.ok(!results.includes(s.slice(4)), 'a signature is not in any result');
});

test('amzDateOf formats a time the way SigV4 wants it', () => {
  assert.equal(amzDateOf(Date.parse('2026-12-01T09:08:07.123Z')), '20261201T090807Z');
});
