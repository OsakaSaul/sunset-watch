// Row 6064: the Doomsday Check, scriptsold.com/doomsday. A free, no-signup page: type a company or its domain and see its
// doom meter (healthy / watch / at risk), each dated warning sign with the record behind it, and replacement options when
// the company sells an API in our graveyard. Same engine as Projects vendor health and the MCP tool vendor_health
// (row 6047): the stored weekly lookup answers for free; a new lookup is spent only on a POST (the box or the
// "Check now" button), inside a per-network daily cap and a daily budget of its own. A GET never spends anything, so
// crawlers and share-card readers cost nothing.
//
//   GET  /doomsday                 the page with the box (?q= resolves and redirects to the result page)
//   POST /doomsday/check           q = company or domain: resolve, look up if needed (caps), 303 to the result page
//   GET  /doomsday/<domain>        the result page (shareable; its own share card)
//   POST /doomsday/<domain>        "Check now" for a company not looked up this week
//   GET  /doomsday/sitemap.xml     the indexable results
//   GET  /doomsday/og/<card>.png   the share cards (static assets, scripts/doomsday-og.mjs)
import { cleanVendorDomain, healthOf, replacementOptions, vendorRiskLimits, VENDOR_PACKAGES } from '../lib/vendor-risk.js';
import { vendorPageInfo } from '../lib/vendor-pages.js';
import { lookupAndStore } from '../jobs/vendor-risk.js';
import { WELL_KNOWN, WELL_KNOWN_LIST } from '../lib/doomsday-domains.js';
import { hmacHex } from '../lib/crypto.js';
import { isoDate, minusHours } from '../lib/time.js';

const SITE = 'https://scriptsold.com';
const BASE = '/doomsday';
const SIX = 6;   // the six kinds of sign: layoffs, funding gone quiet, departures, acquisition, changelog silence, domain expiry
const MAX_Q = 200;

