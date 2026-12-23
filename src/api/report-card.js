// Scriptsold report card v0.1.0 (row 6588): a public, read-only card for one scanned website, made only when a visitor
// presses "Share this report" on the scan page.
//   POST /scan/api/report-card       { url }  -> builds the card from the stored scan (never from the request) and keeps it
//   POST /scan/api/report-card/list  { url }  -> lists the card in search once the site's own home page links its card
//   GET  /report/<domain>                     -> the card: date, grade, top three findings, counts, badge, "Scan your site"
//   GET  /report/<domain>/badge.svg           -> "Checked by Scriptsold, <date>"
// The card never carries a key value, a masked key, the file a key sits in or a back-end project id: exposed keys are
// one line, "1 exposed secret, details private", and back ends are named only as a setting to check (tests/report-card.test.js).
// Cards are noindex until listed; listing needs the badge link on the site's home page, which only its owner can add.
import { apiError, json, readJson, sameOrigin, htmlResponse } from '../lib/http.js';
import { checkAddress, fetchText } from './site-scan.js';
import { buildReport, rank } from '../../public/scan/report-model.js';
import { geoFree } from '../lib/geo-check.js';
import { mainNav } from '../lib/main-nav.js';

export const CARD_VERSION = '0.1.0';
export const SITE = 'https://scriptsold.com';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const cardPath = (domain) => `/report/${domain}`;

export const GRADES = {
  A: 'Nothing to fix found in what we read.',
  B: 'Only things that could be better, or that AI search cannot read well.',
  C: 'Something on the site reaches its end soon.',
  D: 'Something on the site is broken now or past its end.',
  F: 'A secret key is readable by every visitor.',
};

// Every string the card must never contain: key values and their masks, the files they sit in, back-end project ids and keys.
export function forbiddenStrings(scan) {
  const x = scan?.exposure || {};
  const out = [];
  for (const s of x.secrets || []) out.push(s.masked, s.file, s.file_url, s.value);
  if (x.supabase) out.push(x.supabase.project, x.supabase.anon_key, x.supabase.url);
  if (x.firebase) out.push(x.firebase.project, x.firebase.apiKey, x.firebase.api_key);
  return out.filter((v) => typeof v === 'string' && v.length >= 4);
}

// scan = site_scans result; geo = the kept geo_checks result (or null). -> the public card, built only from what we found.
export function buildCard(scan, geo, { sharedAt, scannedAt }) {
  const x = scan.exposure || {};
  const secrets = (x.secrets || []).length;
  // The report without the exposure items; those come back below as public lines with no detail.
  const r = buildReport({ ...scan, exposure: null }, geo ? geoFree(geo) : null, geo ? geo.report_extra || null : null);
  const lines = [];
  if (secrets) lines.push({ section: 'broken', harm: 3, cost: 1, text: `${plural(secrets, 'exposed secret')}, details private` });
  const backs = [x.supabase && 'Supabase', x.firebase && 'Firebase'].filter(Boolean);
  if (backs.length) lines.push({ section: 'better', harm: 2, cost: 2, text: `A ${backs.join(' and ')} back end is used from the browser: its access rules are worth checking` });
  for (const i of r.todo) lines.push({ section: i.section, harm: i.harm, cost: i.cost, text: i.title });
  const ranked = rank(lines.map((l) => ({ ...l, title: l.text })));
  const bad = forbiddenStrings(scan);
  const clean = ranked.filter((l) => !bad.some((b) => l.text.includes(b)));
  const count = (id) => clean.filter((l) => l.section === id).length;
  const counts = { broken: count('broken'), dying: count('dying'), better: count('better'), ai: count('ai'), todo: clean.length };
  const grade = secrets ? 'F' : counts.broken ? 'D' : counts.dying ? 'C' : counts.todo ? 'B' : 'A';
  return {
    v: CARD_VERSION,
    domain: scan.domain,
    scanned_at: scannedAt,
    shared_at: sharedAt,
    grade,
    top: clean.slice(0, 3).map((l) => ({ section: l.section, text: l.text })),
    counts,
    ai_checked: Boolean(geo),
  };
}

