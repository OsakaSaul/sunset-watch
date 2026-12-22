// Row 6222: a local run of the evidence archive over real vendor sites, against a local copy of the schema (node:sqlite,
// tests/helpers/d1.js). Nothing is written to the live database.
//   pass 1  find each vendor's pages from its home page (robots.txt obeyed) and read them: the baseline records
//   pass 2  read every page again as if a week had passed: a page that "changed" within minutes is noise (counted)
//   pass 3  the same page as the Wayback Machine kept it about 90 days ago, classified against today's text: real
//           changes, listed with their lines for a hand check
// Also: the CPU time of the per-page work (main text, normalising, SHA-256, gzip, classifying), measured on the pages read,
// and the stored bytes, for the free-plan numbers.
//   node scripts/vendor-archive-run.mjs [--n 60] [--out file.json] [--no-wayback]
import { writeFileSync } from 'node:fs';
import { createD1 } from '../tests/helpers/d1.js';
import { REGISTRY } from '../src/generated/registry.js';
import { VENDOR_ARCHIVE_LIST } from '../src/generated/vendor-archive-list.js';
import { discoverSite, checkPage, nextStep } from '../src/jobs/vendor-pages.js';
import { mainText, sha256Hex, gzipText, discoverPages, UA } from '../src/lib/vendor-pages.js';
import { normalise, classifyChange, changelogSilence, verifyChain, SHOWN } from '../src/lib/vendor-archive.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('--n', 60));
const OUT = arg('--out', 'vendor-archive-run.json');
// 60 vendors: the first half of N from the well-known list in order, the rest spread evenly over the whole list
const half = Math.floor(N / 2);
const picked = VENDOR_ARCHIVE_LIST.slice(0, half);
const rest = VENDOR_ARCHIVE_LIST.slice(half);
for (let i = 0; picked.length < N && i < rest.length; i += Math.max(1, Math.floor(rest.length / (N - half)))) picked.push(rest[i]);

let now = Date.now();
const htmlOf = new Map();   // url -> html, for the CPU measure
const realFetch = (u, i) => fetch(u, i);
const ctx = {
  db: createD1(), env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, now: () => now, registry: REGISTRY,
  fetch: async (u, i) => { const r = await realFetch(u, i); if (!/robots\.txt$/.test(String(u)) && r.ok && /html|text\/plain/.test(r.headers.get('content-type') || '')) { const t = await r.clone().text(); htmlOf.set(String(u), t); } return r; },
};
const iso = () => new Date(now).toISOString();
for (const [domain, name] of picked) await ctx.db.prepare("INSERT INTO vendor_sites (domain, name, source, seen_at, listed) VALUES (?, ?, 'archive', ?, 1)").bind(domain, name, iso()).run();

const log = { picked: picked.map(([d, , s]) => `${d} (${s})`), discover: [], pass1: [], pass2: [], wayback: [] };
const state = () => ({ synced_at: iso(), list_at: iso() });
const t0 = Date.now();
for (let s = await nextStep(ctx, state()); s; s = await nextStep(ctx, state())) {
  if (s.kind === 'discover') { const d = await discoverSite(ctx, s.site); log.discover.push({ domain: d.domain, status: d.status, found: Object.keys(d.found) }); console.log('discover', d.domain, d.status, Object.keys(d.found).join(',')); continue; }
  const r = await checkPage(ctx, s.page); log.pass1.push({ domain: s.page.domain, url: s.page.url, kind: r.kind, status: r.status, events: r.events || [] }); console.log('pass1', s.page.domain, r.kind, r.status, (r.events || []).map((e) => `${e.type}/${e.confidence}`).join(' '));
}
const pass1Ms = Date.now() - t0;
now += 8 * 86400000;
for (let s = await nextStep(ctx, state()); s; s = await nextStep(ctx, state())) {
  if (s.kind !== 'page') break;
  const r = await checkPage(ctx, s.page); log.pass2.push({ domain: s.page.domain, url: s.page.url, kind: r.kind, status: r.status, added: r.added, removed: r.removed, events: r.events || [] }); console.log('pass2', s.page.domain, r.kind, r.status, (r.events || []).map((e) => `${e.type}/${e.confidence}`).join(' '));
}
// noise: what changed between two reads minutes apart, and its lines
const noise = [];
for (const c of ctx.db.rows('SELECT domain, kind, url, added_json, removed_json FROM vendor_page_changes')) noise.push({ domain: c.domain, kind: c.kind, url: c.url, added: JSON.parse(c.added_json).slice(0, 4), removed: JSON.parse(c.removed_json).slice(0, 4) });

