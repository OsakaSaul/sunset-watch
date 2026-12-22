// Row 6225: vendors post their own shutdown and change notices on scriptsold.com/announce, proven by their domain.
//
// The vendor's side (signed in with the Projects session, so it lives under /projects/api/announce/):
//   GET  mine       their claims with the proof to set up, their notices, and the totals for each (counts only, never who)
//   POST claim      { domain }            start a claim: a random token for a DNS TXT record or a file on the site
//   POST verify     { domain }            look for the token (DNS first, then the file); at most once every 20 seconds
//   POST preview    { domain, notice }    check the notice and show it exactly as it would be published, with its hash
//   POST publish    { domain, notice, hash } publish what was previewed (the hash must match). A domain's first notice,
//                                         and every notice from a domain that looks like a listed vendor's, waits for
//                                         a person; later ones go out at once
//   POST withdraw   { id }                take a notice down (its page says it was withdrawn; nobody is emailed)
// The public side (no sign-in): /notices, /notices/<id>, /notices/<id>.json, /notices/format, /notices/api/list?domain=,
// POST /notices/api/report, /notices/badge/<domain>.svg, /notices/widget.js.
//
// A published notice becomes a registry entry at request time (withVendorNotices), so scans, projects, the MCP server and
// the calendar see it like any listed API, and its service_events row reaches watchers through the existing alerts job.
import { apiError, htmlResponse, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { hmacHex } from '../lib/crypto.js';
import { canonicalJson, stateOfRow, toServiceRow } from '../lib/registry.js';
import { upsertServiceStatement } from '../lib/services-db.js';
import { queueEmail } from '../lib/outbox.js';
import { isoDate, minusHours, nowIso } from '../lib/time.js';
import { esc } from '../emails/common.js';
import {
  FILE_PATH, FORMAT, HOLD_AT_REPORTS, KINDS, MAX_NOTICES_PER_DAY, MAX_PENDING_CLAIMS, TXT_NAME,
  dnsHasToken, entryFromNotice, fileHasToken, listedDomains, lookalikeOf, newToken, noticeId, noticeState, onDomain,
  registrable, sealNotice, txtValue, validateNotice,
} from '../lib/vendor-notices.js';

export const VERIFY_EVERY_MS = 20 * 1000;
export const MERGE_TTL_MS = 5 * 60 * 1000;
export const COUNT_FLOOR = 5;   // totals under 5 show as "fewer than 5", so a total never points at one person
const PUBLIC = 'https://scriptsold.com';
const noStore = { 'cache-control': 'no-store' };
const CORS = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' };

// ── The registry with published notices merged in ────────────────────────────────────────────────────────────────────
// Cached per database binding for 5 minutes (the same object while cached, so caches keyed on the registry keep working).
const merged = new WeakMap();
// Keyed on ctx.db, which logInsertErrors keeps the same for one binding.
const cacheKey = (ctx) => ctx.db;
export function forgetMerged(ctx) { const k = cacheKey(ctx); if (k) merged.delete(k); }

export function mergeNotices(registry, rows) {
  if (!rows.length) return registry;
  const byId = new Map(registry.apis.map((a, i) => [a.id, i]));
  const apis = registry.apis.slice();
  for (const row of rows) {
    let notice;
    try { notice = JSON.parse(row.json); } catch { continue; }
    const own = entryFromNotice(row, notice);
    const at = byId.get(row.service_id);
    if (at === undefined) { byId.set(own.id, apis.length); apis.push(own); continue; }
    // A notice about a listed API: the vendor's own status and date win; the listed details (endpoints, mappings) stay.
    const cur = apis[at];
    apis[at] = { ...cur, status: own.status, date: own.date, summary: own.summary, quote: own.quote, source: { ...cur.source, vendor_notice: own.source.notice_page, vendor_posted: true }, ...(own.successor && !cur.successor ? { successor: own.successor } : {}) };
  }
  return { ...registry, apis };
}

export async function withVendorNotices(ctx) {
  if (!ctx.db || !ctx.registry) return ctx;
  const hit = merged.get(cacheKey(ctx));
  if (hit && hit.base === ctx.registry && ctx.now() - hit.at < MERGE_TTL_MS) return { ...ctx, registry: hit.registry, baseRegistry: ctx.registry };
  let rows = [];
  try {
    rows = (await ctx.db.prepare("SELECT id, service_id, json, hash, created_at, published_at FROM vendor_notices WHERE status = 'published' ORDER BY published_at, id").all()).results;
  } catch { return ctx; }   // the table is missing until the migration runs: serve the plain registry
  const registry = mergeNotices(ctx.registry, rows);
  merged.set(cacheKey(ctx), { at: ctx.now(), base: ctx.registry, registry });
  return { ...ctx, registry, baseRegistry: ctx.registry };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const base = (ctx) => ctx.baseRegistry || ctx.registry;
async function requireSub(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in first. Your notices are tied to your Scriptsold account.') };
}
async function postPrelude(ctx, request) {
  if (!sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const s = await requireSub(ctx, request);
  if (s.response) return s;
  const body = await readJson(request, 12000);
  if (body.response) return body;
  return { sub: s.sub, body: body.value };
}
const claimView = (c) => ({
  domain: c.domain,
  status: c.status,
  method: c.method,
  verified_at: c.verified_at,
  reviewed_always: Boolean(c.lookalike_of),
  lookalike_of: c.lookalike_of,
  dns: { name: `${TXT_NAME}.${c.domain}`, type: 'TXT', value: txtValue(c.proof_value) },
  file: { url: `https://${c.domain}${FILE_PATH}`, body: txtValue(c.proof_value) },
});
async function verifiedClaim(ctx, sub, domain) {
  const d = registrable(domain);
  if (!d) return { response: apiError(400, 'Enter your company\'s domain, for example example.com.') };
  const c = await ctx.db.prepare("SELECT * FROM vendor_claims WHERE subscriber_id = ? AND domain = ? AND status = 'verified'").bind(sub.id, d).first();
  if (!c) return { response: apiError(403, `Prove that you speak for ${d} first: add the DNS record or the file, then press Check.`) };
  return { claim: c, domain: d };
}
const showCount = (n) => (n === 0 ? '0' : n < COUNT_FLOOR ? `fewer than ${COUNT_FLOOR}` : String(n));

/** The listed APIs a domain may post about: those whose hosts or official notice are on that domain. */
export function servicesOfDomain(registry, domain) {
  return registry.apis.filter((a) => (a.hosts || []).some((h) => onDomain(h, domain)) || (a.source && a.source.official !== false && (() => { try { return onDomain(new URL(a.source.url).hostname, domain); } catch { return false; } })()))
    .map((a) => ({ id: a.id, name: a.name, status: a.status, date: a.date ?? null }));
}

// ── Vendor routes ────────────────────────────────────────────────────────────────────────────────────────────────────
async function mine(ctx, request) {
  const s = await requireSub(ctx, request);
  if (s.response) return s.response;
  const claims = (await ctx.db.prepare('SELECT * FROM vendor_claims WHERE subscriber_id = ? AND status != ? ORDER BY id').bind(s.sub.id, 'revoked').all()).results;
  const domains = claims.filter((c) => c.status === 'verified').map((c) => c.domain);
  const notices = domains.length ? (await ctx.db.prepare(`SELECT * FROM vendor_notices WHERE domain IN (${domains.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 100`).bind(...domains).all()).results : [];
  const out = [];
  for (const n of notices) out.push({ id: n.id, title: JSON.parse(n.json).title, status: n.status, date: JSON.parse(n.json).date, hash: n.hash, reports: n.reports, created_at: n.created_at, published_at: n.published_at, page: `${PUBLIC}/notices/${n.id}`, totals: n.status === 'published' ? await totals(ctx, n) : null });
  return json({ claims: claims.map(claimView), notices: out, services: Object.fromEntries(domains.map((d) => [d, servicesOfDomain(base(ctx), d)])), kinds: KINDS }, 200, noStore);
}

async function claim(ctx, request) {
  const p = await postPrelude(ctx, request);
  if (p.response) return p.response;
  const domain = registrable(p.body.domain);
  if (!domain) return apiError(400, 'Enter your company\'s domain, for example example.com. Internationalised (non-ASCII) names cannot be used yet.');
  const old = await ctx.db.prepare('SELECT * FROM vendor_claims WHERE subscriber_id = ? AND domain = ?').bind(p.sub.id, domain).first();
  if (old && old.status !== 'revoked') return json({ claim: claimView(old) }, 200, noStore);
  const pending = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_claims WHERE subscriber_id = ? AND status = 'pending'").bind(p.sub.id).first('n'));
  if (pending >= MAX_PENDING_CLAIMS) return apiError(429, `You have ${pending} domains waiting for their proof. Finish or remove one first.`);
  const look = lookalikeOf(domain, listedDomains(base(ctx)));
  const token = newToken();
  if (old) await ctx.db.prepare("UPDATE vendor_claims SET proof_value = ?, status = 'pending', method = NULL, verified_at = NULL, created_at = ?, lookalike_of = ? WHERE id = ?").bind(token, nowIso(ctx), look, old.id).run();
  else await ctx.db.prepare("INSERT INTO vendor_claims (subscriber_id, domain, proof_value, status, created_at, lookalike_of) VALUES (?, ?, ?, 'pending', ?, ?)").bind(p.sub.id, domain, token, nowIso(ctx), look).run();
  const c = await ctx.db.prepare('SELECT * FROM vendor_claims WHERE subscriber_id = ? AND domain = ?').bind(p.sub.id, domain).first();
  return json({ claim: claimView(c) }, 201, noStore);
}

async function verify(ctx, request) {
  const p = await postPrelude(ctx, request);
  if (p.response) return p.response;
  const domain = registrable(p.body.domain);
  const c = domain && await ctx.db.prepare('SELECT * FROM vendor_claims WHERE subscriber_id = ? AND domain = ?').bind(p.sub.id, domain).first();
  if (!c || c.status === 'revoked') return apiError(404, 'Start with your domain first.');
  if (c.status === 'verified') return json({ claim: claimView(c), verified: true }, 200, noStore);
  if (c.last_try_at && ctx.now() - Date.parse(c.last_try_at) < VERIFY_EVERY_MS) return apiError(429, 'Wait 20 seconds between checks. A new DNS record can take a few minutes to show.');
  await ctx.db.prepare('UPDATE vendor_claims SET last_try_at = ? WHERE id = ?').bind(nowIso(ctx), c.id).run();
  const method = (await dnsHasToken(ctx.fetch, domain, c.proof_value)) ? 'dns' : (await fileHasToken(ctx.fetch, domain, c.proof_value)) ? 'file' : null;
  if (!method) return json({ claim: claimView(c), verified: false, message: `Not found yet. We looked for the TXT record ${TXT_NAME}.${domain} and for https://${domain}${FILE_PATH}.` }, 200, noStore);
  await ctx.db.prepare("UPDATE vendor_claims SET status = 'verified', method = ?, verified_at = ? WHERE id = ?").bind(method, nowIso(ctx), c.id).run();
  return json({ claim: claimView({ ...c, status: 'verified', method, verified_at: nowIso(ctx) }), verified: true }, 200, noStore);
}

async function prepare(ctx, sub, body) {
  const v = await verifiedClaim(ctx, sub, body.domain);
  if (v.response) return v;
  const checked = validateNotice(body.notice, v.domain, { today: isoDate(ctx) });
  if (checked.problems) return { response: json({ error: checked.problems[0], problems: checked.problems }, 400, noStore) };
  const notice = checked.notice;
  if (notice.service_id && !servicesOfDomain(base(ctx), v.domain).some((s) => s.id === notice.service_id)) return { response: apiError(403, `That listed API is not on ${v.domain}. Post only about your own APIs.`) };
  const sealed = await sealNotice(notice);
  return { claim: v.claim, domain: v.domain, notice, ...sealed };
}

async function preview(ctx, request) {
  const p = await postPrelude(ctx, request);
  if (p.response) return p.response;
  const r = await prepare(ctx, p.sub, p.body);
  if (r.response) return r.response;
  const id = r.notice.service_id ? `${noticeId(r.domain, r.notice.title, r.notice.date)}` : noticeId(r.domain, r.notice.title, r.notice.date);
  return json({ notice: r.notice, json: r.json, hash: r.hash, id, page_html: noticeArticle({ id, status: 'preview', hash: r.hash, created_at: nowIso(ctx) }, r.notice, r.claim) }, 200, noStore);
}

async function publish(ctx, request) {
  const p = await postPrelude(ctx, request);
  if (p.response) return p.response;
  const r = await prepare(ctx, p.sub, p.body);
  if (r.response) return r.response;
  if (p.body.hash !== r.hash) return apiError(409, 'The notice changed since the preview. Preview it again, then publish.');
  const today = Number(await ctx.db.prepare('SELECT count(*) AS n FROM vendor_notices WHERE domain = ? AND created_at > ?').bind(r.domain, minusHours(ctx, 24)).first('n'));
  if (today >= MAX_NOTICES_PER_DAY) return apiError(429, `That is ${MAX_NOTICES_PER_DAY} notices from ${r.domain} in a day, the most we take. Post the rest tomorrow, or write to hello@scriptsold.com.`);
  let id = noticeId(r.domain, r.notice.title, r.notice.date);
  if (await ctx.db.prepare('SELECT 1 FROM vendor_notices WHERE id = ?').bind(id).first()) {
    const same = await ctx.db.prepare('SELECT * FROM vendor_notices WHERE id = ? AND hash = ?').bind(id, r.hash).first();
    if (same) return json({ id, status: same.status, page: `${PUBLIC}/notices/${id}` }, 200, noStore);
    id = `${id}-${r.hash.slice(0, 6)}`;
  }
  const trusted = !r.claim.lookalike_of && Boolean(await ctx.db.prepare("SELECT 1 FROM vendor_notices WHERE domain = ? AND status IN ('published', 'withdrawn') AND approved_at IS NOT NULL LIMIT 1").bind(r.domain).first());
  const status = trusted ? 'approved' : 'pending_review';
  const serviceId = r.notice.service_id || id;
  await ctx.db.prepare('INSERT INTO vendor_notices (id, domain, claim_id, service_id, json, hash, status, created_at, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, r.domain, r.claim.id, serviceId, r.json, r.hash, status, nowIso(ctx), trusted ? nowIso(ctx) : null).run();
  if (trusted) {
    await publishNotice(ctx, id);
    return json({ id, status: 'published', page: `${PUBLIC}/notices/${id}` }, 201, noStore);
  }
  await queueEmail(ctx, { to: ctx.env.MAINTAINER_EMAIL, kind: 'maintainer', payload: { subject: `Vendor notice to approve: ${r.domain}`, intro: `${r.domain} (proved by ${r.claim.method}) posted a notice that waits for a person.`, lines: [
    `${r.notice.title}: ${r.notice.kind}, ${r.notice.date || 'no date'}. Official link: ${r.notice.official_url}`,
    r.claim.lookalike_of ? `Warning: ${r.domain} looks like ${r.claim.lookalike_of}, which we list. Every notice from it waits for a person.` : 'This is the first notice from this domain.',
    `Approve with: node scripts/notices.mjs approve ${id}   (or hold ${id})`,
  ] } }).catch(() => {});
  return json({ id, status: 'pending_review', page: `${PUBLIC}/notices/${id}`, message: r.claim.lookalike_of ? 'Thank you. A person reads notices from this domain before they go out, usually within a working day.' : 'Thank you. Your first notice is read by a person before it goes out, usually within a working day. Later notices go out at once.' }, 201, noStore);
}

async function withdraw(ctx, request) {
  const p = await postPrelude(ctx, request);
  if (p.response) return p.response;
  const n = await ctx.db.prepare('SELECT n.* FROM vendor_notices n JOIN vendor_claims c ON c.domain = n.domain AND c.subscriber_id = ? AND c.status = ? WHERE n.id = ?').bind(p.sub.id, 'verified', String(p.body.id || '')).first();
  if (!n) return apiError(404, 'There is no such notice on your domains.');
  await ctx.db.prepare("UPDATE vendor_notices SET status = 'withdrawn' WHERE id = ?").bind(n.id).run();
  forgetMerged(ctx);
  return json({ id: n.id, status: 'withdrawn' }, 200, noStore);
}

// ── Publishing (also run by the vendor-notices job for notices a person approved) ───────────────────────────────────
/** Writes the services row and the service_events row in one batch, then marks the notice published. The alerts job
 *  emails each watcher in its next daily run; project checks see the merged entry on their next check. */
export async function publishNotice(ctx, id) {
  const row = await ctx.db.prepare('SELECT * FROM vendor_notices WHERE id = ?').bind(id).first();
  if (!row || (row.status !== 'approved' && row.status !== 'published')) return { ok: false };
  const notice = JSON.parse(row.json);
  const iso = nowIso(ctx);
  const pub = { ...row, published_at: row.published_at || iso };
  const reg = mergeNotices(base(ctx), [pub]);
  const entry = reg.apis.find((a) => a.id === row.service_id);
  const old = await ctx.db.prepare('SELECT * FROM services WHERE id = ?').bind(row.service_id).first();
  const baselineIds = reg.copied ? reg.copied.baseline_ids : [];
  const svc = toServiceRow(entry, old ? old.registry_rev : 'vendor-notice', iso, baselineIds);
  const next = noticeState(entry, notice, row);
  await ctx.db.batch([
    upsertServiceStatement(ctx, svc),
    ctx.db.prepare('INSERT OR IGNORE INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(row.service_id, 'vendor_notice', old ? canonicalJson(stateOfRow(old)) : null, canonicalJson(next), row.hash, iso),
    ctx.db.prepare("UPDATE vendor_notices SET status = 'published', published_at = ? WHERE id = ?").bind(pub.published_at, id),
  ]);
  forgetMerged(ctx);
  return { ok: true };
}

/** Totals for the vendor: affected watchers and projects now, and how many of those reached have moved since. */
export async function totals(ctx, n) {
  const key = `%"key":"api:${n.service_id.replace(/[%_]/g, '')}"%`;
  const w = (await ctx.db.prepare('SELECT subscriber_id AS id FROM watches WHERE service_id = ?').bind(n.service_id).all()).results;
  const pr = (await ctx.db.prepare('SELECT id FROM projects WHERE result_json LIKE ?').bind(key).all()).results;
  const stmts = [...w.map((x) => ['watcher', x.id]), ...pr.map((x) => ['project', x.id])].map(([k, ref]) => ctx.db.prepare('INSERT OR IGNORE INTO vendor_notice_reach (notice_id, kind, ref_id) VALUES (?, ?, ?)').bind(n.id, k, ref));
  if (stmts.length) await ctx.db.batch(stmts);
  const movedW = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_notice_reach r JOIN subscribers s ON s.id = r.ref_id WHERE r.notice_id = ? AND r.kind = 'watcher' AND NOT EXISTS (SELECT 1 FROM watches x WHERE x.subscriber_id = r.ref_id AND x.service_id = ?)").bind(n.id, n.service_id).first('n'));
  const movedP = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_notice_reach r JOIN projects p ON p.id = r.ref_id WHERE r.notice_id = ? AND r.kind = 'project' AND p.result_json NOT LIKE ?").bind(n.id, key).first('n'));
  return { watchers: showCount(w.length), projects: showCount(pr.length), moved: showCount(movedW + movedP), note: `Counts only. Numbers from 1 to ${COUNT_FLOOR - 1} show as "fewer than ${COUNT_FLOOR}". Moved = stopped watching it, or a saved project whose latest check no longer finds it.` };
}

// ── Public pages and data ────────────────────────────────────────────────────────────────────────────────────────────
const STATUS_WORDS = { scheduled: 'Ending', ended: 'Ended', moved: 'Moved' };
const page = (title, body, { robots = 'index' } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="${robots}">
<title>${esc(title)} | Scriptsold</title>
<link rel="stylesheet" href="/scan/styles.css"><link rel="stylesheet" href="/notices/notices.css"><link rel="alternate" type="application/rss+xml" href="https://watch.scriptsold.com/feed.xml" title="Scriptsold: every change"></head>
<body><header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
<nav aria-label="Main"><ul><li><a href="/notices" title="Every notice posted by a vendor">Vendor notices</a></li><li><a href="/announce" title="Post a notice about your own API">For vendors</a></li><li><a href="/scan/" title="Scan code, dependency files, a repository or a website">Scan</a></li></ul></nav></div></header>
<main id="main-content">${body}</main>
<footer class="foot"><p class="small"><a href="/notices/format" title="The open format of a notice">Notice format</a> · <a href="https://watch.scriptsold.com/privacy" title="What Scriptsold stores">Privacy</a> · <a href="/terms" title="The terms of Scriptsold">Terms</a></p></footer></body></html>`;

export function noticeArticle(row, n, claim) {
  const link = (u, tip) => `<a href="${esc(u)}" rel="noopener" title="${esc(tip)}">${esc(u)}</a>`;
  const li = (items) => `<ul class="compact">${items.map((x) => `<li><code>${esc(x)}</code></li>`).join('')}</ul>`;
  const state = row.status === 'withdrawn' ? '<p class="warn">The vendor withdrew this notice.</p>' : row.status === 'held' ? '<p class="warn">This notice is held while a person checks reports about it.</p>' : row.status === 'pending_review' ? '<p class="warn">This notice waits for a person to approve it. It is not public yet.</p>' : row.status === 'preview' ? '<p class="warn">Preview: nothing is published until you press Publish.</p>' : '';
  return `<article class="notice">
<p class="badge-line"><span class="posted" title="The person who posted this proved control of ${esc(n.domain)} by ${claim && claim.method === 'file' ? 'a file on its website' : 'a DNS record'}">Posted by the vendor</span> <span class="muted">${esc(n.domain)}, domain verified${claim && claim.verified_at ? ` ${esc(claim.verified_at.slice(0, 10))}` : ''}</span></p>
<h1>${esc(n.title)}</h1>
${state}
<p class="status"><strong>${esc(STATUS_WORDS[n.status] || n.status)}</strong>${n.date ? ` · ${esc(n.kind === 'shutdown' || n.kind === 'deprecation' ? 'ends' : 'changes')} on <time datetime="${esc(n.date)}">${esc(n.date)}</time>` : ''} · ${esc(KINDS[n.kind] || n.kind)}</p>
<p>${esc(n.what)}</p>
${n.endpoints.length ? `<h2>Endpoints</h2>${li(n.endpoints)}` : ''}
${n.sdks.length ? `<h2>SDKs and packages</h2>${li(n.sdks)}` : ''}
${n.replacement ? `<h2>Replacement</h2><p>${esc(n.replacement.name || '')}${n.replacement.url ? ` ${link(n.replacement.url, 'The replacement the vendor names')}` : ''}</p>` : ''}
${n.migration_guide ? `<h2>Migration guide</h2><p>${link(n.migration_guide, 'The vendor\'s migration guide')}</p>` : ''}
<h2>Official notice</h2><p>${link(n.official_url, `The notice on ${n.domain} itself`)}</p>
<p class="small muted">Fingerprint (SHA-256 of the <a href="/notices/format" title="How the fingerprint is made">canonical JSON</a>): <code class="hash">${esc(row.hash)}</code>${row.id && row.status !== 'preview' ? ` · <a href="/notices/${esc(row.id)}.json" title="This notice as JSON">JSON</a>` : ''}</p>
</article>`;
}

async function noticeRow(ctx, id) {
  return ctx.db.prepare('SELECT n.*, c.method, c.verified_at FROM vendor_notices n LEFT JOIN vendor_claims c ON c.id = n.claim_id WHERE n.id = ?').bind(id).first();
}
const visible = (r) => r && (r.status === 'published' || r.status === 'withdrawn' || r.status === 'held');

async function noticePage(ctx, id) {
  const r = await noticeRow(ctx, id);
  if (!visible(r)) return htmlResponse(page('Notice not found', '<h1>No such notice</h1><p>It does not exist, or it is not public yet. See <a href="/notices" title="Every notice posted by a vendor">every vendor notice</a>.</p>', { robots: 'noindex' }), 404, noStore);
  const n = JSON.parse(r.json);
  const report = r.status === 'published' ? `<form class="report" id="report-form" data-id="${esc(r.id)}"><h2>Something wrong?</h2><p class="small">If this notice was not posted by ${esc(n.domain)}, or it is about someone else's API, tell us. Notices with several reports are held until a person checks them.</p>
<label for="report-reason">What is wrong</label> <select id="report-reason" title="Why this notice is wrong"><option value="not_vendor">Not posted by this vendor</option><option value="rival">About another company's API</option><option value="wrong">The facts are wrong</option><option value="spam">Spam</option></select>
<button type="submit" title="Send a report about this notice; no email address is asked for">Report this notice</button> <span id="report-result" aria-live="polite"></span></form><script src="/notices/report.js" defer></script>` : '';
  return htmlResponse(page(n.title, `${noticeArticle(r, n, r)}
<p class="small">Watch it: <a href="https://watch.scriptsold.com/" title="Get an email when this changes">email alerts</a> · <a href="https://watch.scriptsold.com/calendar.ics" title="Every date in your calendar">calendar</a> · <a href="https://watch.scriptsold.com/feed.xml" title="Every change as RSS">RSS</a></p>
${report}`, { robots: r.status === 'published' ? 'index' : 'noindex' }), 200, { 'cache-control': 'public, max-age=300' });
}

export function envelope(r) {
  const n = JSON.parse(r.json);
  return { format: FORMAT, id: r.id, status: r.status, posted_by_vendor: true, verified_domain: n.domain, proof: r.method || null, posted_at: r.published_at || r.created_at, hash: { alg: 'sha256', of: 'notice', value: r.hash }, page: `${PUBLIC}/notices/${r.id}`, notice: n };
}

async function noticeJson(ctx, id) {
  const r = await noticeRow(ctx, id);
  if (!visible(r)) return json({ error: 'There is no public notice with that id.' }, 404, { ...CORS, 'cache-control': 'no-store' });
  return new Response(`${JSON.stringify(envelope(r), null, 2)}\n`, { headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });
}

async function listJson(ctx, url) {
  const domain = url.searchParams.get('domain') ? registrable(url.searchParams.get('domain')) : null;
  const rows = (await ctx.db.prepare(`SELECT n.*, c.method, c.verified_at FROM vendor_notices n LEFT JOIN vendor_claims c ON c.id = n.claim_id WHERE n.status = 'published'${domain ? ' AND n.domain = ?' : ''} ORDER BY n.published_at DESC LIMIT 200`).bind(...(domain ? [domain] : [])).all()).results;
  const verified = domain ? Boolean(await ctx.db.prepare("SELECT 1 FROM vendor_claims WHERE domain = ? AND status = 'verified' LIMIT 1").bind(domain).first()) : null;
  return json({ format: FORMAT, domain, verified, notices: rows.map(envelope) }, 200, CORS);
}

async function listPage(ctx, url) {
  const domain = url.searchParams.get('domain') ? registrable(url.searchParams.get('domain')) : null;
  const rows = (await ctx.db.prepare(`SELECT id, domain, json, published_at FROM vendor_notices WHERE status = 'published'${domain ? ' AND domain = ?' : ''} ORDER BY published_at DESC LIMIT 200`).bind(...(domain ? [domain] : [])).all()).results;
  const items = rows.map((r) => { const n = JSON.parse(r.json); return `<li><a href="/notices/${esc(r.id)}" title="Read the notice from ${esc(n.domain)}">${esc(n.title)}</a> <span class="muted">${esc(n.domain)} · ${esc(STATUS_WORDS[n.status] || n.status)}${n.date ? ` ${esc(n.date)}` : ''}</span></li>`; }).join('\n');
  return htmlResponse(page(domain ? `Notices posted by ${domain}` : 'Notices posted by vendors', `<h1>${domain ? `Notices posted by ${esc(domain)}` : 'Notices posted by vendors'}</h1>
<p>Each notice here was posted by the company that makes the API, after it proved control of its domain. They are part of the <a href="https://watch.scriptsold.com/" title="Every API on the list">Scriptsold list</a>, the calendar, the RSS feed and the scans. Machine-readable: <a href="/notices/api/list" title="Every notice as JSON">JSON</a> (<a href="/notices/format" title="The open format">format</a>).</p>
${rows.length ? `<ul class="compact notices">${items}</ul>` : '<p>No vendor has posted a notice yet.</p>'}
<p><a class="btn" href="/announce" title="Post a shutdown or change notice about your own API">Post a notice about your API</a></p>`), 200, { 'cache-control': 'public, max-age=300' });
}

function formatPage() {
  const example = { format: FORMAT, domain: 'example.com', title: 'Example Widgets API v1', kind: 'shutdown', status: 'scheduled', date: '2027-06-30', what: 'Version 1 of the Widgets API stops answering on 30 June 2027. Version 2 has the same calls under /v2/.', endpoints: ['GET /v1/widgets', 'https://api.example.com/v1/widgets/{id}'], sdks: ['npm:@example/widgets', 'pypi:example-widgets'], replacement: { name: 'Widgets API v2', url: 'https://example.com/docs/v2' }, migration_guide: 'https://example.com/docs/v1-to-v2', official_url: 'https://example.com/blog/widgets-v1-retirement', service_id: null };
  return htmlResponse(page('The vendor notice format', `<h1>The vendor notice format (${FORMAT})</h1>
<p>An open format for an API shutdown or change notice. Anyone may read, copy, publish or build on it, with no permission needed. Scriptsold publishes every vendor notice in it at <code>/notices/&lt;id&gt;.json</code> and lists them at <code>/notices/api/list</code> (add <code>?domain=example.com</code> for one vendor). Both answer any website (CORS).</p>
<h2>Fields</h2><ul class="compact">
<li><code>format</code>: always "${FORMAT}".</li>
<li><code>domain</code>: the vendor's domain, proved by a DNS TXT record <code>${TXT_NAME}.&lt;domain&gt;</code> or the file <code>https://&lt;domain&gt;${FILE_PATH}</code>.</li>
<li><code>title</code>: the API or product.</li>
<li><code>kind</code>: ${Object.keys(KINDS).map((k) => `"${k}"`).join(', ')}.</li>
<li><code>status</code>: "scheduled" (ends or changes on <code>date</code>), "ended" (a shutdown whose date has passed) or "moved".</li>
<li><code>date</code>: YYYY-MM-DD, or null for a move.</li>
<li><code>what</code>: what ends or changes, in plain text.</li>
<li><code>endpoints</code>: "METHOD /path" or full https addresses, all on the vendor's domain.</li>
<li><code>sdks</code>: packages, written ecosystem:name (npm, pypi, maven, nuget, gem, go, cargo, composer).</li>
<li><code>replacement</code>: { name, url } or null. <code>migration_guide</code>: a link or null.</li>
<li><code>official_url</code>: the notice on the vendor's own site.</li>
<li><code>service_id</code>: the Scriptsold id of a listed API the notice is about, or null.</li></ul>
<h2>The fingerprint</h2><p>The notice object is written as canonical JSON (keys sorted, no spaces, missing values left out) and hashed with SHA-256. The hex value is stored with the notice and printed on its page, so a copy can be checked against the original.</p>
<h2>Example</h2><pre><code>${esc(JSON.stringify(example, null, 2))}</code></pre>
<h2>Standards it sits beside</h2><p>Vendors who also send the <code>Sunset</code> (RFC 8594) and <code>Deprecation</code> (RFC 9745) response headers, or mark operations <code>deprecated: true</code> in a public OpenAPI file, are read for those too.</p>`), 200, { 'cache-control': 'public, max-age=3600' });
}

async function report(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const reasons = ['not_vendor', 'rival', 'wrong', 'spam'];
  const reason = reasons.includes(body.value.reason) ? body.value.reason : null;
  if (!reason) return apiError(400, 'Choose what is wrong.');
  const r = await ctx.db.prepare("SELECT * FROM vendor_notices WHERE id = ? AND status = 'published'").bind(String(body.value.id || '')).first();
  if (!r) return apiError(404, 'There is no such public notice.');
  const who = await hmacHex(ctx.env.APP_SECRET || 'no-secret', `notice-report|${request.headers.get('cf-connecting-ip') || 'unknown'}`);
  const ins = await ctx.db.prepare('INSERT OR IGNORE INTO vendor_notice_reports (notice_id, reporter_hmac, reason, created_at) VALUES (?, ?, ?, ?)').bind(r.id, who, reason, nowIso(ctx)).run();
  if (!ins.meta.changes) return json({ ok: true, message: 'Thank you. Your report was already counted.' }, 200, noStore);
  const n = r.reports + 1;
  const hold = n >= HOLD_AT_REPORTS;
  await ctx.db.prepare(`UPDATE vendor_notices SET reports = ?${hold ? ", status = 'held', held_at = ?" : ''} WHERE id = ?`).bind(...(hold ? [n, nowIso(ctx), r.id] : [n, r.id])).run();
  if (hold) {
    forgetMerged(ctx);
    await queueEmail(ctx, { to: ctx.env.MAINTAINER_EMAIL, kind: 'maintainer', payload: { subject: `Vendor notice held after ${n} reports: ${r.domain}`, intro: `${r.id} was reported ${n} times and is held (off the list, the feeds and the scans) until you look.`, lines: [`Release with: node scripts/notices.mjs release ${r.id}   (or withdraw ${r.id})`] } }).catch(() => {});
  }
  return json({ ok: true, message: 'Thank you. A person reads every report.' }, 200, noStore);
}

async function badge(ctx, domainRaw) {
  const domain = registrable(domainRaw);
  const verified = domain ? Boolean(await ctx.db.prepare("SELECT 1 FROM vendor_claims WHERE domain = ? AND status = 'verified' LIMIT 1").bind(domain).first()) : false;
  const left = 'Deprecation policy';
  const right = verified ? 'verified' : 'not verified';
  const lw = 118;
  const rw = verified ? 62 : 82;
  const color = verified ? '#2e7d32' : '#757575';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${left}: ${right}"><title>${left}: ${right}${verified ? ` (${domain} posts its notices on Scriptsold)` : ''}</title><rect width="${lw}" height="20" fill="#444"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${lw / 2}" y="14">${left}</text><text x="${lw + rw / 2}" y="14">${right}</text></g></svg>`;
  return new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
}

// The docs widget: <div data-scriptsold-notices="example.com"></div><script src="https://scriptsold.com/notices/widget.js" async></script>
export const WIDGET_JS = `(function(){var d=document,els=d.querySelectorAll('[data-scriptsold-notices]');Array.prototype.forEach.call(els,function(el){var dom=el.getAttribute('data-scriptsold-notices');if(!dom)return;fetch('${PUBLIC}/notices/api/list?domain='+encodeURIComponent(dom)).then(function(r){return r.json()}).then(function(j){el.textContent='';var h=d.createElement('p');h.style.fontWeight='600';h.textContent='Deprecations and shutdowns';el.appendChild(h);var ul=d.createElement('ul');(j.notices||[]).forEach(function(e){var n=e.notice,li=d.createElement('li'),a=d.createElement('a');a.href=e.page;a.title='Read the notice';a.textContent=n.title;li.appendChild(a);li.appendChild(d.createTextNode(' '+(n.status==='moved'?'moved':(n.status==='ended'?'ended ':'ends ')+(n.date||''))));ul.appendChild(li)});if(!ul.children.length){var e=d.createElement('li');e.textContent='Nothing is being retired.';ul.appendChild(e)}el.appendChild(ul);var f=d.createElement('p');f.style.fontSize='smaller';var s=d.createElement('a');s.href='${PUBLIC}/notices';s.title='Notices posted by vendors on Scriptsold';s.textContent='Posted by the vendor, domain verified, on Scriptsold';f.appendChild(s);el.appendChild(f)}).catch(function(){})})})();\n`;

const REPORT_JS = `(function(){var f=document.getElementById('report-form');if(!f)return;f.addEventListener('submit',function(e){e.preventDefault();var out=document.getElementById('report-result');fetch('/notices/api/report',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:f.getAttribute('data-id'),reason:document.getElementById('report-reason').value})}).then(function(r){return r.json()}).then(function(j){out.textContent=j.message||j.error||'';}).catch(function(){out.textContent='That did not go through. Try again in a minute.'})})})();\n`;

// ── The calendar and RSS files with vendor notices added ────────────────────────────────────────────────────────────
// The built files (public/calendar.ics, feed.xml, sunset-calendar.ics) hold the listed APIs; a published vendor notice
// with a date is added to each as it is served, so a subscriber's calendar picks it up without a deploy.
const icsEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) { const n = enc.encode(ch).length; if (bytes + n > 75) { out.push(cur); cur = ' '; bytes = 1; } cur += ch; bytes += n; }
  out.push(cur);
  return out.join('\r\n');
}
const compact = (iso) => iso.replace(/-/g, '');
const dayAfter = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const verb = (n) => (n.kind === 'breaking_change' ? 'changes' : n.status === 'ended' ? 'ended' : 'ends');
export function noticeVevent(r, n) {
  const url = `${PUBLIC}/notices/${r.id}`;
  const desc = `Posted by the vendor (${n.domain}, domain verified): ${n.what}\nOfficial notice: ${n.official_url}${n.migration_guide ? `\nMigration guide: ${n.migration_guide}` : ''}\nDetails: ${url}`;
  return ['BEGIN:VEVENT', `UID:vendor-${r.id}@watch.scriptsold.com`, `DTSTAMP:${compact(String(r.published_at || r.created_at).slice(0, 10))}T000000Z`, `DTSTART;VALUE=DATE:${compact(n.date)}`, `DTEND;VALUE=DATE:${compact(dayAfter(n.date))}`, `SUMMARY:${icsEscape(`${n.title} ${verb(n)}`)}`, `DESCRIPTION:${icsEscape(desc)}`, `URL:${url}`, 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(`${n.title} ${verb(n)} in 7 days`)}`, 'TRIGGER:-P7D', 'END:VALARM', 'END:VEVENT'].map(fold).join('\r\n');
}
export function noticeRssItem(r, n) {
  const url = `${PUBLIC}/notices/${r.id}`;
  return `    <item>
      <title>${xml(`${n.title} ${verb(n)}${n.date ? ` on ${n.date}` : ''} (posted by the vendor)`)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${new Date(r.published_at || r.created_at).toUTCString()}</pubDate>
      <description>${xml(`Posted by the vendor (${n.domain}, domain verified): ${n.what}`)}</description>
    </item>`;
}
export async function feedWithNotices(ctx, request, path) {
  const asset = await ctx.env.ASSETS.fetch(request);
  if (!asset.ok || request.method !== 'GET') return asset;
  let rows = [];
  try { rows = (await ctx.db.prepare("SELECT id, json, created_at, published_at FROM vendor_notices WHERE status = 'published' ORDER BY published_at DESC LIMIT 200").all()).results; } catch { return asset; }
  const dated = rows.map((r) => ({ r, n: JSON.parse(r.json) })).filter(({ n }) => n.date && n.status !== 'moved');
  if (!dated.length) return asset;
  let text = await asset.text();
  if (path.endsWith('.ics')) text = text.replace(/END:VCALENDAR\r?\n?$/, `${dated.map(({ r, n }) => noticeVevent(r, n)).join('\r\n')}\r\nEND:VCALENDAR\r\n`);
  else text = text.replace(/\n  <\/channel>/, `\n${dated.map(({ r, n }) => noticeRssItem(r, n)).join('\n')}\n  </channel>`);
  const headers = new Headers(asset.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('cache-control', 'public, max-age=300');
  return new Response(text, { status: 200, headers });
}

// ── Routing ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function routeAnnounce(ctx, request, path) {
  const m = request.method;
  if (path === '/projects/api/announce/mine' && m === 'GET') return mine(ctx, request);
  if (m === 'POST') {
    const fn = { claim, verify, preview, publish, withdraw }[path.slice('/projects/api/announce/'.length)];
    if (fn) return fn(ctx, request);
  }
  return null;
}

export async function routeNotices(ctx, request, url) {
  const path = url.pathname;
  const m = request.method;
  const read = m === 'GET' || m === 'HEAD';
  if (path === '/notices/api/report') return m === 'POST' ? report(ctx, request) : apiError(405, 'Use POST.');
  if (path === '/notices/api/list' && read) return listJson(ctx, url);
  if (path === '/notices/api/list' && m === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET' } });
  if (!read) return null;
  if (path === '/notices' || path === '/notices/') return listPage(ctx, url);
  if (path === '/notices/format') return formatPage();
  if (path === '/notices/widget.js') return new Response(WIDGET_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
  if (path === '/notices/report.js') return new Response(REPORT_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
  const b = /^\/notices\/badge\/([^/]+)\.svg$/.exec(path);
  if (b) return badge(ctx, decodeURIComponent(b[1]));
  const j = /^\/notices\/([a-z0-9-]{3,120})\.json$/.exec(path);
  if (j) return noticeJson(ctx, j[1]);
  const p = /^\/notices\/([a-z0-9-]{3,120})\/?$/.exec(path);
  if (p) return noticePage(ctx, p[1]);
  return null;
}
