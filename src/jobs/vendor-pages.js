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
import { chainOf, changelogSilence, classifyChange, GENESIS, normalise, SHOWN, storeMode } from '../lib/vendor-archive.js';
import { VENDOR_ARCHIVE_LIST } from '../generated/vendor-archive-list.js';
import { recordPriceChanges } from './price-changes.js';   // row 6259
import { PRICE_TYPES } from '../lib/price-history.js';

export const EVERY_MINUTES = 10;   // row 6222: 10 (was 15), and several steps a run (VENDOR_PAGES_BATCH)
export const BATCH = 5;            // pages or home pages read in one run: about 18 ms CPU (median 3.6 ms a page, row 6222 local run); 50 D1 queries, 50 fetches
const LIST_CHUNK = 250;            // archive-list rows written in one run (10 statements of 25)
const LIST_DAYS = 7;               // the archive list is written again once a week
const FLIP_DAYS = 56;              // a text seen in the last 8 weeks is a version the page flips back to, not a change
const SYNC_HOURS = 24;
const STALE_DAYS = 14;
const RECENT_DAYS = 22;  // row 6259: the price history is rebuilt while a pricing page changed this recently (three weekly readings)   // a vendor no watched project used for 14 days is no longer read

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
    // row 6222: one language (accept-language), or a page flips between its translations
    res = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5', 'accept-language': 'en-US,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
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
// Row 6259: after a pricing page's reading, its price history is rebuilt from the archive and what two readings confirm
// is recorded (src/jobs/price-changes.js). A skipped reading changes nothing.
export async function checkPage(ctx, page) {
  const r = await readPage(ctx, page);
  // only a page that changed in the last three weeks can have something to confirm or review: a steady page costs nothing
  const recent = r.status === 'changed' || (page.changed_at && page.changed_at > minusHours(ctx, 24 * RECENT_DAYS));
  if (page.kind === 'pricing' && recent && ['unchanged', 'changed'].includes(r.status)) {
    r.price = await recordPriceChanges(ctx, page, nowIso(ctx)).catch((e) => { console.log('price_history_error', String(e?.message || e).slice(0, 120)); return null; });
  }
  return r;
}

