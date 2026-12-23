// Row 6064: the Doomsday Check, scriptsold.com/doomsday. Row 6135: rebuilt around the findings (src/lib/doomsday-findings.js). A free, no-signup page: type a company or its domain and see its
// doom meter (healthy / watch / at risk), each dated warning sign with the record behind it, and replacement options when
// the company sells an API in our graveyard. Same engine as Projects vendor health and the MCP tool vendor_health
// (row 6047): the stored weekly lookup answers for free; a new lookup is spent only on a POST (the box or the
// "Check now" button), inside a per-network daily cap and a daily budget of its own. A GET never spends anything, so
// crawlers and share-card readers cost nothing.
//
//   GET  /doomsday                 the page with the box (?q= resolves and redirects to the result page)
//   POST /doomsday/check           q = company or domain: resolve, 303 to the result page, which checks it live (row 6151)
//   POST /doomsday/<domain>/part/<records|status|pages|stack>   one part of the live check, JSON (row 6151; stack: row 6194)
//   GET  /doomsday/<domain>        the result page (shareable; its own share card)
//   POST /doomsday/<domain>        "Check now" for a company not looked up this week
//   GET  /doomsday/sitemap.xml     the indexable results
//   GET  /doomsday/og/<card>.png   the share cards (static assets, scripts/doomsday-og.mjs)
import { cleanVendorDomain, replacementOptions, vendorRiskLimits, VENDOR_PACKAGES } from '../lib/vendor-risk.js';
import { KIND_NAMES, timelineOn, vendorTimeline } from '../lib/vendor-archive.js';   // row 6222: the evidence archive
import { doomFrom, readStatus, storeStatus, statusReadsOn, pageReadsOn, STATUS_HOURS, STATUS_DAYS, STATUS_SIGN } from '../lib/doomsday-findings.js';
import { vendorPageInfo, PAGE_DAYS, SIGN_DAYS } from '../lib/vendor-pages.js';
import { readPagesNow } from '../jobs/doomsday.js';
import { lookupAndStore } from '../jobs/vendor-risk.js';
import { WELL_KNOWN, WELL_KNOWN_LIST } from '../lib/doomsday-domains.js';
import { hmacHex } from '../lib/crypto.js';
import { packCheckout, packPage } from './billing.js';   // row 6169
import { isoDate, minusHours, nowIso } from '../lib/time.js';
import { storedAudit, auditFresh, runAudit, communityAdvice, AUDIT_DAYS } from '../lib/site-audit.js';   // row 6194: neglect signs and tool stack

const SITE = 'https://scriptsold.com';
// Row 6135 fix: the graveyard pages live on watch.scriptsold.com (scriptsold.com/graveyard/<id>/ answers 404).
const WATCH = 'https://watch.scriptsold.com';
const BASE = '/doomsday';
const MAX_Q = 200;

export function doomsdayLimits(env = {}) {
  const n = (v, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? x : d; };
  return {
    perIpDaily: n(env.DOOMSDAY_IP_DAILY, 5),        // new lookups a day from one network address
    daily: n(env.DOOMSDAY_DAILY_MAX, 150),          // new lookups a day from the page, everyone together (row 6218: was 30)
    dailyCredits: n(env.DOOMSDAY_DAILY_CREDITS, 1000),   // row 6218: FoxAPIs credits a day for those lookups (1000, about $1)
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
// Row 6207: edit distance, for "Did you mean" on a typo (Stirpe -> Stripe). Small strings only.
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  // optimal string alignment: a swap of two letters (Stirpe) counts as one edit
  let pp = null, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (pp && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], pp[j - 2] + 1);
    }
    pp = prev; prev = cur;
  }
  return prev[b.length];
}
export function resolveCompany(input, registry) {
  let q = String(input || '').trim().slice(0, MAX_Q);
  if (!q) return { error: 'Type a company name or its website, for example stripe.com.' };
  // Row 6207: an email address means its company's website (saul@stripe.com -> stripe.com)
  const em = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(q);
  if (em) q = em[1];
  if (/[.]/.test(q) && /\s/.test(q) && cleanVendorDomain(q.replace(/\s+/g, ''))) q = q.replace(/\s+/g, '');   // "stripe. com"
  if (/[.]/.test(q) && !/\s/.test(q)) {
    const d = cleanVendorDomain(q);
    return d ? { domain: d } : { error: 'That does not look like a website. Try something like stripe.com.' };
  }
  const key = q.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (KNOWN_NAMES.has(key)) return { domain: KNOWN_NAMES.get(key) };
  const api = (registry?.apis || []).find((a) => String(a.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(key) && (a.hosts || []).length);
  if (api && key.length >= 3) { const d = cleanVendorDomain(api.hosts[0]); if (d) return { domain: d }; }
  // Row 6207: a near miss of a company we know gets a suggestion; a long or odd entry gets a short plain answer
  if (key.length >= 4 && key.length <= 30) {
    let best = null;
    for (const [k, d] of KNOWN_NAMES) { const n = editDistance(key, k); if (n <= (key.length >= 9 ? 2 : 1) && (!best || n < best.n)) best = { n, d }; }
    if (best) return { error: `We do not know which website "${q}" is. Did you mean ${best.d}? Type that, or the company's own domain.`, suggest: best.d };
  }
  if (!key || key.length > 30) return { error: 'Type one company name or its website, for example stripe.com.' };
  return { error: `We do not know which website "${q}" is. Type its domain instead, for example ${key}.com.` };
}

// Row 6207: a domain that now answers from another website (neon.tech -> neon.com, railway.app -> railway.com) is checked
// as that website: the old domain has no status page, pages or company records of its own, so it read as "Unknown".
// A permanent redirect (301/308) of the home page to another registered domain only, one hop, at most 2.5 seconds.
const MOVE_UA = 'scriptsold-doomsday/0.1 (+https://scriptsold.com/doomsday)';
export async function movedTo(ctx, domain) {
  if (!ctx.fetch) return null;
  try {
    const r = await ctx.fetch(`https://${domain}/`, { redirect: 'manual', headers: { 'user-agent': MOVE_UA }, signal: AbortSignal.timeout(2500) });
    try { r.body?.cancel?.(); } catch { /* nothing to cancel */ }
    if (r.status !== 301 && r.status !== 308) return null;
    const to = cleanVendorDomain(new URL(r.headers.get('location') || '', `https://${domain}/`).hostname);
    return to && to !== domain ? to : null;
  } catch { return null; }
}
const movedPath = async (ctx, domain) => { const to = await movedTo(ctx, domain); return to ? `${BASE}/${to}?from=${encodeURIComponent(domain)}` : `${BASE}/${domain}`; };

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
    id: a.id, name: a.name, status: a.status, date: a.date || '', url: safeUrl(a.source?.url),
    options: (options?.apis?.[a.id] || []).filter((o) => o && o.name && safeUrl(o.url)).slice(0, 3).map((o) => ({ name: String(o.name), url: o.url, labels: Array.isArray(o.labels) ? o.labels.map(String) : [], size: o.size || '', warning: o.warning ? String(o.warning) : '', migration_url: safeUrl(o.migration_url) || '', pricing_url: safeUrl(o.pricing_url) || '' })), // row 6136: labels, effort, links
  }));
}
// Row 6308: a graveyard page exists only for an API with a dated notice and a recorded replacement (scripts/graveyard.mjs);
// every other API has its status page at /service/<id>/. Never link a page that answers 404. With the static assets at hand
// the page is looked up; without them (tests) a recorded replacement option stands in for it.
export async function gravePages(ctx, ids) {
  if (!ctx.env?.ASSETS || !ids.length) return null;
  const out = new Set();
  await Promise.all([...new Set(ids)].map(async (id) => {
    try { const r = await ctx.env.ASSETS.fetch(new Request(`${WATCH}/graveyard/${encodeURIComponent(id)}/`)); if (r.status < 400) out.add(id); } catch { /* treated as no page */ }
  }));
  return out;
}
export const exitHref = (a, pages) => ((pages ? pages.has(a.id) : (a.options || []).length > 0) ? `${WATCH}/graveyard/${a.id}/` : `${WATCH}/service/${a.id}/`);
const statusRow = (ctx, domain) => ctx.db.prepare('SELECT * FROM doomsday_status WHERE domain = ?').bind(domain).first();
// Row 6151: the state of each part of the check for one company. done = answered recently enough; todo = to run now;
// queued = the records lookup waits for the next records run (the free daily checks were used up).
export function partsOf(ctx, { row, status, site }) {
  const lim = vendorRiskLimits(ctx.env);
  const weekAgo = minusHours(ctx, lim.days * 24);
  const records = row?.error === 'queued' ? 'queued'
    : row && row.checked_at >= weekAgo && (!row.error || row.error === 'company not identified') ? 'done' : 'todo';
  const statusPart = !statusReadsOn(ctx.env) || (status && status.checked_at >= minusHours(ctx, STATUS_HOURS)) ? 'done' : 'todo';
  const pages = !pageReadsOn(ctx.env) || (site && site.discovered_at && site.discovered_at >= minusHours(ctx, PAGE_DAYS * 24) && site.discover_status !== 'reading') ? 'done' : 'todo';
  return { records, status: statusPart, apis: 'done', pages, complete: records !== 'todo' && statusPart === 'done' && pages === 'done' };
}
// Row 6194: the site audit (neglect signs, tool stack) is its own part. It never holds back the verdict.
const stackPart = (ctx, audit) => (auditFresh(audit, ctx.now()) ? 'done' : 'todo');
export async function doomOf(ctx, domain, { tried = false } = {}) {
  const lim = vendorRiskLimits(ctx.env);
  const row = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(domain).first();
  const status = await statusRow(ctx, domain);
  const site = await ctx.db.prepare('SELECT * FROM vendor_sites WHERE domain = ?').bind(domain).first();
  const fresh = Boolean(row && !row.error && row.checked_at >= minusHours(ctx, lim.days * 24));
  const name = row?.name && row.name !== domain ? row.name : nameOf(domain, ctx.registry);
  const info = (await vendorPageInfo(ctx, [domain])).get(domain) || null;
  const pages = info || site ? { ...(info || { checked: 0, checked_on: null, sign: null }), discover_status: site?.discover_status || null } : null;
  const parts = partsOf(ctx, { row, status, site });
  const audit = await storedAudit(ctx, domain);
  parts.stack = stackPart(ctx, audit);
  // Row 6151: after a live check ran (?tried=1), a part that did not finish is named instead of shown as still checking.
  if (tried && !parts.complete) { parts.unfinished = ['records', 'status', 'pages'].filter((p) => parts[p] === 'todo'); parts.complete = true; }
  const doom = doomFrom({ domain, name, row, status, pages, registry: ctx.registry, today: isoDate(ctx), complete: parts.complete });
  const sourced = doom.findings.filter((f) => f.sign && f.url).length;
  return { domain, name, row, status, site, parts, fresh, doom, n: doom.n, sourced, audit, graveyard: graveyardOf(domain, ctx.registry, await replacementOptions(ctx)) };
}
// Indexed only when it says something sourced about a company people search for.
export const indexable = (d) => WELL_KNOWN.has(d.domain) && d.n >= 1 && d.sourced >= 1;
const cardOf = (d) => (d.doom.tier === 'unknown' || !d.parts?.complete ? 'unknown-0' : d.doom.tier === 'healthy' ? 'healthy-0' : d.doom.tier === 'watch' ? 'watch-1' : `at_risk-${Math.min(6, Math.max(2, d.n))}`);

