// Small helpers over WebCrypto (the same API in Workers and in Node 22). No dependencies.
const enc = new TextEncoder();

export function toBytes(v) {
  return v instanceof Uint8Array ? v : enc.encode(String(v));
}

export function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

// 32 random bytes as base64url (43 characters): for session cookie values.
export function randomToken() {
  return base64url(randomBytes(32));
}

export async function sha256(data) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', toBytes(data)));
}

export async function sha256Hex(data) {
  return bytesToHex(await sha256(data));
}

export async function hmacSha256(key, data) {
  const k = await crypto.subtle.importKey('raw', toBytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, toBytes(data)));
}

export async function hmacHex(key, data) {
  return bytesToHex(await hmacSha256(key, data));
}

// Compares two strings in time that does not depend on where they differ.
export function timingSafeEqual(a, b) {
  const x = toBytes(a);
  const y = toBytes(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i += 1) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
