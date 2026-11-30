import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintToken, parseToken, verifyToken } from '../src/lib/tokens.js';
import { base64url, bytesToHex, hexToBytes, randomBytes, randomToken, sha256Hex, timingSafeEqual } from '../src/lib/crypto.js';

const SECRET = 'test-app-secret-not-real-0123456789';

test('a token is "<id>.<43 characters>" and is the same every time it is built (so the email can be rebuilt)', async () => {
  const a = await mintToken(SECRET, 'confirm', 7, 42);
  const b = await mintToken(SECRET, 'confirm', 7, 42);
  assert.equal(a, b);
  assert.match(a, /^7\.[A-Za-z0-9_-]{43}$/);
});

test('a token verifies for the same purpose, id and subscriber, and for nothing else', async () => {
  const t = await mintToken(SECRET, 'signin', 9, 42);
  assert.equal(await verifyToken(SECRET, 'signin', t, 42), true);
  assert.equal(await verifyToken(SECRET, 'confirm', t, 42), false, 'another purpose');
  assert.equal(await verifyToken(SECRET, 'signin', t, 43), false, 'another subscriber');
  assert.equal(await verifyToken('another-secret', 'signin', t, 42), false, 'another secret');
  assert.equal(await verifyToken(SECRET, 'signin', t.replace(/^9\./, '10.'), 42), false, 'another id');
});

test('a changed or malformed token never verifies', async () => {
  const t = await mintToken(SECRET, 'confirm', 1, 1);
  const flipped = `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(await verifyToken(SECRET, 'confirm', flipped, 1), false);
  for (const junk of ['', 'abc', '1.', '.abc', '1.short', `x.${'A'.repeat(43)}`, `1.${'A'.repeat(44)}`, null, undefined, 42, `${'9'.repeat(13)}.${'A'.repeat(43)}`]) {
    assert.equal(await verifyToken(SECRET, 'confirm', junk, 1), false, String(junk));
    assert.equal(parseToken(junk), null, String(junk));
  }
  assert.deepEqual(parseToken(t), { id: 1, mac: t.split('.')[1] });
});

test('an unsubscribe token is the subscriber id and a MAC, and no row is needed', async () => {
  const t = await mintToken(SECRET, 'unsub', 5);
  assert.equal(parseToken(t).id, 5);
  assert.equal(await verifyToken(SECRET, 'unsub', t, 5), true);
  assert.equal(await verifyToken(SECRET, 'unsub', await mintToken(SECRET, 'unsub', 6), 5), false);
});

test('minting without a secret throws instead of producing a forgeable token', async () => {
  await assert.rejects(mintToken('', 'confirm', 1), /APP_SECRET/);
  await assert.rejects(mintToken(undefined, 'confirm', 1), /APP_SECRET/);
  assert.equal(await verifyToken('', 'confirm', `1.${'A'.repeat(43)}`, 1), false);
});

test('crypto helpers: hex, base64url, random, sha256, timing-safe compare', async () => {
  assert.equal(bytesToHex(new Uint8Array([0, 15, 255])), '000fff');
  assert.deepEqual([...hexToBytes('000fff')], [0, 15, 255]);
  assert.equal(base64url(new Uint8Array([251, 255, 254])), '-__-');
  assert.equal(randomBytes(16).length, 16);
  const a = randomToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, randomToken());
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(timingSafeEqual('abc', 'abc'), true);
  assert.equal(timingSafeEqual('abc', 'abd'), false);
  assert.equal(timingSafeEqual('abc', 'abcd'), false);
});
