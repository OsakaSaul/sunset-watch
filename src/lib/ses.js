// Sends one email through the Amazon SES v2 HTTPS API (POST /v2/email/outbound-emails), signed with SigV4.
// ctx supplies env (settings and the two secrets), fetch and now, so tests can fake each of them.
// Nothing here logs. The result carries an error class and a short text made of the AWS error name and
// message only; the secret key, the signature and the request headers never appear in a result.
import { signRequest } from './sigv4.js';

const TIMEOUT_MS = 10000;

export function sesConfigured(env) {
  return Boolean(env && env.SES_ACCESS_KEY_ID && env.SES_SECRET_ACCESS_KEY);
}

export function amzDateOf(nowMs) {
  return new Date(nowMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// The JSON body of the SendEmail call. headers: extra message headers as { name: value }.
export function buildSendBody(env, { to, subject, text, html, headers = {} }) {
  const simple = {
    Subject: { Data: subject, Charset: 'UTF-8' },
    Body: { Text: { Data: text, Charset: 'UTF-8' }, Html: { Data: html, Charset: 'UTF-8' } },
  };
  const list = Object.entries(headers).map(([Name, Value]) => ({ Name, Value }));
  if (list.length) simple.Headers = list;
  const body = {
    FromEmailAddress: env.MAIL_FROM,
    ReplyToAddresses: [env.REPLY_TO || env.MAINTAINER_EMAIL],
    Destination: { ToAddresses: [to] },
    Content: { Simple: simple },
  };
  if (env.SES_CONFIG_SET) body.ConfigurationSetName = env.SES_CONFIG_SET;
  return body;
}

// Classes: sandbox (recipient not verified: permanent), permanent, auth (the credential is wrong: stop and tell the
// maintainer), transient (try again later), not_configured (no credential yet: nothing was sent, nothing counts).
export function classifyError(status, name, message) {
  const text = `${name} ${message}`;
  if (status === 400 && /not verified/i.test(text)) return 'sandbox';
  if (status === 401 || status === 403 || /UnrecognizedClient|InvalidSignature|SignatureDoesNotMatch|AccessDenied|ExpiredToken|InvalidClientTokenId/i.test(name)) return 'auth';
  if (status === 429 || /Throttl|TooManyRequests|LimitExceeded/i.test(name)) return 'transient';
  if (status >= 500) return 'transient';
  return 'permanent';
}

export async function sendEmail(ctx, message) {
  const { env } = ctx;
  if (!sesConfigured(env)) return { ok: false, class: 'not_configured', status: 0, name: 'NotConfigured', message: 'SES credentials are not set', errorText: 'NotConfigured: SES credentials are not set' };
  const region = env.SES_REGION;
  const url = `https://email.${region}.amazonaws.com/v2/email/outbound-emails`;
  const body = JSON.stringify(buildSendBody(env, message));
  const signed = await signRequest({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json' },
    body,
    region,
    service: 'ses',
    accessKeyId: env.SES_ACCESS_KEY_ID,
    secretAccessKey: env.SES_SECRET_ACCESS_KEY,
    amzDate: amzDateOf(ctx.now()),
  });
  let res;
  try {
    res = await ctx.fetch(url, { method: 'POST', headers: signed.headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { ok: false, class: 'transient', status: 0, name: 'NetworkError', message: 'the request to SES did not complete', errorText: 'NetworkError: the request to SES did not complete' };
  }
  const raw = await res.text().catch(() => '');
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (res.status === 200) return { ok: true, status: 200, messageId: data.MessageId || null };
  const name = String(res.headers.get('x-amzn-errortype') || data.__type || data.Type || `HTTP${res.status}`).replace(/^.*#/, '').replace(/:.*$/, '');
  const errMessage = String(data.message || data.Message || '').slice(0, 240);
  const scrub = (s) => s.split(env.SES_SECRET_ACCESS_KEY).join('[redacted]').split(env.SES_ACCESS_KEY_ID).join('[redacted]');
  return {
    ok: false,
    class: classifyError(res.status, name, errMessage),
    status: res.status,
    name: scrub(name),
    message: scrub(errMessage),
    errorText: scrub(`${name}: ${errMessage}`).slice(0, 300),
  };
}
