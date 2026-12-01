// Checks that an Amazon SNS message really came from Amazon SNS, using only WebCrypto.
// How: the message names a certificate address; it must be https on sns.<region>.amazonaws.com, in the region of
// the topic. The certificate is fetched, its public key is read out of the DER bytes, and the message's signature is
// verified over the documented string. The topic must also be the one this Worker was told to expect.
// Limit, stated plainly: the certificate chain is not validated. Trust rests on the https connection to an
// amazonaws.com host and on the signature, which is what AWS's own sample code does too.
import { toBytes } from './crypto.js';
const SIGN_FIELDS = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  UnsubscribeConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
};
export const regionOfTopic = (arn) => {
  const m = /^arn:aws:sns:([a-z0-9-]+):\d{12}:[A-Za-z0-9_-]{1,256}$/.exec(String(arn || ''));
  return m ? m[1] : null;
};
// https://sns.<region>.amazonaws.com/... only, for the certificate and for the subscribe link.
export function isSnsUrl(value, region) {
  let u;
  try { u = new URL(value); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname === `sns.${region}.amazonaws.com`;
}
export function stringToSign(msg) {
  const fields = SIGN_FIELDS[msg.Type];
  if (!fields) return null;
  let s = '';
  for (const k of fields) {
    if (k === 'Subject' && msg.Subject === undefined) continue;
    if (typeof msg[k] !== 'string') return null;
    s += `${k}\n${msg[k]}\n`;
  }
  return s;
}
// ---- a very small DER reader: enough to walk a certificate to its SubjectPublicKeyInfo ----
function readTlv(bytes, at) {
  if (at + 2 > bytes.length) throw new Error('der');
  const tag = bytes[at];
  let len = bytes[at + 1];
  let head = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4 || at + 2 + n > bytes.length) throw new Error('der');
    len = 0;
    for (let i = 0; i < n; i += 1) len = len * 256 + bytes[at + 2 + i];
    head = 2 + n;
  }
  if (at + head + len > bytes.length) throw new Error('der');
  return { tag, start: at, valueStart: at + head, end: at + head + len };
}
// Certificate ::= SEQUENCE { tbsCertificate SEQUENCE { [0] version?, serial, sigAlg, issuer, validity, subject, spki, ... } ... }
export function spkiFromCertificate(der) {
  const cert = readTlv(der, 0);
  if (cert.tag !== 0x30) throw new Error('der');
  const tbs = readTlv(der, cert.valueStart);
  if (tbs.tag !== 0x30) throw new Error('der');
  let at = tbs.valueStart;
  let item = readTlv(der, at);
  if (item.tag === 0xa0) { at = item.end; item = readTlv(der, at); } // version
  for (let skip = 0; skip < 5; skip += 1) { // serial, signature algorithm, issuer, validity, subject
    at = item.end;
    item = readTlv(der, at);
  }
  if (item.tag !== 0x30) throw new Error('der');
  return der.slice(item.start, item.end);
}
export function pemToDer(pem) {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(pem);
  if (!m) throw new Error('pem');
  const bin = atob(m[1].replace(/\s+/g, ''));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
// -> { ok, reason }. Never throws. The reason is a fixed word, safe to log; it never carries a value from the message.
// Workers' fetch accepts only redirect 'follow' or 'manual' ('error' throws a TypeError): 'manual' returns a redirect as
// a 3xx answer, which is refused below like any answer that is not 200.
export async function checkSnsMessage(ctx, msg, expectedTopicArn) {
  const no = (reason) => ({ ok: false, reason });
  let step = 'fields';
  try {
    if (!msg || typeof msg !== 'object' || !expectedTopicArn) return no('fields');
    if (msg.TopicArn !== expectedTopicArn) return no('topic');
    const region = regionOfTopic(expectedTopicArn);
    if (!region) return no('topic');
    const hash = msg.SignatureVersion === '1' ? 'SHA-1' : msg.SignatureVersion === '2' ? 'SHA-256' : null;
    if (!hash) return no('version');
    if (typeof msg.SigningCertURL !== 'string' || !isSnsUrl(msg.SigningCertURL, region) || !/\.pem$/.test(new URL(msg.SigningCertURL).pathname)) return no('cert_url');
    const toSign = stringToSign(msg);
    if (toSign === null || typeof msg.Signature !== 'string') return no('fields');
    step = 'cert_fetch';
    const res = await ctx.fetch(msg.SigningCertURL, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (res.status !== 200) { await res.body?.cancel().catch(() => {}); return no('cert_status'); }
    step = 'cert_parse';
    const pem = (await res.text()).slice(0, 20000);
    const spki = spkiFromCertificate(pemToDer(pem));
    step = 'key_import';
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
    step = 'signature';
    const sig = Uint8Array.from(atob(msg.Signature), (c) => c.charCodeAt(0));
    return (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, toBytes(toSign))) ? { ok: true, reason: null } : no('signature');
  } catch {
    return no(`${step}_error`);
  }
}
// Returns true only when everything checks out.
export async function verifySnsMessage(ctx, msg, expectedTopicArn) {
  return (await checkSnsMessage(ctx, msg, expectedTopicArn)).ok;
}
