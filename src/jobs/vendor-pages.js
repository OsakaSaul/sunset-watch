// Row 6055: vendor page watch, one small step a run, at most every 15 minutes (each tick runs one job; this keeps the tick
// inside the free plan's limits): (1) once a day, the list of vendors: those of watched projects of confirmed accounts and
// the graveyard vendors with an official deprecation or changelog page; (2) else one vendor's home page is read for its
// pricing, docs, changelog and status links; (3) else the page checked longest ago, once it is a week old. robots.txt is
// respected (read once a week per host); a blocked page, an error answer or a page that needs JavaScript is skipped and
// the skip is recorded on the page row and logged. See src/lib/vendor-pages.js.
import { diffLines, discoverPages, graveyardVendors, gunzipText, gzipText, KINDS, mainText, MAX_HTML, MIN_TEXT, PAGE_DAYS, pageSignOf, robotsAllows, robotsRules, sha256Hex, signOf, UA } from '../lib/vendor-pages.js';
import { tierOf, vendorRiskLimits, vendorsOfResult } from '../lib/vendor-risk.js';
import { minusHours, nowIso, plusMinutes } from '../lib/time.js';
import { movedToAtRisk, queueAtRisk, watchedProjects } from './vendor-risk.js';
import { gameSitesOf } from '../lib/aftergame.js';

export const EVERY_MINUTES = 15;
const SYNC_HOURS = 24;
const STALE_DAYS = 14;   // a vendor no watched project used for 14 days is no longer read

// ── Fetching ──────────────────────────────────────────────────────────────────────────────────────────────────────────
async function readCapped(res, max) {
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    if (size >= max) { await reader.cancel().catch(() => {}); break; }
  }
  const all = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const p of parts) { const n = Math.min(p.length, all.length - at); all.set(p.subarray(0, n), at); at += n; if (at >= all.length) break; }
  return new TextDecoder().decode(all);
}

// -> { html, url } or { skip: reason }
export async function fetchPage(ctx, url) {
  let res;
  try {
    res = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  } catch { return { skip: 'error' }; }
  if (!res.ok) { res.body?.cancel?.().catch?.(() => {}); return { skip: `http_${res.status}` }; }
  const type = String(res.headers.get('content-type') || '');
  if (type && !/html|text\/plain/i.test(type)) { res.body?.cancel?.().catch?.(() => {}); return { skip: 'not_html' }; }
  return { html: await readCapped(res, MAX_HTML), url: res.url || url };
}