// pass 3: the Wayback Machine's copy about 90 days ago
const today = new Date(now - 8 * 86400000).toISOString().slice(0, 10);
const ago = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!process.argv.includes('--no-wayback')) {
  const pages = ctx.db.rows("SELECT domain, kind, url, text_gz FROM vendor_pages WHERE status IN ('baseline', 'unchanged', 'changed')");
  const { gunzipText } = await import('../src/lib/vendor-pages.js');
  for (const p of pages) {
    if (p.kind === 'status') continue;
    let snap = null;
    try {
      const a = await (await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(p.url)}&timestamp=${ago}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) })).json();
      snap = a?.archived_snapshots?.closest;
    } catch { /* no answer */ }
    await sleep(1200);
    if (!snap?.available || !snap.timestamp) { log.wayback.push({ domain: p.domain, kind: p.kind, url: p.url, snapshot: null }); continue; }
    let old = null;
    try {
      const r = await fetch(`https://web.archive.org/web/${snap.timestamp}id_/${p.url}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) old = normalise(mainText(await r.text()).text);
    } catch { /* no answer */ }
    await sleep(1200);
    const cur = await gunzipText(p.text_gz);
    const when = `${snap.timestamp.slice(0, 4)}-${snap.timestamp.slice(4, 6)}-${snap.timestamp.slice(6, 8)}`;
    if (!old) { log.wayback.push({ domain: p.domain, kind: p.kind, url: p.url, snapshot: when, read: false }); continue; }
    const events = classifyChange(p.kind, old, cur, today);
    const quiet = p.kind === 'changelog' ? changelogSilence(cur, today) : null;
    if (quiet) events.push(quiet);
    log.wayback.push({ domain: p.domain, kind: p.kind, url: p.url, snapshot: when, same: old === cur, events: events.map((e) => ({ type: e.type, confidence: e.confidence, shown: SHOWN.has(e.confidence), date: e.date, detail: e.detail })) });
    console.log('wayback', p.domain, p.kind, when, old === cur ? 'same' : 'differs', events.map((e) => `${e.type}/${e.confidence}`).join(' '));
  }
}

// CPU of the per-page work, on the pages read (the Worker's limit is CPU time, not waiting for the network)
const cpu = [];
for (const [url, html] of htmlOf) {
  const s = process.cpuUsage();
  const { text } = mainText(html);
  const n = normalise(text);
  await sha256Hex(n);
  await gzipText(n);
  classifyChange('pricing', n, n.split('\n').reverse().join('\n'), today);
  discoverPages(html, url, new URL(url).hostname);
  const u = process.cpuUsage(s);
  cpu.push({ url, kb: Math.round(html.length / 1024), ms: (u.user + u.system) / 1000 });
}
cpu.sort((a, b) => a.ms - b.ms);
const q = (p) => cpu.length ? cpu[Math.min(cpu.length - 1, Math.floor(p * cpu.length))].ms : null;

// stored bytes per kind, chain check per vendor
const sizes = ctx.db.rows("SELECT kind, count(*) AS n, sum(length(text_gz)) AS gz, sum(chars) AS chars FROM vendor_archive WHERE store <> 'none' AND status = 'baseline' GROUP BY kind");
const recBytes = ctx.db.rows("SELECT avg(length(domain) + length(kind) + length(url) + length(read_at) + length(status) + coalesce(length(sha256), 0) + length(prev_chain) + length(chain) + 40) AS b FROM vendor_archive")[0].b;
let chainsOk = 0;
for (const { domain } of ctx.db.rows('SELECT DISTINCT domain FROM vendor_archive')) if ((await verifyChain(ctx.db.rows(`SELECT * FROM vendor_archive WHERE domain = '${domain.replace(/'/g, "''")}' ORDER BY id`))).ok) chainsOk += 1;
const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const summary = {
  vendors: picked.length,
  discover: count(log.discover, (d) => d.status),
  pages_found: log.pass1.length,
  pages_found_by_kind: count(log.pass1, (p) => p.kind),
  pass1: count(log.pass1, (p) => p.status),
  pass2: count(log.pass2, (p) => p.status),
  pass2_events_shown: log.pass2.flatMap((p) => p.events).filter((e) => e.shown).length,
  wayback: { pages: log.wayback.length, with_snapshot: log.wayback.filter((w) => w.snapshot).length, read: log.wayback.filter((w) => w.events).length, differs: log.wayback.filter((w) => w.events && !w.same).length, events: count(log.wayback.flatMap((w) => w.events || []), (e) => `${e.type}/${e.confidence}`) },
  cpu_ms: { pages: cpu.length, median: q(0.5), p90: q(0.9), max: q(1) },
  stored_baseline: sizes,
  record_bytes: Math.round(recBytes),
  chains_ok: chainsOk,
  pass1_minutes: Math.round(pass1Ms / 600) / 100,
};
writeFileSync(OUT, JSON.stringify({ summary, noise, cpu_top: cpu.slice(-8), ...log }, null, 1));
console.log(JSON.stringify(summary, null, 1));
