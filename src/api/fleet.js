// Row 6043: the Fleet report and white-label settings, for agencies and dev shops who sell upgrade work.
//   GET    /projects/api/fleet                  the report over all the account's projects, and the brand settings
//   GET    /projects/api/fleet/export.pdf       the report as a white-label PDF
//   POST   /projects/api/fleet/share            { on } a read-only link, unguessable, revoked by { on: false }
//   POST   /projects/api/brand                  { company, accent, logo_png, logo_jpg, remove_logo } (logos as base64)
//   GET    /projects/api/brand/logo.png         the owner's logo (for the settings preview)
//   GET    /projects/fleet/<token>              the shared report; /export.pdf, /logo.png and /brand.css under it
// The logo is uploaded as PNG or SVG (up to 200 KB). The browser draws it into a PNG for pages and a JPEG for PDFs
// (a PDF shows a JPEG as it is), so no SVG is ever served from here. Both are stored in the BRAND KV namespace.
import { apiError, htmlResponse, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { randomToken } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { esc } from '../emails/common.js';
import { textPdf, jpegInfo } from '../lib/pdf.js';
import { futuresBlocks } from '../lib/project-futures.js';   // row 6067
import { fleetReport, CATEGORIES, hoursRange } from '../lib/fleet.js';
import { FORMULA } from '../../public/scan/score.js';
import { fleetVendors, vendorHealthFor } from '../lib/vendor-risk.js';

export const LOGO_MAX = 200 * 1024;
export const DEFAULT_ACCENT = '#0969da';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const ACCENT_RE = /^#[0-9a-fA-F]{6}$/;
const COMPANY_RE = /^[^\u0000-\u001f<>]{0,80}$/;
const STATUS_WORDS = { ended: 'Ended', scheduled: 'Ending', moved: 'Moved', deprecated: 'Deprecated', vulnerable: 'Vulnerable', behind: 'Behind', ok: 'OK', unknown: 'Not checked' };
const noStore = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' };

const today = (ctx) => new Date(ctx.now()).toISOString().slice(0, 10);
const kv = (ctx) => ctx.env.BRAND || null;
const logoKey = (subId, ext) => `logo:${subId}:${ext}`;

export async function brandRow(ctx, subId) {
  return (await ctx.db.prepare('SELECT * FROM brands WHERE subscriber_id = ?').bind(subId).first()) || null;
}
const brandJson = (b) => ({
  company: b?.company || '',
  accent: b?.accent || DEFAULT_ACCENT,
  has_logo: Boolean(b && b.logo_version > 0),
  logo_url: b && b.logo_version > 0 ? `/projects/api/brand/logo.png?v=${b.logo_version}` : null,
  share_url: b?.fleet_share_token ? `https://scriptsold.com/projects/fleet/${b.fleet_share_token}` : null,
});

// The brand a PDF is made with: { company, accent, logo } or null when the account set nothing.
export async function brandForPdf(ctx, subId, { always = false } = {}) {
  const b = await brandRow(ctx, subId);
  if (!b && !always) return null;
  let logo = null;
  if (b && b.logo_version > 0 && kv(ctx)) {
    const buf = await kv(ctx).get(logoKey(subId, 'jpg'), 'arrayBuffer');
    if (buf) logo = { bytes: new Uint8Array(buf), w: b.logo_w, h: b.logo_h, components: b.logo_components };
  }
  if (!always && !(b.company || logo)) return null;
  return { company: b?.company || '', accent: b?.accent || DEFAULT_ACCENT, logo };
}

async function owner(ctx, request, { write = false } = {}) {
  if (write && !sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in to see your projects.') };
}
const projectsOf = async (ctx, subId) => (await ctx.db.prepare('SELECT * FROM projects WHERE subscriber_id = ? ORDER BY id').bind(subId).all()).results;

export async function fleetFor(ctx, subId) {
  const projects = await projectsOf(ctx, subId);
  const report = fleetReport(projects, today(ctx));
  // Row 6047: Vendor health across the fleet (from the stored weekly lookups; nothing is looked up here).
  report.vendors = fleetVendors(await vendorHealthFor(ctx, projects, today(ctx)), projects);
  return report;
}

const VH_CLASS = { healthy: 'ok', watch: 'behind', at_risk: 'scheduled', unknown: 'unknown' };
const VH_NOTE = 'From public filings and company signals, checked once a week. Signals, not an announcement: nothing here says a vendor is closing.';
const vendorDetail = (v) => [v.signals.map((s) => `${s.label}${s.date ? ` ${s.date}` : ''}`).join('; '), v.replacement ? `Named replacement: ${v.replacement.name}.` : ''].filter(Boolean).join('. ');

// ── the PDF ────────────────────────────────────────────────────────────────────────────────────────────────────────
export function fleetPdf(report, brand, { sample = false } = {}) {
  const title = sample ? 'Fleet report (sample)' : 'Fleet report';
  const n = report.projects.length;
  const cover = {
    title,
    lines: [
      `${n} project${n === 1 ? '' : 's'} checked for dead APIs, end-of-life runtimes and libraries, known vulnerabilities and deprecated packages.`,
      report.fleet_score === null ? '' : `Average risk score: ${report.fleet_score}/100 (100 = nothing to fix).`,
      report.estimate ? `Estimated upgrade work across the fleet: ${report.estimate.text} (a day is 8 hours).` : '',
      `Generated on ${report.generated_on}.`,
      sample ? 'SAMPLE: every project in this report is made up.' : '',
    ].filter(Boolean),
  };
  const blocks = [];
  const h = (text) => blocks.push({ text, size: 14, bold: true, gap: 6, accent: true });
  h('Projects');
  blocks.push({ text: `Risk score: 100 minus points for each finding (100 = nothing to fix). Columns: ${CATEGORIES.map(([, t]) => t).join(', ')}.`, size: 8, gap: 6 });
  for (const p of report.projects) {
    blocks.push({ text: `${p.name} (${p.kind_label}) - risk score ${p.risk_score === null ? 'not checked yet' : `${p.risk_score}/100`}`, size: 11, bold: true, gap: 1 });
    const parts = CATEGORIES.map(([k, t]) => `${t}: ${p.categories[k]}`).join(', ');
    blocks.push({ text: `${parts}. Last check: ${p.checked_at ? `${p.checked_at.slice(0, 10)}` : 'not yet'}.${report.estimate ? ` Estimated work: ${p.estimate ? hoursRange(p.estimate.lo, p.estimate.hi) : 'none'}.` : ''}`, size: 9, gap: 6 });
  }
  h('Totals');
  blocks.push({ text: CATEGORIES.map(([k, t]) => `${t}: ${report.totals[k]}`).join('   '), size: 10, gap: 10 });
  h('The 10 riskiest findings');
  if (!report.top.length) blocks.push({ text: 'Nothing to fix among what was checked.', size: 10 });
  report.top.forEach((f, i) => {
    blocks.push({ text: `${i + 1}. ${f.what} in ${f.project}: ${STATUS_WORDS[f.status] || f.status}${f.date ? ` (${f.date})` : ''}, -${f.points} points`, size: 10, bold: true, gap: 1 });
    blocks.push({ text: [f.why ? `Why: ${f.why}.` : '', f.note ? `${f.note.replace(/\.?$/, '.')}` : '', f.fix ? `Fix: ${f.fix}.` : '', f.url ? `Source: ${f.url}` : ''].filter(Boolean).join(' '), size: 9, gap: 5 });
  });
  h('Dates in the next 12 months');
  if (!report.timeline.length) blocks.push({ text: 'No shutdown or end-of-life date falls in the next 12 months.', size: 10 });
  for (const t of report.timeline) blocks.push({ text: `${t.date}  ${t.what} (${t.project}): ${STATUS_WORDS[t.status] || t.status}.${t.fix ? ` Fix: ${t.fix}.` : ''}${t.url ? ` Source: ${t.url}` : ''}`, size: 9, gap: 3 });
  blocks.push(...futuresBlocks(report.futures));   // row 6067: Futures across the fleet
  if (report.vendors && report.vendors.length) {
    h('Vendor health');
    for (const v of report.vendors) {
      blocks.push({ text: `${v.label}: ${v.name} (${v.domain}), used by ${v.projects.join(', ')}`, size: 10, bold: true, gap: 1 });
      const d = [vendorDetail(v), ...v.signals.filter((s) => s.url).slice(0, 4).map((s) => `Record: ${s.url}`)].filter(Boolean).join(' ');
      if (d) blocks.push({ text: d, size: 9, gap: 4 });
    }
    blocks.push({ text: VH_NOTE, size: 8, gap: 8 });
  }
  blocks.push({ text: FORMULA, size: 7, gap: 4 });
  blocks.push({ text: 'Every finding links to its dated source. Vulnerabilities from OSV.dev; exploited ones from the CISA list.', size: 7, gap: 0 });
  return textPdf({ title, blocks, brand: brand || { company: '', accent: DEFAULT_ACCENT, logo: null }, cover });
}

// ── the shared page ────────────────────────────────────────────────────────────────────────────────────────────────
export function renderFleetPage(report, brand, { base, sample = false } = {}) {
  const cats = CATEGORIES;
  const est = Boolean(report.estimate);
  const proj = report.projects.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.kind_label)}</td><td>${p.checked_at ? esc(p.checked_at.slice(0, 10)) : 'Not yet'}</td><td class="num">${p.risk_score === null ? '-' : `${p.risk_score}/100`}</td>${cats.map(([k]) => `<td class="num">${p.categories[k]}</td>`).join('')}${est ? `<td>${p.estimate ? esc(hoursRange(p.estimate.lo, p.estimate.hi)) : '-'}</td>` : ''}</tr>`).join('');
  const top = report.top.length ? `<ol class="fleet-top">${report.top.map((f) => `<li><strong>${esc(f.what)}</strong> in ${esc(f.project)}: <span class="st st-${esc(f.status)}">${esc(STATUS_WORDS[f.status] || f.status)}</span>${f.date ? ` (${esc(f.date)})` : ''}, <span title="Points this finding takes off the risk score">-${f.points}</span>. ${esc(f.note || '')}${f.fix ? ` Fix: ${esc(f.fix)}.` : ''}${f.url ? ` <a href="${esc(f.url)}" rel="noopener nofollow" target="_blank" title="The dated source, in a new tab">Source</a>` : ''}</li>`).join('')}</ol>` : '<p>Nothing to fix among what was checked.</p>';
  const tl = report.timeline.length ? `<ul class="fleet-timeline">${report.timeline.map((t) => `<li><time datetime="${esc(t.date)}">${esc(t.date)}</time> ${esc(t.what)} (${esc(t.project)}): ${esc(STATUS_WORDS[t.status] || t.status)}${t.url ? ` <a href="${esc(t.url)}" rel="noopener nofollow" target="_blank" title="The dated source, in a new tab">Source</a>` : ''}</li>`).join('')}</ul>` : '<p>No shutdown or end-of-life date falls in the next 12 months.</p>';
  const company = brand?.company || '';
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(company ? `${company}: ` : '')}Fleet report${sample ? ' (sample)' : ''}</title>
<link rel="stylesheet" href="/scan/styles.css"><link rel="stylesheet" href="/projects/projects.css">${base ? `<link rel="stylesheet" href="${base}/brand.css">` : ''}</head>
<body class="fleet-page"><main id="main-content">
<header class="fleet-head">${brand?.logo_url ? `<img class="fleet-logo" src="${esc(brand.logo_url)}" alt="${esc(company || 'Logo')}">` : ''}${company ? `<p class="fleet-company">${esc(company)}</p>` : ''}
<h1>Fleet report${sample ? ' (sample)' : ''}</h1>
<p class="sub">${report.projects.length} project${report.projects.length === 1 ? '' : 's'}. Generated on ${esc(report.generated_on)}.${report.fleet_score === null ? '' : ` Average risk score ${report.fleet_score}/100 (100 = nothing to fix).`}${est ? ` Estimated upgrade work: ${esc(report.estimate.text)}.` : ''}</p>
${base ? `<p class="actions"><a class="btn-quiet" href="${base}/export.pdf" download title="Download this report as a PDF">PDF</a></p>` : ''}</header>
<h2>Totals</h2>
<ul class="fleet-totals">${cats.map(([k, t, tip]) => `<li title="${esc(tip)}"><span class="n">${report.totals[k]}</span> ${esc(t)}</li>`).join('')}</ul>
<h2>Projects</h2>
<div class="table-wrap"><table class="overview"><thead><tr><th scope="col">Project</th><th scope="col">Type</th><th scope="col">Last check</th><th scope="col" title="${esc(FORMULA)}">Risk score</th>${cats.map(([, t, tip]) => `<th scope="col" title="${esc(tip)}">${esc(t)}</th>`).join('')}${est ? '<th scope="col" title="Upgrade work estimated from rules and counts, never guessed (a day is 8 hours)">Estimated work</th>' : ''}</tr></thead><tbody>${proj}</tbody></table></div>
<h2>The 10 riskiest findings</h2>
${top}
<h2>Dates in the next 12 months</h2>
${tl}
${report.vendors && report.vendors.length ? `<h2 title="The companies behind the APIs and SDKs your projects call, checked once a week">Vendor health</h2><ul class="vendor-list">${report.vendors.map((v) => `<li><span class="st st-${VH_CLASS[v.tier] || 'unknown'}" title="${esc(v.tip)}">${esc(v.label)}</span> <strong>${esc(v.name)}</strong> (${esc(v.domain)}), used by ${esc(v.projects.join(', '))}${v.signals.length ? `: ${v.signals.slice(0, 4).map((s) => `${esc(s.label)}${s.date ? ` ${esc(s.date)}` : ''}${s.url ? ` <a href="${esc(s.url)}" rel="noopener nofollow" target="_blank" title="The public record behind this sign, in a new tab">Record</a>` : ''}`).join('; ')}` : ''}${v.replacement ? `. Named replacement: <a href="${esc(v.replacement.url)}" rel="noopener nofollow" target="_blank">${esc(v.replacement.name)}</a>` : ''}</li>`).join('')}</ul><p class="muted small">${esc(VH_NOTE)}</p>` : ''}
<footer class="fleet-foot"><p class="muted small">${company ? `${esc(company)}. ` : ''}<a href="https://scriptsold.com" title="Scriptsold, in a new tab" target="_blank" rel="noopener">Made with Scriptsold</a>. Vulnerabilities from OSV.dev; exploited ones from the CISA list. Every finding links to its dated source. <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans" aria-label="Terms: the terms for using Scriptsold and its paid plans">Terms</a>.</p></footer>
</main></body></html>`;
  return htmlResponse(body, 200, { 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
}

// ── settings ───────────────────────────────────────────────────────────────────────────────────────────────────────
function b64bytes(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  try { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i); return out; } catch { return null; }
}
export function pngInfo(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 33 || sig.some((v, i) => bytes[i] !== v)) return null;
  const be = (o) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
  const w = be(16);
  const h = be(20);
  return w > 0 && h > 0 ? { w, h } : null;
}