// Row 6135: "Closest to midnight": the companies checked, the most warning signs first, at most two healthy ones.
// Three queries in all, whatever the list length.
// Never on the landing list (their result pages still answer): makers of the models we use (copy rule: no model names).
const NOT_LISTED = new Set(['openai.com', 'anthropic.com']);
export async function closestToMidnight(ctx, max = 18) {
  const rows = new Map((await ctx.db.prepare('SELECT * FROM vendor_risk').all()).results.map((r) => [r.domain, r]));
  const sts = new Map((await ctx.db.prepare('SELECT * FROM doomsday_status').all()).results.map((r) => [r.domain, r]));
  const sites = new Map((await ctx.db.prepare("SELECT domain FROM vendor_sites WHERE discovered_at IS NOT NULL AND discover_status <> 'reading'").all()).results.map((r) => [r.domain, true]));
  const domains = [...new Set([...rows.keys(), ...sts.keys()])].filter((d) => WELL_KNOWN.has(d) && !NOT_LISTED.has(d));
  const pages = await vendorPageInfo(ctx, domains);
  const today = isoDate(ctx);
  const all = domains.map((domain) => {
    const row = rows.get(domain) || null;
    const name = row?.name && row.name !== domain ? row.name : nameOf(domain, ctx.registry);
    const doom = doomFrom({ domain, name, row, status: sts.get(domain) || null, pages: pages.get(domain) || null, registry: ctx.registry, today });
    return { domain, name, doom, last: [row?.checked_at, sts.get(domain)?.checked_at].filter(Boolean).sort().pop() || '' };
  }).filter((x) => x.doom.tier !== 'unknown' && rows.has(x.domain) && rows.get(x.domain).error !== 'queued' && (sts.has(x.domain) || !statusReadsOn(ctx.env)) && (sites.has(x.domain) || !pageReadsOn(ctx.env)));   // row 6151: finished dossiers only (records, status, pages)
  const risky = all.filter((x) => x.doom.n > 0).sort((a, b) => b.doom.n - a.doom.n || b.doom.findings.length - a.doom.findings.length || b.last.localeCompare(a.last));
  const calm = all.filter((x) => x.doom.n === 0).sort((a, b) => b.last.localeCompare(a.last)).slice(0, 2);
  return [...risky.slice(0, max - calm.length), ...calm];
}

// ── Spending a lookup ────────────────────────────────────────────────────────────────────────────────────────────────
// -> { ok: true } or { status, message }. Counts only lookups that would spend: a stored answer is free.
async function spend(ctx, request, domain) {
  const lim = doomsdayLimits(ctx.env);
  if (!ctx.env.FOXAPIS_INTERNAL_KEY) return { status: 503, message: 'New checks are paused right now. Companies already checked this week still answer.' };
  const day = isoDate(ctx);
  const who = await hmacHex(ctx.env.APP_SECRET || 'no-secret', `doomsday|${day}|${request.headers.get('cf-connecting-ip') || 'unknown'}`);
  const q = await ctx.db.prepare('SELECT n FROM scan_quota WHERE who = ? AND day = ?').bind(who, day).first();
  if ((q?.n || 0) >= lim.perIpDaily) return { status: 429, message: `That is ${lim.perIpDaily} new checks from your network today, the most we run for free. Companies already checked this week still answer, and the limit resets at midnight UTC.` };
  const spent = await ctx.db.prepare("SELECT count(*) AS n, coalesce(sum(credits), 0) AS c FROM vendor_risk_calls WHERE source = 'doomsday' AND created_at > ?").bind(minusHours(ctx, 24)).first();
  const used = Number(spent?.n) || 0;
  if (used >= lim.daily || (Number(spent?.c) || 0) + 10 > lim.dailyCredits) return { status: 429, message: 'Today\'s free new checks are used up. Companies already checked this week still answer. Try again tomorrow.' };
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM scan_quota WHERE day < ?').bind(day),
    ctx.db.prepare('INSERT INTO scan_quota (who, day, n) VALUES (?, ?, 1) ON CONFLICT (who, day) DO UPDATE SET n = n + 1').bind(who, day),
  ]);
  await lookupAndStore(ctx, { domain, name: nameOf(domain, ctx.registry) }, 'doomsday');
  return { ok: true };
}

