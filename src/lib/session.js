// Sessions: the cookie value is random and only its SHA-256 is stored.
import { parseCookies, SESSION_COOKIE, SESSION_SECONDS } from './http.js';
import { randomToken, sha256Hex } from './crypto.js';
import { nowIso, plusMs } from './time.js';

export async function createSession(ctx, subscriberId) {
  const value = randomToken();
  await ctx.db.prepare('INSERT INTO sessions (hash, subscriber_id, expires_at) VALUES (?, ?, ?)').bind(await sha256Hex(value), subscriberId, plusMs(ctx, SESSION_SECONDS * 1000)).run();
  return value;
}

// The confirmed subscriber for this request's cookie, or null.
export async function sessionSubscriber(ctx, request) {
  const value = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  return ctx.db.prepare("SELECT s.* FROM sessions x JOIN subscribers s ON s.id = x.subscriber_id WHERE x.hash = ? AND x.expires_at > ? AND s.status = 'confirmed'").bind(await sha256Hex(value), nowIso(ctx)).first();
}

export async function destroySession(ctx, request) {
  const value = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (value) await ctx.db.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha256Hex(value)).run();
}
