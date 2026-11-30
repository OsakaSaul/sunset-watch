// SigV4 is checked against AWS's own published example (the "get-vanilla" case of the Signature Version 4 test
// suite), not only against itself. The key below is AWS's documented example key, not a real credential.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signRequest } from '../src/lib/sigv4.js';

const AWS_EXAMPLE = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service', amzDate: '20150830T123600Z' };

test('AWS published example (get-vanilla): canonical request hash and final signature match', async () => {
  const r = await signRequest({ method: 'GET', url: 'https://example.amazonaws.com/', ...AWS_EXAMPLE });
  assert.equal(r.canonicalRequestHash, 'bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
  assert.equal(r.signature, '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(r.headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
});

test('the signature depends on the body, the method, the path, the query, the region and the date', async () => {
  const base = { method: 'POST', url: 'https://email.us-east-2.amazonaws.com/v2/email/outbound-emails', headers: { 'content-type': 'application/json' }, body: '{"a":1}', ...AWS_EXAMPLE, region: 'us-east-2', service: 'ses' };
  const sig = async (over) => (await signRequest({ ...base, ...over })).signature;
  const s0 = await sig({});
  assert.equal(await sig({}), s0, 'deterministic');
  for (const over of [{ body: '{"a":2}' }, { method: 'PUT' }, { url: 'https://email.us-east-2.amazonaws.com/v2/email/other' }, { url: `${base.url}?x=1` }, { region: 'us-east-1' }, { amzDate: '20150830T123601Z' }, { secretAccessKey: 'another' }]) {
    assert.notEqual(await sig(over), s0, JSON.stringify(over).slice(0, 40));
  }
});

test('header names and order do not matter, and values are trimmed', async () => {
  const a = await signRequest({ method: 'POST', url: 'https://x.amazonaws.com/', headers: { 'Content-Type': ' application/json ', 'X-Foo': 'a  b' }, body: 'z', ...AWS_EXAMPLE });
  const b = await signRequest({ method: 'POST', url: 'https://x.amazonaws.com/', headers: { 'x-foo': 'a b', 'content-type': 'application/json' }, body: 'z', ...AWS_EXAMPLE });
  assert.equal(a.signature, b.signature);
  assert.match(a.headers.authorization, /SignedHeaders=content-type;host;x-amz-date;x-foo,/);
});

test('query parameters are sorted before signing', async () => {
  const a = await signRequest({ method: 'GET', url: 'https://x.amazonaws.com/?b=2&a=1', ...AWS_EXAMPLE });
  const b = await signRequest({ method: 'GET', url: 'https://x.amazonaws.com/?a=1&b=2', ...AWS_EXAMPLE });
  assert.equal(a.signature, b.signature);
});

test('the secret key is not in what signRequest returns', async () => {
  const r = await signRequest({ method: 'GET', url: 'https://example.amazonaws.com/', ...AWS_EXAMPLE });
  assert.ok(!JSON.stringify(r).includes(AWS_EXAMPLE.secretAccessKey));
});
