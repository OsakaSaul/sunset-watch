// Confirm, sign-in and unsubscribe tokens. None of them is stored: a token is "<id>.<MAC>" where the MAC is an
// HMAC-SHA-256, keyed with APP_SECRET, over the purpose, the id and the subscriber. So the email can be built
// when it is sent, a copy of the database cannot forge a token, and a token cannot be changed without the secret.
// Single use and expiry are enforced by the `tokens` row (used_at, expires_at), not by the token itself.
// Never rotate APP_SECRET while old emails matter: every unsubscribe link depends on it.
import { base64url, hmacSha256, timingSafeEqual } from './crypto.js';

const TOKEN_RE = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

async function mac(secret, purpose, id, subscriberId) {
  return base64url(await hmacSha256(secret, `sunset-watch:${purpose}:${id}:${subscriberId}`));
}

// purpose: 'confirm' | 'signin' | 'unsub'. For 'unsub' the id is the subscriber id.
export async function mintToken(secret, purpose, id, subscriberId = id) {
  if (!secret) throw new Error('APP_SECRET is not set');
  return `${id}.${await mac(secret, purpose, id, subscriberId)}`;
}

// The row id in a token, or null if the text is not shaped like a token. Does not prove it is genuine.
export function parseToken(token) {
  const m = typeof token === 'string' ? TOKEN_RE.exec(token) : null;
  return m ? { id: Number(m[1]), mac: m[2] } : null;
}

// True only if the token was made with this secret for this purpose, id and subscriber.
export async function verifyToken(secret, purpose, token, subscriberId) {
  const p = parseToken(token);
  if (!p || !secret) return false;
  return timingSafeEqual(p.mac, await mac(secret, purpose, p.id, subscriberId ?? p.id));
}