export function doomsdayLimits(env = {}) {
  const n = (v, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? x : d; };
  return {
    perIpDaily: n(env.DOOMSDAY_IP_DAILY, 5),        // new lookups a day from one network address
    daily: n(env.DOOMSDAY_DAILY_MAX, 30),           // new lookups a day from the page, everyone together
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : null);

// ── Which company ────────────────────────────────────────────────────────────────────────────────────────────────────
const KNOWN_NAMES = (() => {
  const m = new Map();
  for (const v of [...Object.values(VENDOR_PACKAGES.npm), ...Object.values(VENDOR_PACKAGES.pypi)]) m.set(v.name.toLowerCase().replace(/[^a-z0-9]/g, ''), v.domain);
  for (const d of WELL_KNOWN_LIST) { const k = d.split('.')[0]; if (!m.has(k)) m.set(k, d); }
  return m;
})();
// What the visitor typed -> { domain } or { error }. A domain or URL is used as it is; a name is matched to a well-known
// company ("Stripe" -> stripe.com); anything else asks for the website.
export function resolveCompany(input, registry) {
  const q = String(input || '').trim().slice(0, MAX_Q);
  if (!q) return { error: 'Type a company name or its website, for example stripe.com.' };
  if (/[.]/.test(q)) {
    const d = cleanVendorDomain(q);
    return d ? { domain: d } : { error: 'That does not look like a website. Try something like stripe.com.' };
  }
  const key = q.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (KNOWN_NAMES.has(key)) return { domain: KNOWN_NAMES.get(key) };
  const api = (registry?.apis || []).find((a) => String(a.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(key) && (a.hosts || []).length);
  if (api && key.length >= 3) { const d = cleanVendorDomain(api.hosts[0]); if (d) return { domain: d }; }
  return { error: `We do not know which website "${q}" is. Type its domain instead, for example ${key || 'company'}.com.` };
}

// ── What we know ─────────────────────────────────────────────────────────────────────────────────────────────────────
const nameOf = (domain, registry) => {
  const known = [...Object.values(VENDOR_PACKAGES.npm), ...Object.values(VENDOR_PACKAGES.pypi)].find((v) => v.domain === domain);
  if (known) return known.name;
  const api = (registry?.apis || []).find((a) => (a.hosts || []).some((h) => cleanVendorDomain(h) === domain));
  return api ? String(api.name).split(/\s+/)[0] : domain;
};
// Every API of this company in our graveyard, each with its replacement options (up to 3).
function graveyardOf(domain, registry, options) {
  return (registry?.apis || []).filter((a) => (a.hosts || []).some((h) => cleanVendorDomain(h) === domain)).slice(0, 6).map((a) => ({
    name: a.name, status: a.status, date: a.date || '', url: safeUrl(a.source?.url),
    options: (options?.apis?.[a.id] || []).filter((o) => o && o.name && safeUrl(o.url)).slice(0, 3).map((o) => ({ name: String(o.name), url: o.url })),
  }));
}
export async function doomOf(ctx, domain) {
  const lim = vendorRiskLimits(ctx.env);
  const row = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(domain).first();
  const fresh = Boolean(row && !row.error && row.checked_at >= minusHours(ctx, lim.days * 24));
  const vendor = { domain, name: row?.name && row.name !== domain ? row.name : nameOf(domain, ctx.registry) };
  const pages = (await vendorPageInfo(ctx, [domain])).get(domain) || null;
  const h = healthOf(vendor, row && row.warning_signs != null ? row : null, { today: isoDate(ctx), pages });
  const n = h.signs == null ? 0 : Math.min(SIX, h.signs);
  const sourced = h.signals.filter((s) => safeUrl(s.url)).length;
  // checked, answered, and no record found at all (the lookup is free then): not the same as never checked
  const nodata = Boolean(row && !row.error && row.warning_signs == null);
  return { domain, name: vendor.name, row, fresh, h, n, sourced, nodata, failed: row && row.error && row.warning_signs == null ? row.error : null, graveyard: graveyardOf(domain, ctx.registry, await replacementOptions(ctx)) };
}
// Indexed only when it says something sourced about a company people search for.
export const indexable = (d) => WELL_KNOWN.has(d.domain) && d.n >= 1 && d.sourced >= 1;
const cardOf = (d) => (d.h.tier === 'unknown' ? 'unknown-0' : d.h.tier === 'healthy' ? 'healthy-0' : d.h.tier === 'watch' ? 'watch-1' : `at_risk-${Math.max(2, d.n)}`);

// ── Spending a lookup ────────────────────────────────────────────────────────────────────────────────────────────────
// -> { ok: true } or { status, message }. Counts only lookups that would spend: a stored answer is free.
async function spend(ctx, request, domain) {
  const lim = doomsdayLimits(ctx.env);
  if (!ctx.env.FOXAPIS_INTERNAL_KEY) return { status: 503, message: 'New checks are paused right now. Companies already checked this week still answer.' };
  const day = isoDate(ctx);
  const who = await hmacHex(ctx.env.APP_SECRET || 'no-secret', `doomsday|${day}|${request.headers.get('cf-connecting-ip') || 'unknown'}`);
  const q = await ctx.db.prepare('SELECT n FROM scan_quota WHERE who = ? AND day = ?').bind(who, day).first();
  if ((q?.n || 0) >= lim.perIpDaily) return { status: 429, message: `That is ${lim.perIpDaily} new checks from your network today, the most we run for free. Companies already checked this week still answer, and the limit resets at midnight UTC.` };
  const used = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_risk_calls WHERE source = 'doomsday' AND created_at > ?").bind(minusHours(ctx, 24)).first('n')) || 0;
  if (used >= lim.daily) return { status: 429, message: 'Today\'s free new checks are used up. Companies already checked this week still answer. Try again tomorrow.' };
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM scan_quota WHERE day < ?').bind(day),
    ctx.db.prepare('INSERT INTO scan_quota (who, day, n) VALUES (?, ?, 1) ON CONFLICT (who, day) DO UPDATE SET n = n + 1').bind(who, day),
  ]);
  await lookupAndStore(ctx, { domain, name: nameOf(domain, ctx.registry) }, 'doomsday');
  return { ok: true };
}