async function readPage(ctx, page) {
  const iso = nowIso(ctx);
  const today = iso.slice(0, 10);
  // a skipped reading is a record too: the archive shows when a page could not be read, and why
  const mark = async (status) => {
    await ctx.db.prepare('UPDATE vendor_pages SET checked_at = ?, status = ? WHERE id = ?').bind(iso, status, page.id).run();
    if (status.startsWith('skipped_')) await archiveRecord(ctx, page, { read_at: iso, status, sha256: null });
    return { url: page.url, kind: page.kind, status };
  };
  // marked first: a run the platform stops (CPU or time limit) leaves 'reading', and the page waits a week instead of
  // blocking the queue every 15 minutes
  await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'reading' WHERE id = ?").bind(iso, page.id).run();
  const rules = await robotsFor(ctx, page.url);
  if (!rules || !robotsAllows(rules, page.url)) { console.log('vendor_page_skip', 'robots'); return mark('skipped_robots'); }
  const got = await fetchPage(ctx, page.url);
  if (got.skip) { console.log('vendor_page_skip', got.skip); return mark(`skipped_${got.skip}`); }
  const { text: raw, scripts } = mainText(got.html);
  if (raw.length < MIN_TEXT && scripts) { console.log('vendor_page_skip', 'needs_js'); return mark('skipped_needs_js'); }
  // row 6222: the normalised text (no copyright years, "minutes ago", uptime figures) is what is hashed and kept
  const text = normalise(raw);
  if (!text) return mark('skipped_empty');
  const hash = await sha256Hex(text);
  if (!page.hash) {
    // the first read sets the baseline: never a change, never a sign
    const rec = await archiveRecord(ctx, page, { read_at: iso, status: 'baseline', sha256: hash, text, first: true });
    await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'baseline', hash = ?, text_gz = ?, text_chars = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, page.id).run();
    const events = await archiveEvents(ctx, page, rec, quietCheck(page) ? [changelogSilence(text, today)].filter(Boolean) : [], iso);
    return { url: page.url, kind: page.kind, status: 'baseline', events };
  }
  if (hash === page.hash) {
    const rec = await archiveRecord(ctx, page, { read_at: iso, status: 'unchanged', sha256: hash, text });
    await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'unchanged' WHERE id = ?").bind(iso, page.id).run();
    const events = quietCheck(page) ? await archiveEvents(ctx, page, rec, [changelogSilence(text, today)].filter(Boolean), iso) : [];
    return { url: page.url, kind: page.kind, status: 'unchanged', events };
  }
  const old = await gunzipText(page.text_gz);
  // a baseline from before row 6222 was hashed without normalising: the same words normalised are no change
  if (normalise(old) === text) {
    const rec = await archiveRecord(ctx, page, { read_at: iso, status: 'unchanged', sha256: hash, text });
    await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'unchanged', hash = ?, text_gz = ?, text_chars = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, page.id).run();
    const events = quietCheck(page) ? await archiveEvents(ctx, page, rec, [changelogSilence(text, today)].filter(Boolean), iso) : [];
    return { url: page.url, kind: page.kind, status: 'unchanged', events };
  }
  // a page that flips between versions (an A/B test, a rotating block) shows a text it has shown before: no change
  const seen = await ctx.db.prepare('SELECT id FROM vendor_archive WHERE domain = ? AND kind = ? AND sha256 = ? AND read_at > ? LIMIT 1').bind(page.domain, page.kind, hash, minusHours(ctx, FLIP_DAYS * 24)).first();
  if (seen) {
    const rec = await archiveRecord(ctx, page, { read_at: iso, status: 'unchanged', sha256: hash, text });
    await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'unchanged', hash = ?, text_gz = ?, text_chars = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, page.id).run();
    return { url: page.url, kind: page.kind, status: 'unchanged', seen_before: rec.id };
  }
  const d = diffLines(old, text);
  const sign = d.addedCount ? signOf(page.kind, d.addedAll, today) : null;
  const ins = await ctx.db.prepare('INSERT INTO vendor_page_changes (page_id, domain, kind, url, created_at, added_json, removed_json, added_count, removed_count, meaningful, sign_text, sign_date, flags, snippet) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(page.id, page.domain, page.kind, page.url, iso, JSON.stringify(d.added), JSON.stringify(d.removed), d.addedCount, d.removedCount, sign ? 1 : 0, sign?.text ?? null, sign?.date ?? null, sign ? sign.flags.join(',') : null, sign?.snippet ?? null).all();
  const changeId = ins.results[0]?.id;
  await ctx.db.prepare("UPDATE vendor_pages SET checked_at = ?, status = 'changed', hash = ?, text_gz = ?, text_chars = ?, changed_at = ? WHERE id = ?").bind(iso, hash, await gzipText(text), text.length, iso, page.id).run();
  const rec = await archiveRecord(ctx, page, { read_at: iso, status: 'changed', sha256: hash, text, diff: d });
  // row 6259: a pricing page's price, plan, free plan and limit changes come from the price history (two readings in
  // agreement), not from one reading against the last
  const found = classifyChange(page.kind, normalise(old), text, today).filter((e) => page.kind !== 'pricing' || !PRICE_TYPES.includes(e.type));
  if (quietCheck(page)) { const q = changelogSilence(text, today); if (q) found.push(q); }
  const events = await archiveEvents(ctx, page, rec, found, iso);
  if (!sign) return { url: page.url, kind: page.kind, status: 'changed', added: d.addedCount, removed: d.removedCount, events };
  // A proposed graveyard entry, for a person to approve before anything is published.
  await ctx.db.prepare('INSERT OR IGNORE INTO graveyard_proposals (domain, url, kind, snippet, sign_text, date_mentioned, flags, change_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(page.domain, page.url, page.kind, sign.snippet, sign.text, sign.date, sign.flags.join(','), changeId, iso).run();
  const warned = await warnIfAtRisk(ctx, page.domain, changeId, today);
  return { url: page.url, kind: page.kind, status: 'changed', added: d.addedCount, removed: d.removedCount, sign, warned, events };
}

// A changelog found from the vendor's home page is its list of releases; a graveyard source or a game's news page is one
// notice, whose dates say nothing about how often the vendor ships.
const CHANGELOG_INDEX = /\/(change-?log|release-?notes|whats-?new|updates)\/?$/i;
const quietCheck = (page) => page.kind === 'changelog' && ((page.found_via || 'home page link') === 'home page link' || (() => { try { return CHANGELOG_INDEX.test(new URL(page.url).pathname); } catch { return false; } })());

// ── Row 6222: the archive ─────────────────────────────────────────────────────────────────────────────────────────────
// One reading -> one hash-chained record of the vendor. Two readers at once (the weekly job and a live Doomsday Check)
// cannot fork the chain: (domain, prev_chain) is unique, and the loser reads the new head and tries again.
// r: { read_at, status, sha256, text?, diff?, first? } -> { id, chain }
// The first record of a page that has text keeps the whole text, also when the page was read before the archive began.
export async function archiveRecord(ctx, page, r) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const head = await ctx.db.prepare("SELECT (SELECT chain FROM vendor_archive WHERE domain = ? ORDER BY id DESC LIMIT 1) AS chain, EXISTS (SELECT 1 FROM vendor_archive WHERE domain = ? AND kind = ? AND store <> 'none') AS kept").bind(page.domain, page.domain, page.kind).first();
    const firstText = Boolean(r.first) || !head?.kept;
    const mode = !r.sha256 || !r.text ? 'none' : firstText ? storeMode(page.kind, true) : r.status === 'changed' ? storeMode(page.kind, false) : 'none';
    let gz = null;
    if (mode === 'full') gz = await gzipText(r.text);
    else if (mode === 'diff' && r.diff) gz = await gzipText(JSON.stringify({ added: r.diff.addedAll, removed: r.diff.removedAll || r.diff.removed }));
    const rec = { domain: page.domain, kind: page.kind, url: page.url, read_at: r.read_at, status: r.status, sha256: r.sha256 || null, prev_chain: head?.chain || GENESIS };
    rec.chain = await chainOf(rec);
    try {
      const got = await ctx.db.prepare('INSERT INTO vendor_archive (domain, kind, url, read_at, status, sha256, chars, store, text_gz, prev_chain, chain) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(rec.domain, rec.kind, rec.url, rec.read_at, rec.status, rec.sha256, r.text ? r.text.length : null, gz ? mode : 'none', gz, rec.prev_chain, rec.chain).all();
      return { id: got.results[0]?.id, chain: rec.chain };
    } catch (e) {
      if (!/UNIQUE/i.test(String(e?.message || e))) throw e;
    }
  }
  throw new Error('archive_chain_busy');
}

