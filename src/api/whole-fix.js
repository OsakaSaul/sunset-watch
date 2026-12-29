// Rows 7292 and 7306: the paid step of scriptsold.com/google-custom-search and /openai-tts-whisper (FIXES in src/lib/plan.js; <page>
// below is one of them): one payment, no account, for the whole change in one project
// (all places, one patch, test list, note) and a year of Pro. The code itself is read in the buyer's browser, never here.
//   GET  /<page>/api/price     -> { price: "$.." | null }, read from the payment service
//   POST /<page>/api/checkout  { way, target } -> { url } of the payment page
//   POST /<page>/api/purchase  { token } -> what was bought, once paid
//   GET  /<page>/fix/<token>   the paid page (public/<page>/whole-fix.html)
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { createLimiter } from '../lib/limits.js';
import { FIXES, priceId } from '../lib/plan.js';
import { parseRepoTarget } from '../lib/repo-host.js';
import { stripeCall } from '../lib/stripe.js';
import { nowIso } from '../lib/time.js';

const SITE = 'https://scriptsold.com';
const APP = 'scriptsold';
export const KIND = 'whole_fix';
const pageOf = (request) => new URL(request.url).pathname.split('/')[1];
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const PRICE_KEEP_MS = 10 * 60 * 1000;
export const checkoutLimiter = createLimiter({ max: 20, windowMs: 3600 * 1000 });
// Row 7315: under the pay button; true for every buyer, because the account is found by the paying address.
const LOST = 'If this window closes: sign in at scriptsold.com/projects with the same email address. Your fix is there.';
export const LINKS_A_DAY = 20;
let kept = { at: 0, id: '', price: null };

/** A year later, same day; 29 February becomes 1 March. */
export function yearOn(iso) { const d = new Date(iso); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString(); }

// The price as the payment service holds it, so that no page types it. null = not on sale.
export async function fixPrice(ctx, request) {
  const id = priceId(ctx.env, 'whole_fix');
  if (!id) return json({ price: null });
  if (kept.id !== id || !kept.price || ctx.now() - kept.at > PRICE_KEEP_MS) {
    const r = await stripeCall(ctx, 'GET', `/prices/${encodeURIComponent(id)}`);
    const p = r.status === 200 && r.data && r.data.active && r.data.type === 'one_time' && r.data.currency === 'usd' && r.data.unit_amount > 0 ? r.data.unit_amount : null;
    kept = { at: ctx.now(), id, price: p ? `$${p % 100 ? (p / 100).toFixed(2) : p / 100}` : null };
  }
  return json({ price: kept.price });
}