// ── Pages ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const COLORS = { healthy: '#16a34a', watch: '#d97706', at_risk: '#dc2626', unknown: '#64748b' };
const POS = { healthy: 12, watch: 50, at_risk: 88 };
const STYLE = `
:root{color-scheme:light dark;--bg:#0b0f19;--fg:#f1f5f9;--mut:#94a3b8;--card:#141a29;--line:#26304a;--link:#7dd3fc}
*{box-sizing:border-box}body{margin:0;font:17px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:linear-gradient(160deg,#0b0f19,#1c1325) fixed;color:var(--fg)}
a{color:var(--link)}main{max-width:820px;margin:0 auto;padding:28px 20px 60px}
.top{display:flex;justify-content:space-between;align-items:center;font-size:.95rem}.top a{color:var(--fg);text-decoration:none;font-weight:700}
.kicker{letter-spacing:.3em;text-transform:uppercase;color:var(--mut);font-weight:700;font-size:.85rem;margin:40px 0 6px}
h1{font-size:clamp(2.2rem,6vw,3.8rem);line-height:1.05;margin:0 0 14px;font-weight:900}
h1 em{font-style:normal;background:linear-gradient(90deg,#f59e0b,#ef4444);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{font-size:1.15rem;color:#cbd5e1;margin:0 0 26px}
form.box{display:flex;gap:10px;flex-wrap:wrap}form.box input{flex:1 1 260px;font:inherit;font-size:1.2rem;padding:16px 18px;border-radius:14px;border:2px solid var(--line);background:#0f1422;color:var(--fg)}
form.box input:focus{outline:none;border-color:#f59e0b}
button,.btn{font:inherit;font-weight:800;font-size:1.1rem;padding:16px 24px;border-radius:14px;border:0;background:linear-gradient(90deg,#f59e0b,#ef4444);color:#0b0f19;cursor:pointer;text-decoration:none;display:inline-block}
.btn.quiet{background:transparent;color:var(--fg);border:2px solid var(--line)}
.ex{color:var(--mut);margin:12px 0 0;font-size:.95rem}.ex a{margin-right:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:26px;margin:30px 0}
.tier{font-size:clamp(2.4rem,8vw,4.2rem);font-weight:900;margin:0;line-height:1}.count{font-size:1.4rem;font-weight:700;margin:6px 0 18px}
.meter{position:relative;height:26px;border-radius:13px;background:linear-gradient(90deg,#22c55e,#f59e0b 50%,#ef4444);margin:10px 0 8px}
.meter.off{opacity:.3}.dot{position:absolute;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:#0b0f19;border:6px solid #f8fafc}
.scale{display:flex;justify-content:space-between;color:var(--mut);font-size:.85rem}
.not{border-left:4px solid #f59e0b;padding:8px 14px;background:#1a1f2e;border-radius:8px;margin:18px 0;font-weight:600}
ul.signs{list-style:none;padding:0;margin:0}ul.signs li{padding:12px 0;border-top:1px solid var(--line)}ul.signs .d{color:var(--mut);font-size:.9rem}
.muted{color:var(--mut)}.small{font-size:.9rem}.err{color:#fca5a5;font-weight:600}
.next{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0 0}
.grid{display:flex;flex-wrap:wrap;gap:8px}.grid a{padding:6px 12px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--fg);font-size:.95rem}
.ph{background:#2a1a12;border:1px solid #da552f;border-radius:10px;padding:10px 14px;margin:0 0 18px;font-weight:600}
footer{margin-top:50px;color:var(--mut);font-size:.9rem;border-top:1px solid var(--line);padding-top:18px}
`;
const SEC = {
  // Row 6117: /scan/ph.js (launch-week PostHog funnel, cookieless) and the PostHog hosts it loads from and sends to.
  'content-security-policy': "default-src 'none'; script-src 'self' https://us-assets.i.posthog.com; connect-src https://us.i.posthog.com https://us-assets.i.posthog.com; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
};
// Row 6100: a welcome line for visitors who come from the Product Hunt launch (?ref=producthunt or a
// producthunt.com referrer). Decided on the server; a page that shows it is never cached.
export function fromProductHunt(request) {
  try {
    const u = new URL(request.url);
    if ((u.searchParams.get('ref') || '').toLowerCase() === 'producthunt') return true;
    const r = request.headers.get('referer');
    if (!r) return false;
    const h = new URL(r).hostname.toLowerCase();
    return h === 'producthunt.com' || h.endsWith('.producthunt.com');
  } catch { return false; }
}
const PH_BANNER = `<p class="ph" role="note" title="You came from our Product Hunt launch">Hello, Product Hunt. Doomsday Check is free and needs no sign-up: type any company and every sign links to its public record. Tell us on the launch page which signs you would add.</p>`;
function page({ title, desc, canonical, index, card, body, status = 200, cache = 'no-store', ph = false, phResult = '' }) {
  if (ph) cache = 'no-store';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}">