export function badgeHtml(domain, date) {
  const alt = `Checked by Scriptsold, ${date}`;
  return `<a href="${SITE}${cardPath(domain)}" title="${esc(`The Scriptsold report card for ${domain}`)}"><img src="${SITE}${cardPath(domain)}/badge.svg" alt="${esc(alt)}" width="190" height="20"></a>`;
}

export function badgeSvg(date) {
  const right = String(date).slice(0, 10);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="190" height="20" role="img" aria-label="Checked by Scriptsold, ${esc(right)}"><title>Checked by Scriptsold, ${esc(right)}</title><rect width="120" height="20" fill="#333"/><rect x="120" width="70" height="20" fill="#2a7d4f"/><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="14">Checked by Scriptsold</text><text x="127" y="14">${esc(right)}</text></g></svg>`;
}

const SECTION_WORD = { broken: 'Broken now', dying: 'About to end', better: 'Could be better', ai: 'AI search' };

export function renderCard(row, maintainer) {
  const c = JSON.parse(row.card_json);
  const date = c.scanned_at.slice(0, 10);
  const top = c.top.length
    ? `<ol class="r-todo">${c.top.map((t) => `<li class="r-item"><span class="muted">${esc(SECTION_WORD[t.section] || '')}:</span> ${esc(t.text)}</li>`).join('')}</ol>`
    : '<p>Nothing to fix was found in what we read.</p>';
  const removal = `mailto:${maintainer}?subject=${encodeURIComponent(`Remove scriptsold.com/report/${c.domain}`)}&body=${encodeURIComponent(`Please remove the report card for ${c.domain}. I run this site.`)}`;
  const badge = badgeHtml(c.domain, date);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${row.listed ? 'index, follow' : 'noindex, nofollow'}">
<title>${esc(c.domain)} report card, grade ${esc(c.grade)} | Scriptsold</title>
<meta name="description" content="${esc(`Scriptsold website scan of ${c.domain} on ${date}: grade ${c.grade}, ${plural(c.counts.todo, 'thing')} to fix.`)}">
<link rel="canonical" href="${SITE}${cardPath(c.domain)}">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/scan/scan.css">
</head>
<body>
<header class="bar"><div class="bar-in"><p class="brand"><a href="${SITE}/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('scan')}</div></header>
<main id="main-content">
<h1>${esc(c.domain)}: report card</h1>
<p class="sub">Scanned <span class="mono">${esc(date)}</span>. Grade <b title="${esc(GRADES[c.grade])}">${esc(c.grade)}</b>: ${esc(GRADES[c.grade])}</p>
<h2>Top findings</h2>
${top}
<p>${esc(`${plural(c.counts.todo, 'thing')} to fix in all: ${c.counts.broken} broken now, ${c.counts.dying} about to end, ${c.counts.better} could be better, ${c.counts.ai} for AI search.`)}${c.ai_checked ? '' : ' AI search readiness was not checked before this card was shared.'}</p>
<p class="muted small">Grades: A nothing to fix; B only things that could be better; C something ends soon; D something broken now or past its end; F a secret key any visitor can read. Exposed keys are counted here and never shown; their details go only to whoever runs the scan.</p>
<p><a class="btn" href="/scan/" title="Scan your own website: libraries, end dates, exposed keys and AI search readiness">Scan your site</a></p>
<h2>Badge</h2>
<p>${badge}</p>
<p class="small">Put this on your site to link this card:</p>
<pre class="mono small">${esc(badge)}</pre>
<p class="muted small">This card is hidden from search engines until the site's own home page links it (the badge above does), then the owner can list it from the scan page.</p>
<p class="small">Run this site? <a href="${esc(removal)}" title="Email us to take this card down">Ask us to remove this card</a>.</p>
<p class="disclaimer">Not affiliated with, endorsed by or sponsored by the services or sites named here.</p>
</main>
</body>
</html>`;
}

async function loadScan(ctx, domain) {
  const scan = await ctx.db.prepare('SELECT scanned_at, result_json, removed FROM site_scans WHERE domain = ?').bind(domain).first();
  if (!scan) return { error: apiError(409, 'Scan the website first; the card is made from the scan.') };
  if (scan.removed) return { error: apiError(410, 'The owner of this site asked us not to scan it or show a page for it.') };
  return { scan };
}

