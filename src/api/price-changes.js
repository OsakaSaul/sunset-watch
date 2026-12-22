// Row 6259: price and plan changes on the tools people use, read from the evidence archive. Only changes that two
// readings in agreement confirm (src/lib/price-history.js), each with the date before, the date after and the page.
//   GET /api/price-changes[?domain=stripe.com&limit=50]   JSON (also MCP price_changes)
//   GET /price-changes.xml                                  RSS
//   GET /price-changes                                      one public page, shown once PRICE_PAGE_MIN (20) changes are confirmed
// Nothing here reads another site; each answer is cached an hour.
import { apiError, htmlResponse } from '../lib/http.js';
import { cleanVendorDomain } from '../lib/vendor-risk.js';
import { esc } from '../emails/common.js';
import { PRICE_TYPES } from '../lib/price-history.js';

export const pageMin = (env = {}) => Math.max(1, Number(env.PRICE_PAGE_MIN) || 20);
const TYPE_WORDS = { price_up: 'Price up', price_down: 'Price down', plan_removed: 'Plan removed', free_plan_cut: 'Free plan cut', limit_lowered: 'Limit lowered', billing_unit_changed: 'Billing unit changed' };
const CONFIRMED = "detail_json LIKE '%\"confirmed\"%'";

/** -> [{ domain, type, what, text, plan, from, to, currency, cadence, unit, before, after, confirmed, page }] newest first */
export async function priceChanges(ctx, { domain = null, domains = null, limit = 50 } = {}) {
  const where = [`shown = 1`, `type IN (${PRICE_TYPES.map(() => '?').join(',')})`, CONFIRMED];
  const binds = [...PRICE_TYPES];
  if (domain) { where.push('domain = ?'); binds.push(domain); }
  if (domains) { if (!domains.length) return []; where.push(`domain IN (${domains.map(() => '?').join(',')})`); binds.push(...domains); }
  const rows = (await ctx.db.prepare(`SELECT domain, type, url, event_date, detail_json FROM vendor_archive_events WHERE ${where.join(' AND ')} ORDER BY event_date DESC, id DESC LIMIT ?`).bind(...binds, Math.max(1, Math.min(500, limit))).all()).results;
  return rows.map((r) => {
    const x = JSON.parse(r.detail_json || '{}');
    return { domain: r.domain, type: r.type, what: TYPE_WORDS[r.type] || r.type, text: x.text, plan: x.plan ?? null, from: x.from ?? null, to: x.to ?? null, currency: x.currency ?? null, cadence: x.cadence || null, unit: x.unit || null, before: x.before?.date || null, after: x.after?.date || null, confirmed: x.after?.confirmed || null, page: r.url };
  });
}
export async function confirmedCount(ctx) {
  return Number((await ctx.db.prepare(`SELECT count(*) AS n FROM vendor_archive_events WHERE shown = 1 AND type IN (${PRICE_TYPES.map(() => '?').join(',')}) AND ${CONFIRMED}`).bind(...PRICE_TYPES).first())?.n) || 0;
}

const NOTE = 'Read from each vendor\'s own pricing page, once a week. A change is listed only when the page read the same twice before it and twice after it: a page shown in another currency, a monthly price beside a yearly one, or a test version of the page is never listed.';