<meta name="robots" content="${index ? 'index, follow' : 'noindex, follow'}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${SITE}${BASE}/og/${card}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${SITE}${BASE}/og/${card}.png">
<style>${STYLE}</style><script src="/scan/ph.js" defer></script></head><body><main${phResult ? ` data-ph-result="${esc(phResult)}"` : ''}>
<p class="top"><a href="${BASE}" title="Check another company">Doomsday Check</a><a href="${SITE}/" title="Scriptsold home page">by Scriptsold</a></p>
${ph ? PH_BANNER : ''}${body}
<footer><p>The meter counts warning signs found in public filings and company signals: layoff notices, funding that went quiet, departures at the top, an acquisition, a changelog gone silent and a domain about to expire. These are signals, not an announcement: healthy companies show them too, and nothing here says a company is closing. Each company is looked up at most once a week.</p>
<p><a href="${SITE}/scan/" title="Find every API and package your code depends on">Scan your code</a> · <a href="${SITE}/projects/" title="Your projects and watched companies">Projects</a> · <a href="https://watch.scriptsold.com/privacy" title="What we keep and what we do not">Privacy</a></p>
<p class="small">Not affiliated with, endorsed by or sponsored by the companies named here.</p></footer>
</main></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, ...SEC, ...(index ? {} : { 'x-robots-tag': 'noindex, follow' }) } });
}
const boxHtml = (q = '', autofocus = false) => `<form class="box" method="post" action="${BASE}/check" role="search">
<label for="q" style="position:absolute;left:-9999px">Company name or website</label>
<input id="q" name="q" value="${esc(q)}" maxlength="${MAX_Q}" placeholder="stripe.com, Dropbox, notion.so" title="Type a company name or its website" autocomplete="off" spellcheck="false"${autofocus ? ' autofocus' : ''}>
<button type="submit" title="Check this company's warning signs">Check it</button></form>`;

async function recent(ctx) {
  const rows = (await ctx.db.prepare('SELECT domain, tier FROM vendor_risk WHERE warning_signs IS NOT NULL ORDER BY checked_at DESC LIMIT 200').all()).results;
  return rows.filter((r) => WELL_KNOWN.has(r.domain)).slice(0, 30);
}

async function landing(ctx, { q = '', error = null, status = 200, ph = false } = {}) {
  const r = await recent(ctx);
  const body = `<p class="kicker">Doomsday Check</p>
<h1>Is this company headed for <em>doomsday?</em></h1>
<p class="lead">Type any company or its website. See its warning signs from public filings and company signals, each one dated and linked to its record. Free, no sign-up.</p>
${boxHtml(q, true)}
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<p class="ex">Try: <a href="${BASE}/stripe.com" title="Stripe's result">stripe.com</a><a href="${BASE}/dropbox.com" title="Dropbox's result">dropbox.com</a><a href="${BASE}/twilio.com" title="Twilio's result">twilio.com</a></p>
<div class="card"><p class="not">Signals, not an announcement.</p><p>Healthy means no warning sign at the last check. Watch means one. At risk means two or more at once. A company can show signs and be fine; it is a reason to know where your exit is, not a verdict.</p></div>
${r.length ? `<h2>Recently checked</h2><p class="grid">${r.map((x) => `<a href="${BASE}/${esc(x.domain)}" title="${esc(x.domain)}: ${esc(x.tier || 'checked')}">${esc(x.domain)}</a>`).join('')}</p>` : ''}`;
  return page({ title: 'Doomsday Check: is this company headed for doomsday?', desc: 'Type any company. See its warning signs from public filings and company signals, dated and linked: layoffs, funding gone quiet, departures, an acquisition. Free, no sign-up.', canonical: `${SITE}${BASE}`, index: !q && !error, card: 'unknown-0', body, status, ph, cache: q || error ? 'no-store' : 'public, max-age=300' });
}