// POST /scan/api/report-card { url }
export async function shareCard(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const addr = checkAddress(body.value.url);
  if (addr.error) return apiError(400, addr.error);
  const got = await loadScan(ctx, addr.domain);
  if (got.error) return got.error;
  const geoRow = await ctx.db.prepare('SELECT result_json FROM geo_checks WHERE domain = ?').bind(addr.domain).first();
  const nowIso = new Date(ctx.now()).toISOString();
  const card = buildCard(JSON.parse(got.scan.result_json), geoRow ? JSON.parse(geoRow.result_json) : null, { sharedAt: nowIso, scannedAt: got.scan.scanned_at });
  await ctx.db.prepare('INSERT INTO report_cards (domain, shared_at, scanned_at, card_json, listed, removed) VALUES (?, ?, ?, ?, 0, 0) ON CONFLICT (domain) DO UPDATE SET shared_at = excluded.shared_at, scanned_at = excluded.scanned_at, card_json = excluded.card_json')
    .bind(addr.domain, nowIso, got.scan.scanned_at, JSON.stringify(card)).run();
  const kept = await ctx.db.prepare('SELECT listed, removed FROM report_cards WHERE domain = ?').bind(addr.domain).first();
  if (kept.removed) return apiError(410, 'The owner of this site asked us to remove its card.');
  return json({ page: `${SITE}${cardPath(addr.domain)}`, grade: card.grade, listed: Boolean(kept.listed), badge_html: badgeHtml(addr.domain, card.scanned_at.slice(0, 10)) });
}

// POST /scan/api/report-card/list { url }: list the card once the site's home page links it.
export async function listCard(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const addr = checkAddress(body.value.url);
  if (addr.error) return apiError(400, addr.error);
  const row = await ctx.db.prepare('SELECT listed, removed FROM report_cards WHERE domain = ?').bind(addr.domain).first();
  if (!row || row.removed) return apiError(404, 'Share the report first; there is no card for this site.');
  if (row.listed) return json({ listed: true, message: 'This card is already listed in search.' });
  const home = await fetchText(ctx, `https://${addr.domain}/`, 1_500_000);
  if (home.error) return apiError(422, `We could not read the home page: ${home.error}`);
  const linked = new RegExp(`scriptsold\\.com/report/${addr.domain.replace(/[.]/g, '\\.')}(?![a-z0-9.-])`, 'i').test(home.text || '');
  if (!linked) return json({ listed: false, message: `The home page of ${addr.domain} does not link its card yet. Add the badge to the home page, publish it, then try again.` });
  await ctx.db.prepare('UPDATE report_cards SET listed = 1, listed_at = ? WHERE domain = ?').bind(new Date(ctx.now()).toISOString(), addr.domain).run();
  return json({ listed: true, message: 'Listed: search engines may now show this card.' });
}

const notFound = () => htmlResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>No report card | Scriptsold</title><link rel="stylesheet" href="/scan/styles.css"></head><body><main id="main-content"><h1>No report card for this site</h1><p>A card exists only when someone shares a scan.</p><p><a class="btn" href="/scan/" title="Scan a website">Scan your site</a></p></main></body></html>', 404, { 'x-robots-tag': 'noindex' });

// GET /report/<domain> and /report/<domain>/badge.svg
export async function cardPage(ctx, request, domain, part) {
  const d = String(domain || '').toLowerCase().replace(/^www\./, '').replace(/\/$/, '');
  if (!/^[a-z0-9.-]{3,253}$/.test(d)) return notFound();
  const row = await ctx.db.prepare('SELECT r.domain, r.card_json, r.listed, r.removed, s.removed AS scan_removed FROM report_cards r LEFT JOIN site_scans s ON s.domain = r.domain WHERE r.domain = ?').bind(d).first();
  if (!row || row.removed || row.scan_removed) return notFound();
  if (part === 'badge.svg') {
    const c = JSON.parse(row.card_json);
    return new Response(badgeSvg(c.scanned_at), { status: 200, headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
  }
  return htmlResponse(renderCard(row, ctx.env.MAINTAINER_EMAIL || 'hello@scriptsold.com'), 200, { 'x-robots-tag': row.listed ? 'all' : 'noindex, nofollow' });
}