async function saveBrand(ctx, request) {
  const o = await owner(ctx, request, { write: true });
  if (o.response) return o.response;
  const body = await readJson(request, 2 * Math.ceil((LOGO_MAX * 4) / 3) + 4000);
  if (body.response) return body.response;
  const v = body.value;
  const old = await brandRow(ctx, o.sub.id);
  const company = v.company === undefined ? old?.company || '' : String(v.company).trim();
  const accent = v.accent === undefined ? old?.accent || DEFAULT_ACCENT : String(v.accent);
  if (!COMPANY_RE.test(company)) return apiError(400, 'The company name can be up to 80 characters, without < or >.');
  if (!ACCENT_RE.test(accent)) return apiError(400, 'Pick the accent colour as #rrggbb, for example #0969da.');
  let logo = null;
  if (v.logo_png !== undefined || v.logo_jpg !== undefined) {
    const png = b64bytes(v.logo_png);
    const jpg = b64bytes(v.logo_jpg);
    if (!png || !jpg) return apiError(400, 'The logo did not arrive whole. Choose the file again.');
    if (png.length > LOGO_MAX || jpg.length > LOGO_MAX) return apiError(413, 'The logo is over 200 KB. Choose a smaller PNG or SVG.');
    const pi = pngInfo(png);
    const ji = jpegInfo(jpg);
    if (!pi || !ji || pi.w > 2000 || pi.h > 2000 || ji.w > 2000 || ji.h > 2000) return apiError(400, 'That logo could not be read. Choose a PNG or SVG file up to 200 KB.');
    if (!kv(ctx)) return apiError(503, 'Logos cannot be saved right now. Try again later.');
    logo = { png, jpg, ji };
  }
  const iso = nowIso(ctx);
  let version = old?.logo_version || 0;
  let dims = { w: old?.logo_w ?? null, h: old?.logo_h ?? null, c: old?.logo_components ?? null };
  if (logo) {
    version += 1;
    await kv(ctx).put(logoKey(o.sub.id, 'png'), logo.png);
    await kv(ctx).put(logoKey(o.sub.id, 'jpg'), logo.jpg);
    dims = { w: logo.ji.w, h: logo.ji.h, c: logo.ji.components };
  } else if (v.remove_logo === true && version > 0) {
    version = 0;
    dims = { w: null, h: null, c: null };
    if (kv(ctx)) { await kv(ctx).delete(logoKey(o.sub.id, 'png')); await kv(ctx).delete(logoKey(o.sub.id, 'jpg')); }
  }
  await ctx.db.prepare('INSERT INTO brands (subscriber_id, company, accent, logo_version, logo_w, logo_h, logo_components, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (subscriber_id) DO UPDATE SET company = excluded.company, accent = excluded.accent, logo_version = excluded.logo_version, logo_w = excluded.logo_w, logo_h = excluded.logo_h, logo_components = excluded.logo_components, updated_at = excluded.updated_at')
    .bind(o.sub.id, company, accent, version, dims.w, dims.h, dims.c, iso).run();
  return json({ ok: true, brand: brandJson(await brandRow(ctx, o.sub.id)) });
}