// The classified changes of one reading, in one statement. -> the events written, with their shown flag
export async function archiveEvents(ctx, page, rec, found, iso) {
  if (!found.length || !rec?.id) return [];
  const rows = found.map((e) => ({ ...e, shown: SHOWN.has(e.confidence) ? 1 : 0 }));
  await ctx.db.prepare(`INSERT OR IGNORE INTO vendor_archive_events (domain, kind, url, archive_id, type, confidence, shown, event_date, ukey, detail_json, created_at) VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`)
    .bind(...rows.flatMap((e) => [page.domain, page.kind, page.url, rec.id, e.type, e.confidence, e.shown, e.date ?? null, e.key, JSON.stringify(e.detail || {}), iso])).run();
  return rows.map((e) => ({ type: e.type, confidence: e.confidence, shown: e.shown, date: e.date ?? null }));
}

// The archive list (src/generated/vendor-archive-list.js), LIST_CHUNK vendors a run. -> the next position (0 = done)
export async function syncList(ctx, from = 0) {
  const iso = nowIso(ctx);
  const part = VENDOR_ARCHIVE_LIST.slice(from, from + LIST_CHUNK);
  for (let i = 0; i < part.length; i += 25) {
    const rows = part.slice(i, i + 25);
    await ctx.db.prepare(`INSERT INTO vendor_sites (domain, name, source, seen_at, listed) VALUES ${rows.map(() => "(?, ?, 'archive', ?, 1)").join(', ')} ON CONFLICT(domain) DO UPDATE SET listed = 1`).bind(...rows.flatMap(([d, n]) => [d, n, iso])).run();
  }
  const next = from + part.length;
  return next >= VENDOR_ARCHIVE_LIST.length ? 0 : next;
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
// Row 6222: a vendor on the archive list (listed = 1) is read every week whether or not a project uses it; the list is
// written once a week, LIST_CHUNK vendors a run (state.list_at, state.list_i).
export async function nextStep(ctx, state = {}) {
  if (!state.synced_at || state.synced_at < minusHours(ctx, SYNC_HOURS)) return { kind: 'sync' };
  if (vendorArchiveOn(ctx.env) && (state.list_i || !state.list_at || state.list_at < minusHours(ctx, LIST_DAYS * 24))) return { kind: 'list', from: state.list_i || 0 };
  const live = minusHours(ctx, STALE_DAYS * 24);
  const site = await ctx.db.prepare('SELECT * FROM vendor_sites WHERE discovered_at IS NULL AND (seen_at > ? OR listed = 1) ORDER BY listed, source DESC, domain LIMIT 1').bind(live).first();
  if (site) return { kind: 'discover', site };
  // row 6222: two index walks (never read, then read longest ago) that stop at the first live page, so a step reads a
  // few rows, not all ~4,000 pages (D1's free plan counts rows read: 5 million a day)
  const liveSite = 'EXISTS (SELECT 1 FROM vendor_sites s WHERE s.domain = p.domain AND (s.seen_at > ? OR s.listed = 1))';
  const page = await ctx.db.prepare(`SELECT p.* FROM vendor_pages p WHERE p.checked_at IS NULL AND ${liveSite} ORDER BY p.id LIMIT 1`).bind(live).first()
    || await ctx.db.prepare(`SELECT p.* FROM vendor_pages p WHERE p.checked_at < ? AND ${liveSite} ORDER BY p.checked_at, p.id LIMIT 1`).bind(minusHours(ctx, PAGE_DAYS * 24), live).first();
  return page ? { kind: 'page', page } : null;
}

// VENDOR_ARCHIVE = "0" leaves out the archive list (the watch then reads only the vendors of projects, the graveyard
// and Aftergame, as before row 6222). VENDOR_PAGES_BATCH: steps a run (1 to 8).
export const vendorArchiveOn = (env = {}) => String(env.VENDOR_ARCHIVE ?? '1') !== '0';
export const batchOf = (env = {}) => Math.max(1, Math.min(8, Number(env.VENDOR_PAGES_BATCH) || BATCH));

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
    if (step.kind === 'list') { const i = await syncList(ctx, step.from); return { state: { ...state, list_i: i, ...(i ? {} : { list_at: nowIso(ctx) }) }, listed: step.from }; }
    // row 6222: up to VENDOR_PAGES_BATCH home pages and pages a run; a page that made a sign (its at-risk check spends
    // more queries) ends the run
    const done = { discovered: [], pages: [] };
    for (let s = step, n = 0; s && (s.kind === 'discover' || s.kind === 'page') && n < batchOf(ctx.env); n += 1) {
      if (s.kind === 'discover') done.discovered.push(await discoverSite(ctx, s.site));
      else { const r = await checkPage(ctx, s.page); done.pages.push(r); if (r.sign) break; }
      if (n + 1 < batchOf(ctx.env)) s = await nextStep(ctx, state);
    }
    return { state, ...done };
  },
};