export async function fixCheckout(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const id = priceId(ctx.env, 'whole_fix');
  if (!id) return apiError(503, 'This is not on sale at the moment.');
  if (!checkoutLimiter.hit(request.headers.get('cf-connecting-ip') || 'none', ctx.now())) return apiError(429, 'Too many payment pages were opened from here. Try again in an hour.');
  const body = await readJson(request);
  if (body.response) return body.response;
  const page = pageOf(request);
  const fix = FIXES[page];
  const way = fix.ways.includes(body.value.way) ? body.value.way : null;
  if (!way) return apiError(400, fix.choose);
  let target = null;
  if (body.value.target) {
    target = parseRepoTarget(String(body.value.target).slice(0, 300));
    if (!target) return apiError(400, 'That is not a repository address we can read.');
  }
  const token = randomToken();
  const metadata = { app: APP, kind: KIND, api: page, way, ...(target ? { target } : {}) };
  const r = await stripeCall(ctx, 'POST', '/checkout/sessions', {
    mode: 'payment',
    line_items: [{ price: id, quantity: 1 }],
    success_url: `${SITE}/${page}/fix/${token}`,
    cancel_url: `${SITE}/${page}/${target ? `?repo=${encodeURIComponent(target)}` : ''}`,
    customer_creation: 'if_required',
    metadata,
    payment_intent_data: { metadata, description: `Scriptsold: the whole change for ${fix.name}${target ? ` in ${target}` : ''}` },
    custom_text: { submit: { message: `${target ? `For ${target}. ` : ''}One payment, no renewal. By paying you agree to the Scriptsold terms at scriptsold.com/terms. No refunds.` }, after_submit: { message: LOST } },
    branding_settings: { display_name: 'Scriptsold' },   // row 7315: the shared account's name stood there
  });
  if (r.status !== 200 || !r.data?.url) return apiError(502, 'The payment page could not be opened. Try again in a minute.');
  await ctx.db.prepare('INSERT INTO fix_purchases (session_id, api_id, target, way, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(r.data.id, page, target, way, await sha256Hex(token), nowIso(ctx)).run();
  return json({ url: r.data.url });
}

/** Marks a purchase as paid from a Checkout Session of ours. Once: a second call changes nothing. */
export async function markFixPaid(ctx, session) {
  if (session?.metadata?.app !== APP || session.metadata.kind !== KIND || session.payment_status !== 'paid') return false;
  const iso = nowIso(ctx);
  const email = String(session.customer_details?.email || '').trim().toLowerCase() || null;
  await ctx.db.prepare('UPDATE fix_purchases SET paid_at = ?, email = ?, pro_until = ? WHERE session_id = ? AND paid_at IS NULL').bind(iso, email, yearOn(iso), String(session.id)).run();
  return true;
}

/** Row 7315: the paid fixes of a confirmed address, for the signed-in Projects page. */
export async function fixesOf(ctx, email) {
  return (await ctx.db.prepare('SELECT rowid AS id, api_id, target, paid_at FROM fix_purchases WHERE email = ? AND paid_at IS NOT NULL ORDER BY paid_at DESC LIMIT 20').bind(String(email || '').toLowerCase()).all()).results;
}

/** Opens one of them again: a new address of the paid page, only its hash is kept. The first address goes on working. */
export async function fixLink(ctx, email, id) {
  const row = Number.isInteger(id) ? await ctx.db.prepare('SELECT session_id, api_id FROM fix_purchases WHERE rowid = ? AND email = ? AND paid_at IS NOT NULL').bind(id, String(email || '').toLowerCase()).first() : null;
  if (!row) return apiError(404, 'There is no paid fix like that on this account.');
  const day = new Date(ctx.now() - 86400000).toISOString();
  if (Number(await ctx.db.prepare('SELECT count(*) AS n FROM fix_links WHERE session_id = ? AND created_at > ?').bind(row.session_id, day).first('n')) >= LINKS_A_DAY) return apiError(429, 'This fix was opened many times today. Use an address you already have, or try again tomorrow.');
  const token = randomToken();
  await ctx.db.prepare('INSERT INTO fix_links (token_hash, session_id, created_at) VALUES (?, ?, ?)').bind(await sha256Hex(token), row.session_id, nowIso(ctx)).run();
  return json({ url: `/${row.api_id}/fix/${token}` });
}

const masked = (email) => (email ? String(email).replace(/^(.)[^@]*/, '$1...') : null);

export async function fixPurchase(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request);
  if (body.response) return body.response;
  const token = String(body.value.token || '');
  const hash = TOKEN_RE.test(token) ? await sha256Hex(token) : null;
  const find = () => ctx.db.prepare('SELECT * FROM fix_purchases WHERE token_hash = ?1 OR session_id = (SELECT session_id FROM fix_links WHERE token_hash = ?1)').bind(hash).first();
  let row = hash ? await find() : null;
  if (!row) return apiError(404, 'There is no purchase at this address. Check that the whole address was copied.');
  if (!row.paid_at) {
    // The webhook can come later than the buyer.
    const r = await stripeCall(ctx, 'GET', `/checkout/sessions/${encodeURIComponent(row.session_id)}`);
    if (r.status === 200 && await markFixPaid(ctx, r.data)) row = await find();
  }
  if (!row.paid_at) return json({ paid: false, target: row.target }, 402);
  return json({ paid: true, api: row.api_id, target: row.target, way: row.way, until: row.pro_until, email: masked(row.email) });
}

/** The paid page: one file for every token; the page asks fixPurchase what the token stands for. */
export async function fixPage(ctx, request, token) {
  if (!TOKEN_RE.test(token) || !ctx.env.ASSETS) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const u = new URL(request.url);
  u.pathname = `/${pageOf(request)}/whole-fix`;
  u.search = '';
  const asset = await ctx.env.ASSETS.fetch(new Request(u.toString(), { method: 'GET', headers: request.headers }));
  if (!asset.ok) return asset;
  const headers = new Headers(asset.headers);
  headers.set('cache-control', 'no-store');
  headers.set('x-robots-tag', 'noindex');
  headers.set('referrer-policy', 'no-referrer');
  return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers });
}