// The robots rules for a URL's host, read at most once a week per host. -> rules, or null when the host must not be read
// (robots.txt unreachable or answering 5xx: RFC 9309 says treat everything as disallowed).
export async function robotsFor(ctx, url) {
  let host;
  try { host = new URL(url).host; } catch { return null; }
  const row = await ctx.db.prepare('SELECT * FROM vendor_robots WHERE host = ?').bind(host).first();
  if (row && row.fetched_at > minusHours(ctx, PAGE_DAYS * 24)) return row.status >= 500 || row.status === 0 ? null : robotsRules(row.body);
  let status = 0, body = '';
  try {
    const r = await ctx.fetch(`https://${host}/robots.txt`, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    status = r.status;
    body = r.ok ? (await readCapped(r, 100 * 1024)) : '';
    if (!r.ok) r.body?.cancel?.().catch?.(() => {});
  } catch { status = 0; }
  await ctx.db.prepare('INSERT INTO vendor_robots (host, fetched_at, status, body) VALUES (?, ?, ?, ?) ON CONFLICT(host) DO UPDATE SET fetched_at = excluded.fetched_at, status = excluded.status, body = excluded.body').bind(host, nowIso(ctx), status, body).run();
  return status >= 500 || status === 0 ? null : robotsRules(body);
}

// ── (1) The vendor list ───────────────────────────────────────────────────────────────────────────────────────────────
export async function syncSites(ctx) {
  const iso = nowIso(ctx);
  const lim = vendorRiskLimits(ctx.env);
  const list = new Map();
  for (const p of await watchedProjects(ctx)) {
    let result = null;
    try { result = JSON.parse(p.result_json); } catch { continue; }
    for (const v of vendorsOfResult(result, lim.perProject, ctx.registry)) if (!list.has(v.domain)) list.set(v.domain, { domain: v.domain, name: v.name, source: 'project' });
  }
  const grave = graveyardVendors(ctx.registry);
  for (const g of grave) if (!list.has(g.domain)) list.set(g.domain, { domain: g.domain, name: g.name, source: 'graveyard' });
  // Row 6095: Aftergame watches. The publisher site of each watched game (a listed game still running, or one a visitor named
  // with its publisher's site), and the news page the visitor gave, read like the other pages, once a week.
  const gameProjects = (await ctx.db.prepare("SELECT p.kind, p.name, p.target, p.inputs_json FROM projects p JOIN subscribers s ON s.id = p.subscriber_id AND s.status = 'confirmed' WHERE p.watched = 1 AND p.kind = 'game' LIMIT 500").all()).results;
  const gameSites = gameSitesOf(gameProjects);
  const listed = gameProjects.filter((p) => !String(p.target).includes('~')).map((p) => p.target);
  for (let i = 0; i < listed.length; i += 90) {
    const part = listed.slice(i, i + 90);
    for (const g of (await ctx.db.prepare(`SELECT name, publisher_domain FROM aftergame_games WHERE status <> 'shut_down' AND publisher_domain IS NOT NULL AND slug IN (${part.map(() => '?').join(',')})`).bind(...part).all()).results) gameSites.push({ domain: g.publisher_domain, name: g.name, page: null });
  }
  for (const g of gameSites) if (!list.has(g.domain)) list.set(g.domain, { domain: g.domain, name: g.name, source: 'aftergame' });
  const rows = [...list.values()];
  // one statement per 25 vendors (100 bound values), so the run stays well inside the query limit
  for (let i = 0; i < rows.length; i += 25) {
    const part = rows.slice(i, i + 25);
    await ctx.db.prepare(`INSERT INTO vendor_sites (domain, name, source, seen_at) VALUES ${part.map(() => '(?, ?, ?, ?)').join(', ')} ON CONFLICT(domain) DO UPDATE SET name = excluded.name, source = excluded.source, seen_at = excluded.seen_at`).bind(...part.flatMap((r) => [r.domain, r.name, r.source, iso])).run();
  }
  // a graveyard vendor's official deprecation or changelog page is one of its four pages from the start
  for (let i = 0; i < grave.length; i += 20) {
    const part = grave.slice(i, i + 20);
    await ctx.db.prepare(`INSERT OR IGNORE INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES ${part.map(() => "(?, ?, ?, 'graveyard source', ?)").join(', ')}`).bind(...part.flatMap((g) => [g.domain, g.kind, g.url, iso])).run();
  }
  // a game's news page the visitor gave is one of its site's pages from the start (kind changelog: news and updates)
  const pages = gameSites.filter((g) => g.page);
  for (let i = 0; i < pages.length; i += 20) {
    const part = pages.slice(i, i + 20);
    await ctx.db.prepare(`INSERT OR IGNORE INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES ${part.map(() => "(?, 'changelog', ?, 'game watch', ?)").join(', ')}`).bind(...part.flatMap((g) => [g.domain, g.page, iso])).run();
  }
  return { vendors: rows.length, graveyard: grave.length, games: gameSites.length };
}

// ── (2) Finding a vendor's pages ──────────────────────────────────────────────────────────────────────────────────────
export async function discoverSite(ctx, site) {
  const iso = nowIso(ctx);
  const home = `https://${site.domain}/`;
  const done = (status, found = {}) => ctx.db.prepare('UPDATE vendor_sites SET discovered_at = ?, discover_status = ? WHERE domain = ?').bind(iso, status, site.domain).run().then(() => ({ domain: site.domain, status, found }));
  await ctx.db.prepare("UPDATE vendor_sites SET discovered_at = ?, discover_status = 'reading' WHERE domain = ?").bind(iso, site.domain).run();   // as in checkPage
  const rules = await robotsFor(ctx, home);
  if (!rules || !robotsAllows(rules, home)) { console.log('vendor_page_skip', 'robots'); return done('robots'); }
  const got = await fetchPage(ctx, home);
  if (got.skip) { console.log('vendor_page_skip', got.skip); return done(got.skip); }
  const found = discoverPages(got.html, got.url, site.domain);
  const kinds = KINDS.filter((k) => found[k]);
  if (!kinds.length && mainText(got.html).text.length < MIN_TEXT && /<script\b/i.test(got.html)) { console.log('vendor_page_skip', 'needs_js'); return done('needs_js'); }
  if (kinds.length) await ctx.db.prepare(`INSERT OR IGNORE INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES ${kinds.map(() => "(?, ?, ?, 'home page link', ?)").join(', ')}`).bind(...kinds.flatMap((k) => [site.domain, k, found[k], iso])).run();
  return done('ok', found);
}

// ── (3) Reading one page ──────────────────────────────────────────────────────────────────────────────────────────────
// -> { url, kind, status, sign? }
export async function checkPage(ctx, page) {
  const iso = nowIso(ctx);
  const today = iso.slice(0, 10);
  const mark = (status) => ctx.db.prepare('UPDATE vendor_pages SET checked_at = ?, status = ? WHERE id = ?').bind(iso, status, page.id).run().then(() => ({ url: page.url, kind: page.kind, status }));
  // marked first: a run the platform stops (CPU or time limit) leaves 'reading', and the page waits a week instead of
  // blocking the queue every 15 minutes
  await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'reading' WHERE id = ?").bind(iso, page.id).run();
  const rules = await robotsFor(ctx, page.url);
  if (!rules || !robotsAllows(rules, page.url)) { console.log('vendor_page_skip', 'robots'); return mark('skipped_robots'); }
  const got = await fetchPage(ctx, page.url);
  if (got.skip) { console.log('vendor_page_skip', got.skip); return mark(`skipped_${got.skip}`); }
  const { text, scripts } = mainText(got.html);
  if (text.length < MIN_TEXT && scripts) { console.log('vendor_page_skip', 'needs_js'); return mark('skipped_needs_js'); }
  if (!text) return mark('skipped_empty');
  const hash = await sha256Hex(text);
  if (!page.hash) {
    // the first read sets the baseline: never a change, never a sign
    await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'baseline', hash = ?, text_gz = ?, text_chars = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, page.id).run();
    return { url: page.url, kind: page.kind, status: 'baseline' };
  }
  if (hash === page.hash) return mark('unchanged');
  const old = await gunzipText(page.text_gz);
  const d = diffLines(old, text);
  const sign = d.addedCount ? signOf(page.kind, d.addedAll, today) : null;
  const ins = await ctx.db.prepare('INSERT INTO vendor_page_changes (page_id, domain, kind, url, created_at, added_json, removed_json, added_count, removed_count, meaningful, sign_text, sign_date, flags, snippet) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(page.id, page.domain, page.kind, page.url, iso, JSON.stringify(d.added), JSON.stringify(d.removed), d.addedCount, d.removedCount, sign ? 1 : 0, sign?.text ?? null, sign?.date ?? null, sign ? sign.flags.join(',') : null, sign?.snippet ?? null).all();
  const changeId = ins.results[0]?.id;
  await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'changed', hash = ?, text_gz = ?, text_chars = ?, changed_at = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, iso, page.id).run();
  if (!sign) return { url: page.url, kind: page.kind, status: 'changed', added: d.addedCount, removed: d.removedCount };
  // A proposed graveyard entry, for a person to approve before anything is published.
  await ctx.db.prepare('INSERT OR IGNORE INTO graveyard_proposals (domain, url, kind, snippet, sign_text, date_mentioned, flags, change_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(page.domain, page.url, page.kind, sign.snippet, sign.text, sign.date, sign.flags.join(','), changeId, iso).run();
  const warned = await warnIfAtRisk(ctx, page.domain, changeId, today);
  return { url: page.url, kind: page.kind, status: 'changed', added: d.addedCount, removed: d.removedCount, sign, warned };
}

// The page sign may move a vendor into "at risk": then the owners of the watched projects that use it get the one email,
// exactly as when the weekly lookup moves it there (src/jobs/vendor-risk.js).
async function warnIfAtRisk(ctx, domain, changeId, today) {
  const row = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(domain).first();
  const had = await pageSignOf(ctx, domain, changeId);
  const prevTier = tierOf(row, today, had);
  const sign = await pageSignOf(ctx, domain);
  const tier = tierOf(row, today, sign);
  if (row) await ctx.db.prepare('UPDATE vendor_risk SET tier = ? WHERE domain = ?').bind(tier, domain).run();
  if (!movedToAtRisk(prevTier, tier)) return 0;
  const lim = vendorRiskLimits(ctx.env);
  const projects = [];
  let vendor = null;
  for (const p of await watchedProjects(ctx)) {
    let result = null;
    try { result = JSON.parse(p.result_json); } catch { continue; }
    const v = vendorsOfResult(result, lim.perProject, ctx.registry).find((x) => x.domain === domain);
    if (v) { vendor = vendor || v; projects.push({ ...p, via: v.via }); }
  }
  if (!vendor) return 0;
  return queueAtRisk(ctx, vendor, projects, row, today, sign);
}

// The next step, or null when there is nothing to do. -> { kind: 'sync' } | { kind: 'discover', site } | { kind: 'page', page }
export async function nextStep(ctx, state = {}) {
  if (!state.synced_at || state.synced_at < minusHours(ctx, SYNC_HOURS)) return { kind: 'sync' };
  const live = minusHours(ctx, STALE_DAYS * 24);
  const site = await ctx.db.prepare('SELECT * FROM vendor_sites WHERE discovered_at IS NULL AND seen_at > ? ORDER BY source DESC, domain LIMIT 1').bind(live).first();
  if (site) return { kind: 'discover', site };
  const page = await ctx.db.prepare('SELECT p.* FROM vendor_pages p JOIN vendor_sites s ON s.domain = p.domain WHERE s.seen_at > ? AND (p.checked_at IS NULL OR p.checked_at < ?) ORDER BY p.checked_at IS NOT NULL, p.checked_at, p.id LIMIT 1').bind(live, minusHours(ctx, PAGE_DAYS * 24)).first();
  return page ? { kind: 'page', page } : null;
}

// VENDOR_PAGES = "0" turns the watch off (an operations switch, like FIXIT_ENABLED); on by default.
export const vendorPagesOn = (env = {}) => String(env.VENDOR_PAGES ?? '1') !== '0';

export const vendorPagesJob = {
  name: 'vendor-pages',
  schedule(ctx) { return plusMinutes(ctx, EVERY_MINUTES); },
  async due(ctx, row) { return vendorPagesOn(ctx.env) && Boolean(row.next_due_at) && row.next_due_at <= nowIso(ctx); },
  async run(ctx, row) {
    const state = row ? JSON.parse(row.state_json || '{}') : {};
    if (!vendorPagesOn(ctx.env)) return { state, off: true };
    const step = await nextStep(ctx, state);
    if (!step) return { state, idle: true };
    if (step.kind === 'sync') return { state: { ...state, synced_at: nowIso(ctx) }, synced: await syncSites(ctx) };
    if (step.kind === 'discover') return { state, discovered: await discoverSite(ctx, step.site) };
    return { state, page: await checkPage(ctx, step.page) };
  },
};