// ── The live check (row 6151) ────────────────────────────────────────────────────────────────────────────────────────
// A typed domain is checked right then: the page runs the parts below in parallel and shows each line as it finishes.
export const PART_NAMES = { records: 'Layoff and filing records', status: 'Status page', apis: 'APIs being retired', pages: 'Its pricing, docs and changelog pages', stack: 'Its website: old code, upkeep and tools' };
// Row 6194: one line for the site audit.
export function auditLine(a) {
  if (!a) return 'reading';
  if (!a.read) return `Could not read the site: ${a.why || 'no answer'}`;
  const signs = (a.neglect || []).filter((n) => n.sign).length;
  return `${plural(signs, 'neglect sign')}, ${plural((a.tools || []).length, 'tool')} found${a.community?.read ? ', its Discord read' : ''}`;
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// One line per part, from what is stored now. -> { state: done | queued | todo, line }
export function partLine(d, part) {
  const st = d.parts[part];
  const c = d.doom.checked;
  if (part === 'apis') return { state: 'done', line: c[2].result };
  if (part === 'stack') return st === 'done' ? { state: 'done', line: auditLine(d.audit) } : { state: 'todo', line: 'reading' };
  if (st === 'queued') return { state: 'queued', line: 'Today\'s free record lookups are used up. Yours is queued for our next records run, every 10 minutes; this page shows it when it is done.' };
  if (st === 'todo') return { state: 'todo', line: part === 'pages' ? 'reading' : 'checking' };
  if (part === 'records') return { state: 'done', line: c[0].result };
  if (part === 'status') return { state: 'done', line: c[1].result };
  return { state: 'done', line: c[3].result };
}
// Put a records lookup in line for the next refresh run (src/jobs/doomsday.js takes queued domains first). A stored answer
// stays; only its error notes the wait.
async function queueRecords(ctx, domain) {
  await ctx.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES (?, ?, ?, 'queued') ON CONFLICT(domain) DO UPDATE SET error = 'queued'")
    .bind(domain, nameOf(domain, ctx.registry), nowIso(ctx)).run();
}
// Run one part now. -> { state, line } (the line as the page shows it)
export async function runPart(ctx, request, domain, part) {
  try {
    if (part === 'status') {
      if (statusReadsOn(ctx.env)) await storeStatus(ctx, await readStatus(ctx, domain), nowIso(ctx));
    } else if (part === 'pages') {
      if (pageReadsOn(ctx.env)) await readPagesNow(ctx, domain);
    } else if (part === 'stack') {
      if (!auditFresh(await storedAudit(ctx, domain), ctx.now())) await runAudit(ctx, domain, nameOf(domain, ctx.registry));
    } else if (part === 'records') {
      const before = await doomOf(ctx, domain);
      if (before.parts.records === 'todo') {
        const s = await spend(ctx, request, domain);
        if (!s.ok) await queueRecords(ctx, domain);
        else {
          const row = await ctx.db.prepare('SELECT error FROM vendor_risk WHERE domain = ?').bind(domain).first();
          if (row?.error && row.error !== 'company not identified') await queueRecords(ctx, domain);   // did not finish: try again next run
        }
      }
    }
  } catch (e) {
    console.log('doomsday_part_error', part, String(e?.message || e).slice(0, 120));
    if (part === 'records') await queueRecords(ctx, domain).catch(() => {});
    return { state: 'failed', line: part === 'records' ? 'Did not finish. Queued for our next records run, every 10 minutes.' : 'Did not finish this time. We read it again within a day.' };
  }
  const d = await doomOf(ctx, domain);
  const r = partLine(d, part);
  if (r.state === 'todo') return { state: 'failed', line: 'Did not finish this time. We read it again within a day.' };
  return r;
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
// A part may only be started from our own pages (a browser sends Origin on a POST from script).
function sameSite(request) {
  const o = request.headers.get('origin');
  if (!o) return true;
  try { const h = new URL(o).hostname; return h === 'scriptsold.com' || h.endsWith('.scriptsold.com') || h === new URL(request.url).hostname; } catch { return false; }
}

// ── Pages ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Row 6135: rebuilt. The findings lead every result; the meter is a gauge; every kind of finding has its own icon; the art
// is our fox crew (public/doomsday/art). The film nod is in our own words only (a doomsday clock, an exit plan, a villain
// you did not see coming): no film names, characters or art.
const COLORS = { healthy: '#22c55e', watch: '#f59e0b', at_risk: '#ef4444', unknown: '#64748b' };
const ANGLE = { healthy: -58, watch: 0, at_risk: 58 };
const MEANING = {
  at_risk: (n) => `At risk means ${n} warning signs at once. That is a reason to know your way out, not proof of anything.`,
  watch: () => 'Watch means one warning sign. Worth knowing. Healthy companies show one now and then.',
  healthy: () => 'Healthy means no warning sign in the places we could read.',
  unknown: () => 'We tried all four places and none had anything we could read about this company. That is not a clean bill of health: the table below says why each place came up empty.',
};
// Row 6151: the places that had nothing readable, named in the verdict so "Healthy" never hides them.
const SHORT_WHAT = { 'Layoff notices, company filings, funding filings and top departures': 'company records', 'Its public status page': 'its public status page', 'Its own pricing, docs, changelog and status pages': 'its own pages' };
const unreadNote = (doom) => {
  const un = doom.checked.filter((c) => c.read === false);
  if (!un.length || doom.tier === 'unknown') return '';
  return ` Not readable this time: ${un.map((c) => SHORT_WHAT[c.what] || c.what.toLowerCase()).join('; ')} (why, below).`;
};
// Row 6146 (v1.1): "12.18.26 is doomsday. When is your API's?" A countdown (days and hours) to every known end date.
// The page prints it; /doomsday/countdown.js keeps it ticking (the CSP allows scripts from this site only).
export function untilText(endIso, nowMs) {
  const ms = Date.parse(`${endIso}T00:00:00Z`) - nowMs;
  if (!(ms > 0)) return null;
  const h = Math.floor(ms / 3600000);
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}, ${h % 24} hour${h % 24 === 1 ? '' : 's'}`;
}
const countdown = (endIso, nowMs, what) => {
  const t = untilText(endIso, nowMs);
  return t ? `<span class="cd" data-end="${esc(endIso)}T00:00:00Z" title="Time left until ${esc(what)} ends on ${esc(endIso)} (days, hours)">${esc(t)}</span>` : '';
};
// The nearest end date still ahead among a company's APIs on our list, or null.
export function nextDoom(graveyard, today) {
  return graveyard.filter((a) => a.status === 'scheduled' && a.date && a.date > today).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}
// The APIs on our list whose end is still ahead, soonest first, with the company each belongs to.
function endingNext(registry, today, max = 6) {
  return (registry?.apis || []).filter((a) => a.status === 'scheduled' && a.date && a.date > today && (a.hosts || []).length)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, max)
    .map((a) => ({ id: a.id, name: a.name, date: a.date, domain: cleanVendorDomain(a.hosts[0]) }));
}
// Row 6212 (Saul 2026-12-22): two calm lines for a company with signs but no announced end date.
const NO_DATE = { watch: 'Nothing ending. Worth keeping an eye on.', at_risk: 'No end date announced. Know your way out.' };
const noDate = (tier) => (tier === 'watch' ? NO_DATE.watch : NO_DATE.at_risk);
const STYLE = `
:root{color-scheme:dark;--bg:#0d0b0a;--fg:#f4ece0;--mut:#b3a796;--card:#17130f;--line:#352b22;--link:#ffb35c;--acc:#ff9a1f;--red:#e0442e}
*{box-sizing:border-box}html{background:#0d0b0a}body{margin:0;font:17px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:transparent;color:var(--fg);position:relative;z-index:0}
a{color:var(--link)}main{max-width:980px;margin:0 auto;padding:24px 20px 60px}
.top{display:flex;justify-content:space-between;align-items:center;font-size:.95rem}.top a{color:var(--fg);text-decoration:none;font-weight:700}
.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:28px;align-items:center;margin:26px 0 10px}
@media(max-width:760px){.hero{grid-template-columns:1fr}.hero figure{order:-1}}
figure{margin:0}figure img{width:100%;height:auto;display:block;border-radius:16px;border:3px solid #000;box-shadow:0 12px 40px #000a}
/* row 6168: the fox over the city at a minute to midnight is the whole page background. A fixed layer (not
   background-attachment:fixed, which jumps on phones) scaled with cover; the tall crop on narrow screens; a dark
   overlay so every line reads. AVIF first, WebP fallback, smaller files on smaller screens. */
body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background-color:#0d0b0a;
background-image:linear-gradient(90deg,rgba(13,11,10,.70) 0%,rgba(13,11,10,.60) 42%,rgba(13,11,10,.32) 75%,rgba(13,11,10,.41) 100%),linear-gradient(rgba(13,11,10,0) 55%,rgba(13,11,10,.56) 100%),url(/doomsday/art/bg-wide.webp);
background-image:linear-gradient(90deg,rgba(13,11,10,.70) 0%,rgba(13,11,10,.60) 42%,rgba(13,11,10,.32) 75%,rgba(13,11,10,.41) 100%),linear-gradient(rgba(13,11,10,0) 55%,rgba(13,11,10,.56) 100%),image-set(url(/doomsday/art/bg-wide.avif) type("image/avif"),url(/doomsday/art/bg-wide.webp) type("image/webp"));
background-size:cover;background-position:65% center;background-repeat:no-repeat}
@media(max-width:1600px){body::before{background-image:linear-gradient(90deg,rgba(13,11,10,.70) 0%,rgba(13,11,10,.60) 42%,rgba(13,11,10,.32) 75%,rgba(13,11,10,.41) 100%),linear-gradient(rgba(13,11,10,0) 55%,rgba(13,11,10,.56) 100%),image-set(url(/doomsday/art/bg-wide-1600.avif) type("image/avif"),url(/doomsday/art/bg-wide-1600.webp) type("image/webp"))}}
@media(max-width:760px),(orientation:portrait){body::before{background-position:center top;background-image:linear-gradient(rgba(13,11,10,.58),rgba(13,11,10,.69) 50%,rgba(13,11,10,.74)),image-set(url(/doomsday/art/bg-tall.avif) type("image/avif"),url(/doomsday/art/bg-tall.webp) type("image/webp"))}}
@media(max-width:480px){body::before{background-image:linear-gradient(rgba(13,11,10,.58),rgba(13,11,10,.69) 50%,rgba(13,11,10,.74)),image-set(url(/doomsday/art/bg-tall-720.avif) type("image/avif"),url(/doomsday/art/bg-tall-720.webp) type("image/webp"))}}
.hero.clock{grid-template-columns:1fr;padding:30px 0 20px;min-height:min(62vh,560px)}
.hero.clock>div{max-width:620px}
.hero.clock h1,.hero.clock .lead{text-shadow:0 2px 12px #000}
/* row 6203: the overlay is lighter, so the two small coloured labels get their own dark backing (AA over the fox art) */
.hero.clock .device{background:rgba(13,11,10,.9);color:#ff6a50;border-color:#ff6a50}.hero.clock .kicker{display:inline-block;background:rgba(13,11,10,.85);padding:3px 8px;border-radius:4px}.hero.clock .ex{text-shadow:0 1px 6px #000}
@media(max-width:760px){.hero.clock{padding:14px 0 6px;min-height:0}}
ul.live .pl{color:var(--mut)}ul.live li[data-state="done"] .pl{color:var(--fg)}ul.live li[data-state="failed"] .pl,ul.live li[data-state="queued"] .pl{color:#ffcf8a}
figcaption{color:var(--mut);font-size:.85rem;margin-top:6px}
.kicker{letter-spacing:.25em;text-transform:uppercase;color:var(--acc);font-weight:800;font-size:.8rem;margin:0 0 8px}
h1{font-size:clamp(2.1rem,5.4vw,3.5rem);line-height:1.04;margin:0 0 14px;font-weight:900}
h2{font-size:1.5rem;margin:40px 0 10px}
h2.ark{font-size:clamp(1.55rem,5.6vw,2.35rem);line-height:1.12;text-wrap:balance;font-weight:900;letter-spacing:-.01em;color:#fff;text-align:center;margin:56px 0 22px;padding:18px 16px;background:rgba(10,8,6,.82);border-top:3px solid var(--acc);border-bottom:3px solid var(--acc);border-radius:10px;text-shadow:0 2px 12px #000}
.lead{font-size:1.15rem;color:#e6dccd;margin:0 0 22px}
form.box{display:flex;gap:10px;flex-wrap:wrap}form.box input{flex:1 1 240px;font:inherit;font-size:1.15rem;padding:15px 17px;border-radius:12px;border:2px solid var(--line);background:#120f0c;color:var(--fg)}
form.box input:focus{outline:none;border-color:var(--acc)}
button,.btn{font:inherit;font-weight:800;font-size:1.05rem;padding:15px 22px;border-radius:12px;border:0;background:var(--acc);color:#1a0f05;cursor:pointer;text-decoration:none;display:inline-block}
.btn.quiet{background:transparent;color:var(--fg);border:2px solid var(--line)}
/* Row 6193: the exit-plan pack button, vivid cyan used nowhere else (contrast 12:1 with its dark text, AA) */
button.packbuy{background:#00e5ff;color:#04161b;font-weight:900;font-size:1.12rem;box-shadow:0 0 0 3px rgba(0,229,255,.25),0 0 22px rgba(0,229,255,.55)}button.packbuy:hover,button.packbuy:focus-visible{background:#5cf0ff;outline:3px solid #fff;outline-offset:2px}
.packline{margin:12px 0 0;padding:8px 12px;border-left:3px solid #00e5ff;background:rgba(0,229,255,.07);font-size:.95rem}.packline a{color:#5cf0ff}
.how h2{margin-top:28px}.how li{margin:6px 0}
.pack .sample{margin-left:6px;font-weight:700}.pack .answers{display:block;margin:12px 0 4px;font-size:1.05rem}
.ex{color:var(--mut);margin:12px 0 0;font-size:.95rem}.ex a{margin-right:12px}
.how{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin:14px 0}@media(max-width:760px){.how{grid-template-columns:1fr 1fr}}
.how div{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}.how b{display:block;margin:6px 0 4px}.how p{margin:0;color:var(--mut);font-size:.93rem}
.ico{width:26px;height:26px;stroke:var(--acc);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;margin:24px 0}
.verdict{display:grid;grid-template-columns:220px 1fr;gap:22px;align-items:center}@media(max-width:600px){.verdict{grid-template-columns:1fr}}
.tier{font-size:clamp(2.3rem,7vw,3.6rem);font-weight:900;margin:0;line-height:1}.count{font-size:1.25rem;font-weight:700;margin:6px 0 8px}
.meaning{color:#e6dccd;margin:0}
ul.finds{list-style:none;padding:0;margin:8px 0 0}ul.finds>li{display:flex;gap:12px;padding:14px 0;border-top:1px solid var(--line)}
ul.finds .t{font-weight:700}ul.finds .d{color:var(--mut);font-size:.9rem}ul.finds .q{color:var(--mut);font-size:.9rem;font-style:italic}
ul.finds .sign{color:var(--red);font-size:.75rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-left:6px}
ul.sub{margin:6px 0 0;padding-left:18px;color:var(--mut);font-size:.92rem}
table.checked{width:100%;border-collapse:collapse;font-size:.95rem}table.stack th{text-align:left;font-size:.8rem;color:var(--mut);padding:6px}table.checked td{padding:8px 6px;border-top:1px solid var(--line);vertical-align:top}table.checked td:last-child{color:var(--mut)}
.muted{color:var(--mut)}.small{font-size:.9rem}.err{color:#ffb4a6;font-weight:600}
.next{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0 0}
.plan{display:grid;grid-template-columns:280px 1fr;gap:22px;align-items:center}@media(max-width:700px){.plan{grid-template-columns:1fr}}
.mid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
.mid a{display:block;background:var(--card);border:1px solid var(--line);border-left:6px solid var(--c);border-radius:12px;padding:12px 14px;text-decoration:none;color:var(--fg)}
.mid b{font-size:1.05rem}.mid .l{float:right;font-weight:800;color:var(--c);font-size:.9rem}.mid p{margin:4px 0 0;color:var(--mut);font-size:.9rem}
.villain{display:grid;grid-template-columns:1fr 300px;gap:22px;align-items:center}@media(max-width:700px){.villain{grid-template-columns:1fr}}
.vid{display:block;position:relative;max-width:720px;margin:14px 0;border-radius:16px;overflow:hidden;border:3px solid #000;box-shadow:0 12px 40px #000a}.vid img{width:100%;height:auto;display:block}.vid .play{position:absolute;left:50%;top:50%;width:78px;height:78px;margin:-39px 0 0 -39px;border-radius:50%;background:var(--acc);box-shadow:0 6px 24px #000c}.vid .play::after{content:'';position:absolute;left:31px;top:22px;border-style:solid;border-width:17px 0 17px 28px;border-color:transparent transparent transparent #0d0b0a}.vid:hover .play,.vid:focus .play{background:var(--link)}  /* row 6246: click-to-play picture; nothing from YouTube loads until the click */
.film{font-size:clamp(1.3rem,3.2vw,1.9rem);font-weight:900;line-height:1.2;margin:0 0 10px;letter-spacing:-.01em}.device{display:inline-block;border:2px solid var(--red);color:var(--red);font-weight:900;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-radius:6px;margin:0 0 14px}
.cd{font-variant-numeric:tabular-nums;font-weight:800;color:var(--red);white-space:nowrap}.when{font-weight:700;margin:6px 0 0}
ul.ending{list-style:none;padding:0;margin:0;display:grid;gap:8px}ul.ending li{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px}
.ph{background:#2a1a12;border:1px solid #da552f;border-radius:10px;padding:10px 14px;margin:14px 0 0;font-weight:600}
footer{margin-top:50px;color:var(--mut);font-size:.9rem;border-top:1px solid var(--line);padding-top:18px}
footer .foot{display:flex;flex-wrap:wrap;gap:8px 22px;margin:18px 0 10px;font-weight:600}footer .foot a{color:var(--link)}
`;
// Small line icons, one per kind of finding.
const ICONS = {
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 11l5 5M21 11l-5 5"/>',
  money: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M3 3l18 18"/>',
  door: '<path d="M14 3H6v18h8"/><path d="M14 12h7M18 9l3 3-3 3"/>',
  merge: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8 7l8 4M8 17l8-4"/>',
  quiet: '<path d="M4 6h16M4 12h10M4 18h6"/><path d="M17 15l4 4M21 15l-4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  page: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  plug: '<path d="M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0z"/><path d="M12 17v4"/><path d="M4 4l16 16"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
};
const icon = (k, title = '') => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="${title ? 'false' : 'true'}"${title ? ` role="img"><title>${esc(title)}</title` : ''}>${ICONS[k] || ICONS.page}</svg>`;
// The doom meter: a gauge, its needle on Healthy, Watch or At risk.
function gauge(tier, label) {
  const off = tier === 'unknown';
  const a = ANGLE[tier] ?? 0;
  return `<svg viewBox="0 0 220 130" width="220" height="130" role="img" aria-label="Doom meter: ${esc(label)}"><title>Doom meter: ${esc(label)}</title>
<path d="M20 115 A90 90 0 0 1 65 37" stroke="#22c55e" stroke-width="18" fill="none"${off ? ' opacity=".3"' : ''}/>
<path d="M69 35 A90 90 0 0 1 151 35" stroke="#f59e0b" stroke-width="18" fill="none"${off ? ' opacity=".3"' : ''}/>
<path d="M155 37 A90 90 0 0 1 200 115" stroke="#ef4444" stroke-width="18" fill="none"${off ? ' opacity=".3"' : ''}/>
${off ? '' : `<g transform="rotate(${a} 110 115)"><path d="M106 115 L110 38 L114 115 Z" fill="#f4ece0"/></g><circle cx="110" cy="115" r="9" fill="#f4ece0"/>`}
<text x="18" y="128" fill="#b3a796" font-size="11">Healthy</text><text x="94" y="16" fill="#b3a796" font-size="11">Watch</text><text x="166" y="128" fill="#b3a796" font-size="11">At risk</text></svg>`;
}
const SEC = {
  // Row 6117: /scan/ph.js (launch-week PostHog funnel, cookieless) and the PostHog hosts it loads from and sends to.
  'content-security-policy': "default-src 'none'; script-src 'self' https://us-assets.i.posthog.com; connect-src 'self' https://us.i.posthog.com https://us-assets.i.posthog.com; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' https://checkout.stripe.com; base-uri 'none'; frame-ancestors 'none'",   // row 6169: the pack form redirects to Stripe Checkout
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
const PH_BANNER = `<p class="ph" role="note" title="You came from our Product Hunt launch">Hello, Product Hunt. Doomsday Check is free and needs no sign-up. Type any company: every finding links to where we found it. Tell us on the launch page what we should check next.</p>`;
function page({ title, desc, canonical, index, card, body, status = 200, cache = 'no-store', ph = false, phResult = '' }) {
  if (ph) cache = 'no-store';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}">
<meta name="robots" content="${index ? 'index, follow' : 'noindex, follow'}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${SITE}${BASE}/og/${card}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${SITE}${BASE}/og/${card}.png">
<style>${STYLE}</style><script src="/scan/ph.js" defer></script><script src="${BASE}/countdown.js" defer></script><script type="module" src="${BASE}/live.js"></script><script type="module" src="${BASE}/watch.js"></script></head><body><main${phResult ? ` data-ph-result="${esc(phResult)}"` : ''}>
<p class="top"><a href="${BASE}" title="Check another company">Doomsday Check</a><a href="${SITE}/" title="Scriptsold home page">by Scriptsold</a></p>
${ph ? PH_BANNER : ''}${body}
<footer><p>Doomsday Check looks for warning signs in four places: public records, the company's status page, our list of APIs being retired, and the company's own pricing, docs and changelog pages. Separately, it reads the company's own website for neglect signs (code past its end of life, no sign of updates) and the outside tools it runs on. It never says a company is closing. Healthy companies show a sign now and then. Records are looked up at most once a week, status pages once a day.</p>
<nav class="foot" aria-label="Scriptsold"><a href="${BASE}/how-we-check" title="Where the warning signs come from, how often they are read again and what the check cannot see">How we check</a><a href="${SITE}/pricing" title="What Scriptsold costs">Pricing</a><a href="${SITE}/exit-plan#company-sample" title="See a sample exit-plan report for a real company">Exit-plan sample</a><a href="${SITE}/scan/" title="Find every API and package your code depends on">Scan your code</a><a href="${SITE}/projects/" title="Your projects and watched companies">Projects</a><a href="https://watch.scriptsold.com/privacy" title="What we keep and what we do not">Privacy</a><a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans" aria-label="Terms: the terms for using Scriptsold and its paid plans">Terms</a><a href="mailto:hello@scriptsold.com" title="Write to the person who runs Scriptsold: questions, support, corrections">Support and contact</a><a href="https://mentionfox.com/coming-attractions" title="What is coming next from the same maker, on MentionFox (opens in a new tab)" target="_blank" rel="noopener">Coming Attractions</a></nav>
<p class="small">Not affiliated with, endorsed by or sponsored by the companies named here. Not affiliated with Marvel or Disney.</p></footer>
</main></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, ...SEC, ...(index ? {} : { 'x-robots-tag': 'noindex, follow' }) } });
}
const boxHtml = (q = '', autofocus = false) => `<form class="box" method="post" action="${BASE}/check" role="search">
<label for="q" style="position:absolute;left:-9999px">Company name or website</label>
<input id="q" name="q" value="${esc(q)}" maxlength="${MAX_Q}" placeholder="stripe.com, Dropbox, fly.io" title="Type a company name or its website" autocomplete="off" spellcheck="false"${autofocus ? ' autofocus' : ''}>
<button type="submit" title="Look for this company's warning signs (free, no sign-up)">Check it</button></form>`;

const HOW = [
  ['people', 'Public records', 'Layoff notices, company filings, funding filings and senior departures.'],
  ['pulse', 'Its status page', 'How many incidents it posted in the last 30 days, and how bad.'],
  ['plug', 'APIs being retired', 'Any of its APIs on our list of APIs being shut down, with the date.'],
  ['page', 'Its own pages', 'Pricing, docs and changelog, read weekly for words like deprecate or retire.'],
  ['clock', 'Neglect and its tools', 'Code past its end of life, no sign of updates, and the tools its site runs on, with what to switch to.'],   // row 6194
];
const midCard = (x, nowMs) => `<a href="${BASE}/${esc(x.domain)}" style="--c:${COLORS[x.doom.tier]}" title="Open ${esc(x.name)}'s threat dossier: ${esc(x.doom.label)}, ${x.doom.n} warning ${x.doom.n === 1 ? 'sign' : 'signs'}"><span class="l">${esc(x.doom.label)}</span><b>${esc(x.name)}</b>${x.name !== x.domain ? ` <span class="muted small">${esc(x.domain)}</span>` : ''}<p>${x.doom.findings[0] ? esc(x.doom.findings[0].text) : 'Nothing worrying in the four places we checked'}</p>${x.next ? `<p>Doomsday for ${esc(x.next.name)}: ${esc(x.next.date)}, in ${countdown(x.next.date, nowMs, x.next.name)}</p>` : x.doom.n > 0 ? `<p>${noDate(x.doom.tier)}</p>` : ''}</a>`;

async function landing(ctx, { q = '', error = null, suggest = null, status = 200, ph = false } = {}) {
  const mid = await closestToMidnight(ctx);
  const tries = mid.filter((x) => x.doom.n > 0).slice(0, 3);
  const nowMs = ctx.now();
  const today = isoDate(ctx);
  for (const x of mid) x.next = nextDoom(graveyardOf(x.domain, ctx.registry, null), today);
  const ending = endingNext(ctx.registry, today);
  const endPages = await gravePages(ctx, ending.map((a) => a.id));   // row 6308
  const body = `<section class="hero clock" aria-label="Doomsday Check" title="A minute to midnight"><div>
<p class="device" title="The film opened on 18 December 2026. Most APIs give less notice than a film release.">12.18.26 is doomsday. When is your API's?</p>
<p class="kicker">Doomsday Check</p>
<h1>Avengers: Doomsday is in theaters; your stack is in trouble.</h1>
<p class="lead">Type a company your product depends on. We show you every warning sign we find, each with its date and a link. Free. No sign-up.</p>
${boxHtml(q, true)}
${error ? `<p class="err" role="alert">${esc(error)}${suggest ? ` <a href="${BASE}/${esc(suggest)}" title="Check ${esc(suggest)}">Check ${esc(suggest)}</a>` : ''}</p>` : ''}
${tries.length ? `<p class="ex">Try: ${tries.map((x) => `<a href="${BASE}/${esc(x.domain)}" title="Open ${esc(x.name)}'s result">${esc(x.domain)}</a>`).join('')}</p>` : ''}
</div></section>
<h2>(Most of) what the check does</h2>
<p class="muted">You type a company. We list every warning sign we find, each with its date and a link to where we found it.</p>
<div class="how">${HOW.map(([k, t, p]) => `<div title="${esc(p)}">${icon(k)}<b>${esc(t)}</b><p>${esc(p)}</p></div>`).join('')}</div>
<h2>See it in 60 seconds</h2>
<a class="vid" href="https://youtu.be/amGOZlfaXAo" target="_blank" rel="noopener" title="Play the 60-second video: How to escape a dead API (opens YouTube in a new tab)"><picture><source srcset="/doomsday/art/video.webp" type="image/webp"><img src="/doomsday/art/video.jpg" width="720" height="315" loading="lazy" decoding="async" alt="Video: How to escape a dead API, a prison break in four steps, for your code"></picture><span class="play" aria-hidden="true"></span></a>
${ending.length ? `<h2>Your code has lived on borrowed APIs. Now some of them want them back.</h2><p class="muted">Doomsday dates already set: APIs on our list with an announced end date, soonest first. The clock runs down live.</p><ul class="ending">${ending.map((a) => `<li><b>${esc(a.name)}</b> ends ${esc(a.date)}: ${countdown(a.date, nowMs, a.name)} left. <a href="${esc(exitHref(a, endPages))}" title="How to move off ${esc(a.name)}">Your exit</a> · <a href="${BASE}/${esc(a.domain)}" title="Open the threat dossier for ${esc(a.domain)}">Threat dossier</a></li>`).join('')}</ul>` : ''}
${mid.length ? `<h2>Closest to midnight</h2><p class="muted">Companies we checked lately, the most warning signs first.</p><div class="mid">${mid.map((x) => midCard(x, nowMs)).join('')}</div>` : ''}
<section class="villain"><div><h2>The villain you didn't see coming</h2>
<p>Your stack is not a team; it is a time bomb. It is rarely one big outage. It is a quiet layoff notice, a changelog that stopped, a retirement date tucked into the docs. By the time the email arrives, it is nearly midnight.</p>
<p>Every hero needs an exit. Team up and stand together: check the companies you depend on now, then assemble your exit plan. Watch the ones that worry you and we email you when their count goes up.</p>
<p class="next"><a class="btn" href="#q" title="Go to the box and type a company">Check a company</a> <a class="btn quiet" href="${SITE}/exit-plan#company-sample" target="_blank" rel="noopener" title="Opens the free sample exit-plan pack for ritekit.com in a new tab: report PDF, neglect signs, tool stack">See a sample pack</a></p></div>
<figure><img src="/doomsday/art/villain.jpg" width="720" height="720" loading="lazy" alt="A giant shadow falls over a crumbling building while a small fox notices it" title="The villain you didn't see coming"></figure></section>`;
  return page({ title: 'Doomsday Check: is the end coming for a part of your stack?', desc: 'Type a company your product depends on. See every warning sign we find, each dated and linked: layoffs, status page incidents, APIs being retired, changes in its docs, old code and neglect on its own site, and the tools it runs on. Free, no sign-up.', canonical: `${SITE}${BASE}`, index: !q && !error, card: 'unknown-0', body, status, ph, cache: q || error ? 'no-store' : 'public, max-age=300' });
}

function findingLi(f) {
  return `<li>${icon(f.icon)}<div><span class="t">${esc(f.text)}</span>${f.sign ? '<span class="sign" title="Counts as a warning sign on the meter">warning sign</span>' : ''}${f.date ? ` <span class="d">${esc(f.date)}</span>` : ''}
${f.quote ? `<br><span class="q">"${esc(f.quote)}"</span>` : ''}
${f.sub && f.sub.length ? `<ul class="sub">${f.sub.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" rel="noopener nofollow" target="_blank" title="Open this incident on the status page">${esc(s.text)}</a>` : esc(s.text)} <span class="d">${esc(s.date)}${s.major ? ', major' : ''}</span></li>`).join('')}</ul>` : ''}
${f.url ? `<br><a href="${esc(f.url)}" rel="noopener nofollow" target="_blank" title="Open the page this finding comes from">Where we found it</a>` : ''}${f.url2 ? ` · <a href="${esc(f.url2)}" rel="noopener nofollow" target="_blank" title="Open the company filing">The company filing</a>` : ''}</div></li>`;
}

function resultBody(d, notice = null, nowMs = Date.now(), today = new Date(nowMs).toISOString().slice(0, 10), from = null) {
  // Row 6207: the visitor typed an old domain that now sends people here
  const moved = from ? `<p class="muted small" title="Its old address forwards here">${esc(from)} now forwards to ${esc(d.domain)}, so this is ${esc(d.domain)}'s dossier.</p>` : '';
  const { doom } = d;
  const t = doom.tier;
  const next = nextDoom(d.graveyard, today);
  // Row 6205: the "When" line names a past end only if it passed within the last 365 days (older ones stay in the list below).
  const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 864e5).toISOString().slice(0, 10);
  const ended = d.graveyard.filter((a) => (a.status === 'ended' || a.status === 'scheduled') && /^\d{4}-\d{2}(-\d{2})?$/.test(a.date || '') && a.date <= today && (a.date.length === 7 ? `${a.date}-01` : a.date) >= yearAgo)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const when = next ? `<p class="when">When: ${esc(next.name)} ends ${esc(next.date)}, in ${countdown(next.date, nowMs, next.name)}.</p>`
    : ended ? `<p class="when">When: ${esc(ended.name)} already ended on ${esc(ended.date)}.</p>`
    : t === 'at_risk' || t === 'watch' ? `<p class="when">${noDate(t)}</p>` : '';
  const checkedOn = [d.row?.checked_at, d.status?.checked_at].filter(Boolean).map((x) => String(x).slice(0, 10)).sort().pop();
  const checkBtn = '';
  // Row 6151: until every part has answered, the card is the live progress list (public/doomsday/live.js runs the parts
  // and reloads the page when they are done); never "Not checked" beside a finding.
  if (!d.parts.complete) {
    const rows = ['records', 'status', 'apis', 'pages', 'stack'].map((p) => {
      const r = partLine(d, p);
      // Row 6308: the server never sends a loading state (crawlers and visitors without scripts saw "checking…" forever).
      // It says what is true now; live.js switches to "checking…" only when it really starts that part.
      const txt = r.state === 'todo' ? 'not read yet' : r.line;
      return `<li data-part="${p}" data-state="${r.state}">${icon(r.state === 'done' ? 'check' : r.state === 'queued' ? 'clock' : 'pulse')}<div><span class="t">${esc(PART_NAMES[p])}</span> <span class="pl">${esc(txt)}</span></div></li>`;
    }).join('');
    const live = `<div class="card" id="live" data-domain="${esc(d.domain)}"><p class="kicker" id="live-kicker" data-running="Checking ${esc(d.name)} now" style="margin-bottom:4px">Not fully checked yet: ${esc(d.name)}</p>
<p class="count" id="live-head" data-running="Looking in five places. Each line fills in as it finishes, usually within 30 seconds. This page updates by itself.">We have not read every place for ${esc(d.name)} yet. The lines below say which. Open this page in a browser to run the check (free, about 30 seconds).</p>
<ul class="finds live">${rows}</ul>
<p class="muted small"><a href="${BASE}/how-we-check" title="Where the warning signs come from, how often they are read again and what the check cannot see">How we check</a></p>
<noscript><form method="post" action="${BASE}/${esc(d.domain)}" style="margin:18px 0 0"><button type="submit" title="Run the check now (free, a few a day per network)">Check it now</button></form></noscript></div>`;
    return `<p class="kicker">Threat dossier</p>
<h1>${esc(d.name)}${d.name !== d.domain ? ` <span class="muted" style="font-size:.5em">${esc(d.domain)}</span>` : ''}</h1>
${moved}${notice ? `<p class="err" role="alert">${esc(notice)}</p>` : ''}${live}
<h2>Check another company</h2>${boxHtml()}`;
  }
  const unfinished = (d.parts.unfinished || []).map((p) => PART_NAMES[p].toLowerCase());
  const queuedNote = (unfinished.length ? `<p class="muted small">Did not finish this time: ${esc(unfinished.join('; '))}. We read ${unfinished.length === 1 ? 'it' : 'them'} again within a day; the verdict covers the rest.</p>` : '') + (d.parts.records === 'queued' ? `<p class="muted small">The records part is queued for our next records run (every 10 minutes). The verdict above covers the other three places until then.</p>` : '');
  const finds = doom.findings.length
    ? `<h2>Evidence</h2><ul class="finds">${doom.findings.map(findingLi).join('')}</ul>`
    : `<h2>Evidence</h2><p>${t === 'unknown' ? `Nothing we could read about ${esc(d.name)} in the four places below.` : `Nothing. We checked the places below and found no warning sign for ${esc(d.name)}.`}</p>`;
  const checked = `<h3>What we checked${checkedOn ? ` <span class="muted small">(last on ${esc(checkedOn)})</span>` : ''} <a class="small" href="${BASE}/how-we-check" title="Where the warning signs come from, how often they are read again and what the check cannot see">How we check</a></h3><table class="checked">${doom.checked.map((c) => `<tr><td>${icon(c.found ? 'pulse' : 'check')} ${esc(c.what)}</td><td>${esc(c.result)}</td></tr>`).join('')}</table>`;
  const withOptions = d.graveyard.filter((a) => a.options.length);
  const grave = d.graveyard.length ? `<h2 id="replacements">What's coming, and when: APIs of ${esc(d.name)} that are ending or ended</h2><ul class="finds">${d.graveyard.map((a) => `<li>${icon('plug')}<div><span class="t">${esc(a.name)}</span> <span class="d">${esc(a.status === 'scheduled' ? 'ending' : a.status)}${a.date ? ` ${esc(a.date)}` : ''}</span>${a.status === 'scheduled' && a.date ? ` ${countdown(a.date, nowMs, a.name)}` : ''}${a.url ? `<br><a href="${esc(a.url)}" rel="noopener nofollow" target="_blank" title="The company's own notice">The notice</a>` : ''} · <a href="${esc(exitHref(a, d.gravePages))}" title="How to move off ${esc(a.name)}">How to move off it</a>${a.options.length ? `<br>Your exit: ${a.options.map((o) => `${(o.labels || []).length ? `${esc(o.labels.join(', '))}: ` : ''}<a href="${esc(o.url)}" rel="noopener nofollow" target="_blank" title="Open ${esc(o.name)}">${esc(o.name)}</a>${o.size ? ` (effort ${esc(o.size)})` : ''}${o.migration_url ? ` <a href="${esc(o.migration_url)}" rel="noopener nofollow" target="_blank" title="How to move to ${esc(o.name)}">guide</a>` : ''}${o.pricing_url ? ` <a href="${esc(o.pricing_url)}" rel="noopener nofollow" target="_blank" title="${esc(o.name)} pricing, on its own site">pricing</a>` : ''}${o.warning ? ` <span class="muted">Watch out: ${esc(o.warning)}</span>` : ''}`).join('; ')}` : ' <span class="muted">No good replacement is recorded yet.</span>'}</div></li>`).join('')}</ul>` : '';
  return `<p class="kicker">Threat dossier</p>
<h1>${esc(d.name)}${d.name !== d.domain ? ` <span class="muted" style="font-size:.5em">${esc(d.domain)}</span>` : ''}</h1>
${moved}${notice ? `<p class="err" role="alert">${esc(notice)}</p>` : ''}
<div class="card"><div class="verdict"><div>${gauge(t, doom.label)}</div><div>
<p class="tier" style="color:${COLORS[t]}" title="Threat level: how many warning signs we found at once">Threat level: ${esc(doom.label)}</p>
<p class="count">${t === 'unknown' ? 'Nothing we could read' : `${doom.n} warning ${doom.n === 1 ? 'sign' : 'signs'}`}</p>
<p class="meaning">${esc(MEANING[t](doom.n) + unreadNote(doom))}</p>${when}
<p class="packline">Depend on ${esc(d.name)}? <a href="#pack" title="Jump to the exit-plan pack for ${esc(d.name)}">The exit-plan pack</a>: $19 one-off, a PDF of its risks and your way out. <a href="${SITE}/exit-plan#company-sample" target="_blank" rel="noopener" title="Opens the free sample pack for ritekit.com in a new tab">See the sample</a></p></div></div>
${finds}
${checked}
${queuedNote}${checkBtn}
</div>
${grave}
${timelineHtml(d)}
${auditHtml(d)}
<h2 class="ark">We are the flood, but we are also the ark</h2>
<section class="card plan"><figure><img src="/doomsday/art/exit-plan.jpg" width="720" height="720" loading="lazy" alt="The fox crew at a lamp-lit table tracing an orange escape route on a map" title="Assemble your exit plan"></figure><div>
<h2 style="margin-top:0">Assemble your exit plan</h2>
<p>Every hero needs an exit. Make the hard call before the day makes it for you. ${t === 'at_risk' || t === 'watch' ? `Know your way out before you need it. Watch ${esc(d.name)} and we email you when its count goes up.` : t === 'healthy' ? `${esc(d.name)} shows no warning sign today. Watch it and we email you if that changes.` : `We could not read enough about ${esc(d.name)} to say. Watch it and we email you if a warning sign shows up.`}</p>
<p class="fixit-line"><b>Accept that dead APIs are merely your day-to-day. We'll handle the escape.</b> Fix-it reads your repository after each push and opens one pull request that swaps a dead API call for its replacement. <a href="${SITE}/projects/" title="Connect a repository on scriptsold.com/projects and switch on Fix-it">Set up Fix-it</a></p>
<p class="next"><a class="btn" href="${SITE}/projects/?watch_company=${encodeURIComponent(d.domain)}" target="_blank" rel="noopener" data-watch="${esc(d.domain)}" data-name="${esc(d.name)}" title="Get one email when ${esc(d.domain)}'s warning signs go up (free account, email sign-in, stays on this page)">Watch ${esc(d.name)}</a>
${withOptions.length ? `<a class="btn quiet" href="#replacements" title="Replacement options for its APIs that are ending">See replacements</a>` : ''}
<a class="btn quiet" href="${SITE}/scan/" title="Find every API, SDK and package your code depends on, and which are ending">Check the APIs your code calls</a></p>
<div id="watch-box" class="watch-box" aria-live="polite" hidden></div>
<form method="post" action="${BASE}/${esc(d.domain)}/pack" class="pack" id="pack"><p><button class="btn packbuy" type="submit" title="A one-off zip for ${esc(d.domain)}: a PDF report (top risks, neglect signs, tool stack with a switch plan, exit plans), the same as CSV and JSON, and a SHA-256 manifest.">Buy the exit-plan pack for ${esc(d.name)}</button> <a class="sample" href="${SITE}/exit-plan#company-sample" target="_blank" rel="noopener" title="Opens the free sample pack for ritekit.com on scriptsold.com/exit-plan in a new tab: report PDF, neglect signs, tool stack">See a sample pack</a> ${t === 'at_risk' ? '<b class="answers">Your vendor answers to no one. Your exit plan answers to you.</b> ' : ''}<span style="font-size:.85em">One-off, no account needed: <a href="${SITE}/pricing" title="Prices and what each plan includes">see pricing</a>. Pro and Team include packs for every project.</span></p></form></div></section>
<h2>Check another company</h2>${boxHtml()}`;
}

// Row 6222: what the vendor's own pages said, and when (the evidence archive), while VENDOR_TIMELINE is "1". Only the
// changes found with medium or high confidence; each reading is SHA-256 chained, and the chain is checked here.
function timelineHtml(d) {
  const t = d.timeline;
  if (!t || !t.records) return '';
  const li = (e) => `<li>${icon(e.type.startsWith('price') || e.type === 'free_plan_cut' || e.type === 'plan_removed' ? 'pulse' : e.type.startsWith('changelog') ? 'clock' : 'page')}<div><span class="t">${esc(e.text)}</span> <span class="d">${esc(e.seen)}${e.date && e.date !== e.seen ? `, dated ${esc(e.date)}` : ''}, <a href="${esc(e.url)}" rel="noopener nofollow" target="_blank" title="The ${esc(KIND_NAMES[e.kind] || 'page')} of ${esc(d.domain)}, in a new tab">${esc(KIND_NAMES[e.kind] || 'page')}</a></span></div></li>`;
  return `<h2 id="timeline">What ${esc(d.name)}'s own pages said, and when</h2>
<p class="muted small">We read ${esc(d.domain)}'s ${esc(t.pages.filter((p) => p.readable).map((p) => KIND_NAMES[p.kind] || p.kind).join(', ') || 'pages')} once a week since ${esc(t.first_read)}: ${t.records} readings, each stored with its SHA-256 and chained to the one before${t.chain.ok ? ' (the chain checks out)' : ''}.</p>
${t.events.length ? `<ul class="finds">${t.events.map(li).join('')}</ul>` : '<p>No change found yet: no price, plan, terms or retirement change, and the changelog is not quiet.</p>'}`;
}

// Row 6194: neglect signs and the tool stack on the dossier (a summary; the pack has every line). When the site has not
// been read this week, a one-line live card reads it now (public/doomsday/live.js) and the page reloads.
const AUDIT_MAX = 10;
function auditHtml(d) {
  const a = d.audit;
  const liveCard = d.parts.stack === 'todo' ? `<div class="card" id="live-stack" data-domain="${esc(d.domain)}"><ul class="finds live"><li data-part="stack" data-state="todo">${icon('pulse')}<div><span class="t">${esc(PART_NAMES.stack)}</span> <span class="pl">not read yet</span></div></li></ul></div>` : '';
  if (!a) {
    return `<div class="card" id="live-stack" data-domain="${esc(d.domain)}"><ul class="finds live"><li data-part="stack" data-state="todo">${icon('pulse')}<div><span class="t">${esc(PART_NAMES.stack)}</span> <span class="pl">not read yet</span></div></li></ul></div>`;
  }
  if (!a.read) return liveCard + `<h2 id="neglect">Neglect signs</h2><p class="muted">We could not read ${esc(d.domain)} this time: ${esc(a.why || 'no answer')}.</p>`;
  const neglect = [...a.neglect].sort((x, y) => Number(y.sign) - Number(x.sign));
  const shown = neglect.slice(0, AUDIT_MAX);
  const signs = neglect.filter((n) => n.sign).length;
  const li = (n) => `<li>${icon(n.icon || (n.kind === 'updates' || n.kind === 'cert' ? 'clock' : n.kind === 'sdk' ? 'plug' : 'page'))}<div><span class="t">${esc(n.text)}</span>${n.sign ? '<span class="sign" title="Counts as a neglect sign">neglect sign</span>' : ''}${n.url ? `<br><a href="${esc(n.url)}" rel="noopener nofollow" target="_blank" title="Open the page this comes from">Where we found it</a>` : ''}${n.url2 ? ` · <a href="${esc(n.url2)}" rel="noopener nofollow" target="_blank" title="${n.kind === 'jobs' ? 'The archived copy of its job board we counted' : 'The newest archived copy'}">${n.kind === 'jobs' ? 'Archived copy' : 'Newest copy'}</a>` : ''}</div></li>`;
  const neglectHtml = `<h2 id="neglect">Neglect signs: ${signs ? `${signs} found` : 'none found'}</h2>
<p class="muted small">Separate from the business signs above: is anyone looking after ${esc(d.name)}'s own site and code? Old libraries, no updates, packages and code left alone. Read ${esc(String(a.checked_at).slice(0, 10))}.</p>
${shown.length ? `<ul class="finds">${shown.map(li).join('')}</ul>` : '<p>Nothing dated we could read.</p>'}${neglect.length > shown.length ? `<p class="muted small">${neglect.length - shown.length} more in the exit-plan pack.</p>` : ''}${(a.unread || []).length ? `<p class="muted small">Not readable this time: ${esc(a.unread.join('; '))}.</p>` : ''}`;
  const tools = a.tools || [];
  const alt = (t) => (t.alternatives || []).map((x) => `<a href="${esc(x.url)}" rel="noopener nofollow" target="_blank" title="${esc(x.name)}${x.recommended ? ': compared with ' + esc(t.name) : ', on its own site'}">${x.recommended ? `<b>${esc(x.name)}</b>` : esc(x.name)}</a>`).join(', ');
  const why = tools.find((t) => t.cat === 'chat')?.alternatives?.find((x) => x.recommended)?.why;
  const stackHtml = `<h2 id="stack">Tool stack: ${plural(tools.length, 'tool')} we can see${tools.length ? ', and what to switch to' : ''}</h2>
${tools.length ? `<table class="checked stack"><tr><th scope="col">Kind</th><th scope="col">Tool</th><th scope="col">Flags</th><th scope="col">Switch to (effort ${'S/M/L'})</th></tr>${tools.map((t) => `<tr><td>${esc(t.category)}</td><td><b>${esc(t.name)}</b></td><td>${t.flags.length ? t.flags.map((f) => (f.url ? `<a href="${esc(f.url)}" rel="noopener nofollow" target="_blank" title="The notice">${esc(f.text)}</a>` : esc(f.text))).join('<br>') : 'None'}</td><td>${alt(t) || '-'} <span class="muted">(${esc(t.effort)})</span></td></tr>`).join('')}</table>${why ? `<p class="small"><b>Why GetFoxChat:</b> ${esc(why)}</p>` : ''}` : `<p>No outside tool shows on its home page or in its email records.</p>`}
<p class="muted small">Seen in the page, its scripts and its email records. The pack has the switch plan for each: what to replace, with what, effort and links.</p>`;
  return liveCard + neglectHtml + stackHtml + communityHtml(a.community, d.name);
}
// Row 6195: its Discord community, and what GroupFinds would add when the server is not claimed there.
function communityHtml(c, name) {
  if (!c) return '';
  const inv = `<a href="${esc(c.invite)}" rel="noopener nofollow" target="_blank" title="The Discord invite linked from ${esc(name)}'s site">${esc(c.invite.replace(/^https:\/\//, ''))}</a>`;
  if (!c.read) return `<h2 id="community">Community</h2><p>${esc(name)}'s site links a Discord invite (${inv}). ${esc(c.why || 'Discord did not answer this time.')}${c.dead ? ' A dead invite on a home page sends every new user to an error: replace it with a permanent one.' : ' We read it again at the next check.'}</p>`;
  const adv = communityAdvice(c);
  const counts = c.members != null ? ` Discord counts ${Number(c.members).toLocaleString('en-US')} members${c.online != null ? `, ${Number(c.online).toLocaleString('en-US')} online now` : ''}.` : '';
  return `<h2 id="community">Community: ${esc(c.name)} on Discord</h2>
<p>Linked from ${esc(name)}'s site: ${inv}.${counts} ${esc(adv.state)}</p>
${adv.advice ? `<p>${esc(adv.advice)}</p><p class="actions"><a class="btn" href="${esc(adv.url)}" rel="noopener" target="_blank" title="${esc(adv.tip)}">${esc(adv.button)}</a> <a href="https://www.groupfinds.com" rel="noopener" target="_blank" title="GroupFinds: the Discord directory and analytics bot">What GroupFinds is</a></p>` : ''}`;
}

async function result(ctx, domain, { notice = null, status = 200, ph = false, tried = false, from = null } = {}) {
  const d = await doomOf(ctx, domain, { tried });
  if (timelineOn(ctx.env)) d.timeline = await vendorTimeline(ctx, domain, { max: 12 }).catch(() => null);   // row 6222
  d.gravePages = await gravePages(ctx, d.graveyard.map((a) => a.id));   // row 6308: never link a graveyard page that is not there
  const t = d.parts.complete ? d.doom.tier : 'unknown';   // row 6151: still checking reads as unknown for the title and cache
  const idx = indexable(d) && !notice && d.parts.complete;
  const title = t === 'unknown' ? `Doomsday Check: ${d.domain}` : `${d.name} on the doomsday clock: ${d.doom.label}, ${d.n} warning ${d.n === 1 ? 'sign' : 'signs'}`;
  const top = d.doom.findings.slice(0, 2).map((f) => f.text).join('. ');
  const desc = t === 'unknown' ? `Is the end coming for ${d.domain}? See every warning sign we find, dated and linked. Free, no sign-up.` : `${d.name}: ${d.doom.label.toLowerCase()}, ${d.n} warning ${d.n === 1 ? 'sign' : 'signs'}.${top ? ` ${top}.` : ' Nothing worrying in the four places we checked.'}`;
  return page({ title, desc, canonical: `${SITE}${BASE}/${d.domain}`, index: idx, card: cardOf(d), body: resultBody(d, notice, ctx.now(), isoDate(ctx), from), status, ph, phResult: notice ? 'notice' : t, cache: t === 'unknown' || notice ? 'no-store' : 'public, max-age=300' });
}

// Row 6308: "How we check", one short plain page linked from every result. Every number here is the code's own constant
// (src/lib/vendor-risk.js, doomsday-findings.js, vendor-pages.js, site-audit.js); no data supplier is named.
export function howWeCheck(ctx) {
  const lim = vendorRiskLimits(ctx.env);
  const body = `<div class="how"><p class="kicker">Doomsday Check</p>
<h1>How we check</h1>
<p>Type a company and we look in a few public places for warning signs. Each finding on a result is a dated sentence with a link to where we found it, so you can read the source yourself.</p>
<h2>Where the warning signs come from</h2>
<ul>
<li><b>Public records.</b> Layoff notices, company filings, funding filings and senior departures, plus when the company's domain registration runs out. Most of these records exist only for companies in the United States.</li>
<li><b>Its status page.</b> How many incidents it posted in the last ${STATUS_DAYS} days. ${STATUS_SIGN.incidents} or more incidents, or ${STATUS_SIGN.major} or more major ones, count as a sign.</li>
<li><b>APIs being retired.</b> Our own list of APIs that are ending or ended, each taken from the company's own notice.</li>
<li><b>Its own pages.</b> Pricing, docs and changelog pages, read for a change that mentions retiring, deprecating, end of life or a price increase, or a date in the next 18 months. A change like that counts as a sign for ${SIGN_DAYS} days.</li>
<li><b>Its website.</b> Code past its end of life, no sign of updates, and the outside tools the site runs on. These are shown apart and are not counted on the meter.</li>
</ul>
<p>The meter counts the signs: none is Healthy, one is Watch, two or more is At risk. Healthy companies show a sign now and then. We never say a company is closing.</p>
<h2>How often we read them again</h2>
<ul>
<li>Records: at most once every ${lim.days} days for a company.</li>
<li>Status pages: again after ${STATUS_HOURS} hours.</li>
<li>Its own pages: once a week (${PAGE_DAYS} days).</li>
<li>Its website: a reading is used for ${AUDIT_DAYS} days.</li>
<li>The list of APIs being retired: every notice is read again once a month, and a person decides any change.</li>
</ul>
<p>Well-known vendors are kept fresh each week in the background. Any other company is read when someone checks it. Each result says when it was last read.</p>
<h2>What it cannot see</h2>
<ul>
<li>Anything a company does not make public: its bank balance, its contracts, its plans.</li>
<li>Companies that file little or nothing in public, which includes most small private companies and many outside the United States. For them the result rests on the status page, the pages and the website.</li>
<li>Status pages in a format we do not read, pages behind a sign-in, and sites that turn our reader away. A result says which places it could not read.</li>
<li>News, rumours and social media. We do not read them.</li>
</ul>
<p>Found something wrong? Write to <a href="mailto:hello@scriptsold.com" title="Corrections go to the person who runs Scriptsold">hello@scriptsold.com</a> and we fix it.</p>
<h2>Check a company</h2>${boxHtml()}</div>`;
  return page({ title: 'How the Doomsday Check works: sources, how often, limits | Scriptsold', desc: 'Where the Doomsday Check finds warning signs, how often it reads them again and what it cannot see.', canonical: `${SITE}${BASE}/how-we-check`, index: true, card: 'unknown-0', body, cache: 'public, max-age=3600' });
}
async function sitemap(ctx) {
  const rows = (await ctx.db.prepare('SELECT domain, checked_at FROM vendor_risk WHERE warning_signs >= 1 AND error IS NULL').all()).results.filter((r) => WELL_KNOWN.has(r.domain));
  const urls = [`<url><loc>${SITE}${BASE}</loc></url>`, `<url><loc>${SITE}${BASE}/how-we-check</loc></url>`];   // row 6308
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
  if (path.startsWith(`${BASE}/og/`) || path.startsWith(`${BASE}/art/`) || path === `${BASE}/countdown.js` || path === `${BASE}/live.js` || path === `${BASE}/watch.js`) return ctx.env.ASSETS ? ctx.env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  if (path === BASE || path === `${BASE}/`) {
    if (m !== 'GET' && m !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    const q = new URL(request.url).searchParams.get('q');
    if (q != null) { const r = resolveCompany(q, ctx.registry); return r.domain ? see(withTags(await movedPath(ctx, r.domain), request)) : landing(ctx, { q, error: r.error, suggest: r.suggest, status: 400, ph: fromProductHunt(request) }); }
    return landing(ctx, { ph: fromProductHunt(request) });
  }
  if (path === `${BASE}/sitemap.xml`) return sitemap(ctx);
  if (path === `${BASE}/how-we-check` || path === `${BASE}/how-we-check/`) return m === 'GET' || m === 'HEAD' ? howWeCheck(ctx) : new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });   // row 6308
  if (path === `${BASE}/check`) {
    if (m !== 'POST') return see(BASE);
    const q = await formQ(request);
    const r = resolveCompany(q, ctx.registry);
    if (!r.domain) return landing(ctx, { q, error: r.error, suggest: r.suggest, status: 400, ph: fromProductHunt(request) });
    return see(withTags(await movedPath(ctx, r.domain), request));   // row 6207: a moved domain is checked at its new website   // row 6151: the result page checks it live
  }
  // Row 6169: the one-off exit-plan pack: POST /doomsday/<domain>/pack -> Stripe Checkout; /doomsday/pack/<token> after paying.
  const pk = /^\/doomsday\/pack\/([A-Za-z0-9_-]{43})(\/download)?$/.exec(path);
  if (pk) return (m === 'GET' || m === 'HEAD') ? packPage(ctx, request, pk[1], { download: Boolean(pk[2]), doomOf }) : new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  const pb = /^\/doomsday\/([^/]+)\/pack$/.exec(path);
  if (pb) {
    if (m !== 'POST') return see(`${BASE}/${encodeURIComponent(decodeURIComponent(pb[1]))}`);
    if (!sameSite(request)) return new Response('Forbidden', { status: 403 });
    return packCheckout(ctx, request, decodeURIComponent(pb[1]));
  }
  const pm = /^\/doomsday\/([^/]+)\/part\/(records|status|pages|stack)$/.exec(path);
  if (pm) {
    if (m !== 'POST') return json({ error: 'POST only' }, 405);
    if (!sameSite(request)) return json({ error: 'forbidden' }, 403);
    const dom = cleanVendorDomain(decodeURIComponent(pm[1]));
    if (!dom) return json({ error: 'not a website' }, 400);
    return json(await runPart(ctx, request, dom, pm[2]));
  }
  const raw = decodeURIComponent(path.slice(BASE.length + 1)).replace(/\/$/, '');
  const domain = cleanVendorDomain(raw);
  if (!domain) return landing(ctx, { q: raw, error: 'That does not look like a website. Try something like stripe.com.', status: 404 });
  if (domain !== raw.toLowerCase()) return new Response(null, { status: 301, headers: { location: `${BASE}/${domain}` } });
  if (m === 'POST') return checkAndShow(ctx, request, domain);
  if (m !== 'GET' && m !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD, POST' } });
  const from = cleanVendorDomain(new URL(request.url).searchParams.get('from') || '');
  return result(ctx, domain, { ph: fromProductHunt(request), tried: new URL(request.url).searchParams.get('tried') === '1', from: from && from !== domain ? from : null });
}

// The "Check it now" button without JavaScript: every part runs here, then the result page.
async function checkAndShow(ctx, request, domain) {
  await Promise.all(['status', 'pages', 'records', 'stack'].map((p) => runPart(ctx, request, domain, p)));
  return see(withTags(`${BASE}/${domain}`, request));
}