function resultBody(d, notice = null) {
  const { h } = d;
  const color = COLORS[h.tier];
  const meter = h.tier === 'unknown' ? '<div class="meter off" aria-hidden="true"></div>' : `<div class="meter" role="img" aria-label="Doom meter: ${esc(h.label)}"><span class="dot" style="left:${POS[h.tier]}%"></span></div>`;
  const checked = d.row?.checked_at ? `Checked ${esc(String(d.row.checked_at).slice(0, 10))}.` : '';
  const signs = h.signals.length ? `<h2>The signs</h2><ul class="signs">${h.signals.map((s) => `<li><strong>${esc(s.label)}</strong>${s.date ? ` <span class="d">${esc(s.date)}</span>` : ''}${s.snippet ? `<br><span class="muted small">"${esc(s.snippet)}"</span>` : ''}${safeUrl(s.url) ? `<br><a href="${esc(s.url)}" rel="noopener nofollow" target="_blank" title="Open the public record behind this sign">Source</a>` : ''}</li>`).join('')}</ul>` : '';
  const checkBtn = !d.fresh ? `<form method="post" action="${BASE}/${esc(d.domain)}" style="margin:18px 0 0"><button type="submit" title="Look this company up now (free, a few a day per network)">${d.row ? 'Check it again now' : 'Check it now'}</button></form>` : '';
  const grave = d.graveyard.length ? `<h2>APIs of ${esc(d.name)} that already ended or are ending</h2><ul class="signs">${d.graveyard.map((a) => `<li><strong>${esc(a.name)}</strong> <span class="d">${esc(a.status)}${a.date ? ` ${esc(a.date)}` : ''}</span>${a.url ? ` <a href="${esc(a.url)}" rel="noopener nofollow" target="_blank" title="The company's own notice">Notice</a>` : ''}${a.options.length ? `<br>Replacement options: ${a.options.map((o) => `<a href="${esc(o.url)}" rel="noopener nofollow" target="_blank" title="Open ${esc(o.name)}">${esc(o.name)}</a>`).join(', ')}` : ''}</li>`).join('')}</ul>` : '';
  const what = d.nodata ? `<p>Checked ${esc(String(d.row.checked_at).slice(0, 10))}: no public filings or company signals were found for ${esc(d.name)}, so there is nothing to count. Small and private companies often leave no records.</p>` : d.failed ? `<p class="err">${d.failed === 'company not identified' ? 'We could not tell which company runs this website from the domain alone.' : 'The last check could not be finished.'}</p>` : h.tier === 'unknown' ? '<p>Not checked this week yet.</p>' : '';
  return `<p class="kicker">Doomsday meter</p>
<h1>${esc(d.domain)}</h1>
${notice ? `<p class="err" role="alert">${esc(notice)}</p>` : ''}
<div class="card">
<p class="tier" style="color:${color}" title="${esc(d.nodata ? 'Checked, and no record about this company was found in public filings and company signals.' : h.tip)}">${esc(d.nodata ? 'No records' : h.tier === 'unknown' ? 'Not checked' : h.label)}</p>
<p class="count">${d.nodata ? 'Nothing to count' : h.tier === 'unknown' ? 'No answer yet' : `${d.n} of ${SIX} signs`}</p>
${meter}<p class="scale" aria-hidden="true"><span>Healthy</span><span>Watch</span><span>At risk</span></p>
<p class="not">Signals, not an announcement. Nothing here says ${esc(d.name)} is closing.</p>
${what}${signs}
<p class="muted small">${checked} From public filings and company signals.${h.pages_checked ? ` Its own pricing, docs, changelog and status pages read this week: ${h.pages_checked}.` : ''}</p>
${checkBtn}
</div>
${grave}
<h2>What next</h2>
<p class="next"><a class="btn" href="${SITE}/projects/?watch_company=${encodeURIComponent(d.domain)}" title="Get one email if ${esc(d.domain)} moves into at risk (free account, email sign-in)">Watch this company</a>
<a class="btn quiet" href="${SITE}/scan/" title="Find every API, SDK and package your code depends on, and which are ending">Check the APIs your code depends on</a></p>
<h2>Check another company</h2>${boxHtml()}`;
}

async function result(ctx, domain, { notice = null, status = 200, ph = false } = {}) {
  const d = await doomOf(ctx, domain);
  const idx = indexable(d) && !notice;
  const word = d.h.tier === 'unknown' ? 'Not checked' : d.h.label;
  const title = d.h.tier === 'unknown' ? `Doomsday Check: ${d.domain}` : `Doomsday meter for ${d.domain}: ${word}, ${d.n} of ${SIX} signs`;
  const desc = d.h.tier === 'unknown' ? `Is ${d.domain} headed for doomsday? Check its warning signs from public filings and company signals. Free, no sign-up.` : `${d.name}: ${word.toLowerCase()} on the doom meter, ${d.n} of ${SIX} warning signs${d.h.signals[0] ? ` (${d.h.signals.slice(0, 2).map((s) => s.label).join('; ')})` : ''}. Signals, not an announcement.`;
  return page({ title, desc, canonical: `${SITE}${BASE}/${d.domain}`, index: idx, card: cardOf(d), body: resultBody(d, notice), status, ph, phResult: notice ? 'notice' : d.h.tier, cache: d.h.tier === 'unknown' || notice ? 'no-store' : 'public, max-age=300' });
}

