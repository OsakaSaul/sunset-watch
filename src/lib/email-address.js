// Address checks and the suppression list. An address is kept only as typed (lower case) for a subscriber, and
// only as a keyed hash on the suppression list, so a deleted account stays suppressed without keeping the address.
import { hmacHex } from './crypto.js';

const BAD = /[\s<>()[\]\\,;:"\u0000-\u001f\u007f]/;

// Returns the lower-case address, or null if it is not an acceptable address.
export function normalizeEmail(input) {
  if (typeof input !== 'string') return null;
  const e = input.trim().toLowerCase();
  if (e.length < 6 || e.length > 254) return null;
  const at = e.indexOf('@');
  if (at < 1 || at !== e.lastIndexOf('@')) return null;
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (local.length > 64 || BAD.test(local) || BAD.test(domain)) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return null;
  if (!/\.[a-z]{2,}$/.test(domain)) return null;
  if (e.includes('..')) return null;
  return e;
}

export const suppressionKey = (ctx, email) => hmacHex(ctx.env.APP_SECRET, `suppress:${email}`);

// Reasons: unsubscribe (no alerts or sign-in; a new explicit sign-up may start again with a new double opt-in),
// not_me (the confirmation's "this was not me"), bounce, complaint. The last three block every email.
export const BLOCKS_EVERYTHING = ['not_me', 'bounce', 'complaint'];

export async function suppressionReason(ctx, email) {
  const key = await suppressionKey(ctx, email);
  const r = await ctx.db.prepare('SELECT reason FROM suppressions WHERE email_hmac = ?').bind(key).first();
  return r ? r.reason : null;
}

export async function isSuppressed(ctx, email) {
  return (await suppressionReason(ctx, email)) !== null;
}

// A stricter reason replaces a milder one; a milder one never replaces a stricter one.
export async function suppress(ctx, email, reason) {
  const key = await suppressionKey(ctx, email);
  await ctx.db.prepare("INSERT INTO suppressions (email_hmac, reason, created_at) VALUES (?, ?, ?) ON CONFLICT(email_hmac) DO UPDATE SET reason = CASE WHEN excluded.reason IN ('bounce', 'complaint', 'not_me') THEN excluded.reason ELSE suppressions.reason END").bind(key, reason, new Date(ctx.now()).toISOString()).run();
}

// Lifts an unsubscribe or a "not me" (when the person confirms again, or presses Undo). Never a bounce or a complaint.
export async function unsuppress(ctx, email) {
  const key = await suppressionKey(ctx, email);
  await ctx.db.prepare("DELETE FROM suppressions WHERE email_hmac = ? AND reason IN ('unsubscribe', 'not_me')").bind(key).run();
}