export async function priceChangesApi(ctx, request) {
  const u = new URL(request.url);
  const d = u.searchParams.get('domain');
  const domain = d ? cleanVendorDomain(d) : null;
  if (d && !domain) return apiError(400, 'Send a vendor domain, for example ?domain=stripe.com.');
  const limit = Number(u.searchParams.get('limit')) || 50;
  const changes = await priceChanges(ctx, { domain, limit });
  return new Response(JSON.stringify({ domain, count: changes.length, note: NOTE, changes }), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
}

const ORIGIN = 'https://scriptsold.com';
const rfc822 = (d) => new Date(`${d}T00:00:00Z`).toUTCString();
export async function priceChangesRss(ctx) {
  const changes = await priceChanges(ctx, { limit: 100 });
  const items = changes.map((c) => `<item><title>${esc(`${c.domain}: ${c.text}`)}</title><link>${esc(c.page)}</link><guid isPermaLink="false">${esc(`price:${c.domain}:${c.type}:${c.plan || ''}:${c.after}`)}</guid><pubDate>${rfc822(c.confirmed || c.after)}</pubDate><description>${esc(`${c.text}. It was so on ${c.before}, changed by ${c.after}, read the same again on ${c.confirmed}. Source: ${c.page}`)}</description></item>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Scriptsold: price and plan changes</title><link>${ORIGIN}/price-changes</link><description>${esc(NOTE)}</description><language>en</language>${items}</channel></rss>`;
  return new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

export async function priceChangesPage(ctx) {
  const n = await confirmedCount(ctx);
  if (n < pageMin(ctx.env)) {
    return htmlResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not yet | Scriptsold</title></head><body><p>This page opens once ${pageMin(ctx.env)} price and plan changes have been read twice and confirmed. <a href="/doomsday" title="Check a company instead">Check a company</a>.</p></body></html>`, 404, { 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=3600' });
  }
  const changes = await priceChanges(ctx, { limit: 200 });
  const rows = changes.map((c) => `<li class="pc-item"><p class="pc-head"><strong>${esc(c.domain)}</strong> <span class="pc-type pc-${esc(c.type)}">${esc(c.what)}</span></p><p>${esc(c.text)}</p><p class="muted small">Was so on ${esc(c.before)}; changed by ${esc(c.after)}; read the same again on ${esc(c.confirmed)}. <a href="${esc(c.page)}" rel="noopener nofollow" target="_blank" title="Open the vendor's pricing page">Pricing page</a> · <a href="/doomsday/${encodeURIComponent(c.domain)}" title="Everything we know about ${esc(c.domain)}">${esc(c.domain)} on Doomsday</a></p></li>`).join('');
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Recent price and plan changes | Scriptsold</title>
<meta name="description" content="Price rises, cut free plans, removed plans and lowered limits on developer tools and services, read from each vendor's own pricing page and dated.">
<link rel="canonical" href="${ORIGIN}/price-changes"><link rel="alternate" type="application/rss+xml" title="Price and plan changes" href="/price-changes.xml">
<link rel="stylesheet" href="/scan/styles.css"><style>.pc-list{list-style:none;padding:0}.pc-item{border:1px solid var(--line);border-radius:6px;padding:10px 14px;margin:0 0 10px;overflow-wrap:anywhere}.pc-head{margin:0 0 4px}.pc-type{font-size:.85rem;border:1px solid var(--line);border-radius:3px;padding:0 6px;margin-left:6px}.pc-price_up,.pc-free_plan_cut,.pc-plan_removed,.pc-limit_lowered{color:var(--amber)}</style></head>
<body><header class="bar"><div class="bar-in"><p class="brand"><a href="${ORIGIN}/" title="Scriptsold home page">Scriptsold</a></p>
<nav aria-label="Main"><ul><li><a href="/scan/" title="Scan code, dependency files, a repository or a website">Scan</a></li><li><a href="/projects/" title="Your saved projects">Projects</a></li></ul></nav></div></header>
<main id="main-content"><h1>Recent price and plan changes</h1>
<p class="sub">${esc(NOTE)}</p>
<p class="small"><a href="/price-changes.xml" title="Follow these changes in a feed reader">RSS feed</a> · <a href="/api/price-changes" title="The same list as JSON, for your own tools">JSON</a> · <a href="/projects/" title="Get an email when a tool you use changes its price: watch a project or a company">Get these for the tools you use</a></p>
<ol class="pc-list">${rows}</ol></main></body></html>`;
  return htmlResponse(body, 200, { 'cache-control': 'public, max-age=3600' });
}