async function sitemap(ctx) {
  const rows = (await ctx.db.prepare('SELECT domain, checked_at FROM vendor_risk WHERE warning_signs >= 1 AND error IS NULL').all()).results.filter((r) => WELL_KNOWN.has(r.domain));
  const urls = [`<url><loc>${SITE}${BASE}</loc></url>`];
  for (const r of rows) {
    const d = await doomOf(ctx, r.domain);
    if (indexable(d)) urls.push(`<url><loc>${SITE}${BASE}/${esc(r.domain)}</loc><lastmod>${esc(String(r.checked_at).slice(0, 10))}</lastmod></url>`);
  }
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

async function formQ(request) {
  try {
    const t = await request.text();
    if (t.length > 4000) return '';
    return new URLSearchParams(t).get('q') || '';
  } catch { return ''; }
}
const see = (path) => new Response(null, { status: 303, headers: { location: path, 'cache-control': 'no-store' } });
// Row 6131: the campaign tags of the page the box was sent from (ref, utm_*) ride along to the result page, so a Product Hunt
// visitor keeps the welcome line and the launch counts. Only short plain values pass.
export function carryTags(request) {
  try {
    const out = new URLSearchParams();
    new URL(request.url).searchParams.forEach((v, k) => { if ((k === 'ref' || /^utm_[a-z]{1,12}$/.test(k)) && /^[A-Za-z0-9._-]{1,40}$/.test(v)) out.set(k, v); });
    return out;
  } catch { return new URLSearchParams(); }
}
const withTags = (path, request) => { const t = carryTags(request); if (![...t.keys()].length) return path; return path + (path.includes('?') ? '&' : '?') + t; };

/** Everything under /doomsday. */
export async function doomsday(ctx, request, path) {
  const m = request.method;
  if (path.startsWith(`${BASE}/og/`)) return ctx.env.ASSETS ? ctx.env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  if (path === BASE || path === `${BASE}/`) {
    if (m !== 'GET' && m !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    const q = new URL(request.url).searchParams.get('q');
    if (q != null) { const r = resolveCompany(q, ctx.registry); return r.domain ? see(withTags(`${BASE}/${r.domain}`, request)) : landing(ctx, { q, error: r.error, status: 400 }); }
    return landing(ctx, { ph: fromProductHunt(request) });
  }
  if (path === `${BASE}/sitemap.xml`) return sitemap(ctx);
  if (path === `${BASE}/check`) {
    if (m !== 'POST') return see(BASE);
    const q = await formQ(request);
    const r = resolveCompany(q, ctx.registry);
    if (!r.domain) return landing(ctx, { q, error: r.error, status: 400 });
    return checkAndShow(ctx, request, r.domain);
  }
  const raw = decodeURIComponent(path.slice(BASE.length + 1)).replace(/\/$/, '');
  const domain = cleanVendorDomain(raw);
  if (!domain) return landing(ctx, { q: raw, error: 'That does not look like a website. Try something like stripe.com.', status: 404 });
  if (domain !== raw.toLowerCase()) return new Response(null, { status: 301, headers: { location: `${BASE}/${domain}` } });
  if (m === 'POST') return checkAndShow(ctx, request, domain);
  if (m !== 'GET' && m !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD, POST' } });
  return result(ctx, domain, { ph: fromProductHunt(request) });
}

async function checkAndShow(ctx, request, domain) {
  const d = await doomOf(ctx, domain);
  if (d.fresh) return see(withTags(`${BASE}/${domain}`, request));   // a stored answer is free and counts against nothing
  const s = await spend(ctx, request, domain);
  if (!s.ok) return result(ctx, domain, { notice: s.message, status: s.status });
  return see(withTags(`${BASE}/${domain}?checked=1`, request));
}
