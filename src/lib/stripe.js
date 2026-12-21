// Stripe over plain fetch (row 6169): the Worker has no SDK. STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are wrangler
// secrets; neither is ever logged or written to a file.

/** Form-encodes nested params the way Stripe reads them: a[b][0][c]=v. */
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, n) => (item && typeof item === 'object' ? formEncode(item, `${key}[${n}]`, out) : out.append(`${key}[${n}]`, String(item))));
    else if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripeCall(ctx, method, path, params = null) {
  const key = ctx.env.STRIPE_SECRET_KEY;
  if (!key) return { status: 503, data: { error: { message: 'Payments are not set up yet.' } } };
  const body = params && method !== 'GET' ? formEncode(params).toString() : undefined;
  const qs = params && method === 'GET' ? `?${formEncode(params).toString()}` : '';
  const r = await ctx.fetch(`https://api.stripe.com/v1${path}${qs}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded', 'stripe-version': '2024-06-20' },
    body,
  });
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  return { status: r.status, data };
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Checks a Stripe-Signature header (t=...,v1=...) against the raw body. Rejects anything older than 5 minutes. */
export async function verifyStripeSignature(secret, raw, header, nowMs = Date.now(), toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.create(null);
  const v1 = [];
  for (const kv of String(header).split(',')) {
    const [k, v] = kv.split('=');
    if (k === 'v1') v1.push(v); else parts[k] = v;
  }
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !v1.length || Math.abs(nowMs / 1000 - t) > toleranceSec) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expect = hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${t}.${raw}`)));
  return v1.some((s) => s.length === expect.length && timingSafe(s, expect));
}

function timingSafe(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