async function logoResponse(ctx, subId, b) {
  if (!b || !(b.logo_version > 0) || !kv(ctx)) return new Response('Not found', { status: 404, headers: noStore });
  const buf = await kv(ctx).get(logoKey(subId, 'png'), 'arrayBuffer');
  if (!buf) return new Response('Not found', { status: 404, headers: noStore });
  return new Response(buf, { headers: { ...noStore, 'content-type': 'image/png', 'content-security-policy': "default-src 'none'" } });
}

async function shareFleet(ctx, request) {
  const o = await owner(ctx, request, { write: true });
  if (o.response) return o.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const old = await brandRow(ctx, o.sub.id);
  const token = body.value.on === true ? old?.fleet_share_token || randomToken() : null;
  const iso = nowIso(ctx);
  await ctx.db.prepare('INSERT INTO brands (subscriber_id, fleet_share_token, updated_at) VALUES (?, ?, ?) ON CONFLICT (subscriber_id) DO UPDATE SET fleet_share_token = excluded.fleet_share_token, updated_at = excluded.updated_at').bind(o.sub.id, token, iso).run();
  return json({ ok: true, brand: brandJson(await brandRow(ctx, o.sub.id)) });
}

const pdfResponse = (bytes, name) => new Response(bytes, { headers: { ...noStore, 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"` } });
const fileName = (company) => `${(company || 'scriptsold').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'scriptsold'}-fleet-report.pdf`;
const gone = () => htmlResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not shared</title></head><body><p>This link is not shared any more, or never was.</p></body></html>', 404, { 'x-robots-tag': 'noindex' });

async function sharedFleet(ctx, token, rest) {
  if (!TOKEN_RE.test(token)) return gone();
  const b = await ctx.db.prepare('SELECT * FROM brands WHERE fleet_share_token = ?').bind(token).first();
  if (!b) return gone();
  const base = `/projects/fleet/${token}`;
  if (rest === 'logo.png') return logoResponse(ctx, b.subscriber_id, b);
  if (rest === 'brand.css') return new Response(brandCss(b.accent), { headers: { ...noStore, 'content-type': 'text/css; charset=utf-8' } });
  const report = await fleetFor(ctx, b.subscriber_id);
  if (rest === 'export.pdf') return pdfResponse(fleetPdf(report, await brandForPdf(ctx, b.subscriber_id, { always: true })), fileName(b.company));
  if (rest) return gone();
  return renderFleetPage(report, { company: b.company, logo_url: b.logo_version > 0 ? `${base}/logo.png?v=${b.logo_version}` : null }, { base });
}
export const brandCss = (accent) => {
  const a = ACCENT_RE.test(accent || '') ? accent : DEFAULT_ACCENT;
  return `.fleet-page h1, .fleet-page h2, .fleet-company { color: ${a}; }\n.fleet-head { border-top: 8px solid ${a}; }\n.fleet-totals .n { color: ${a}; }\n`;
};

export async function routeFleet(ctx, request, path) {
  const m = request.method;
  if (path === '/projects/api/fleet' && m === 'GET') {
    const o = await owner(ctx, request);
    if (o.response) return o.response;
    return json({ ok: true, report: await fleetFor(ctx, o.sub.id), brand: brandJson(await brandRow(ctx, o.sub.id)) });
  }
  if (path === '/projects/api/fleet/export.pdf' && m === 'GET') {
    const o = await owner(ctx, request);
    if (o.response) return o.response;
    const brand = await brandForPdf(ctx, o.sub.id, { always: true });
    return pdfResponse(fleetPdf(await fleetFor(ctx, o.sub.id), brand), fileName(brand.company));
  }
  if (path === '/projects/api/fleet/share' && m === 'POST') return shareFleet(ctx, request);
  if (path === '/projects/api/brand' && m === 'POST') return saveBrand(ctx, request);
  if (path === '/projects/api/brand/logo.png' && m === 'GET') {
    const o = await owner(ctx, request);
    if (o.response) return o.response;
    return logoResponse(ctx, o.sub.id, await brandRow(ctx, o.sub.id));
  }
  const x = /^\/projects\/fleet\/([^/]+)(?:\/(export\.pdf|logo\.png|brand\.css))?\/?$/.exec(path);
  if (x && (m === 'GET' || m === 'HEAD')) return sharedFleet(ctx, x[1], x[2] || null);
  return null;
}
