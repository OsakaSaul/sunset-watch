// Row 6259: a local run of the price history over real pricing pages. Nothing is written to any database.
//   part 1  60 vendors from the archive list: the pricing page found from the home page (robots.txt obeyed), read twice
//           now, and two Wayback Machine copies from about 90 days ago, a few days apart. The four readings go through
//           priceHistory as the job would see them: changes, review items and pending ones are listed for a hand check.
//   part 2  10 price and plan changes known from the vendors' own announcements: two archived copies before the date and
//           two after. A hit is a shown change of the right kind; a miss is none.
//   node scripts/price-history-run.mjs [--n 60] [--out file.json] [--only known|vendors]
import { writeFileSync } from 'node:fs';
import { VENDOR_ARCHIVE_LIST } from '../src/generated/vendor-archive-list.js';
import { mainText, discoverPages, robotsRules, robotsAllows, UA } from '../src/lib/vendor-pages.js';
import { normalise } from '../src/lib/vendor-archive.js';
import { priceHistory, priceSnapshot } from '../src/lib/price-history.js';
import { KNOWN } from '../src/lib/price-history-known.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('--n', 60));
const OUT = arg('--out', 'price-history-run.json');
const ONLY = arg('--only', '');
const GAP = Number(arg('--gap', 6)) * 1000;   // seconds between archive requests
const NO_WAYBACK = process.argv.includes('--no-wayback');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (url, timeout = 25000) => {
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/json' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    return { status: r.status, url: r.url, text: r.status === 200 ? (await r.text()).slice(0, 600 * 1024) : '' };
  } catch (e) { return { status: 0, error: String(e.message || e) }; }
};
// the Wayback Machine asks robots to go slowly: one request every 6 seconds, and one wait of a minute on a 429
let lastArchive = 0;
async function archiveGet(url, timeout = 40000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const wait = lastArchive + GAP - Date.now();
    if (wait > 0) await sleep(wait);
    lastArchive = Date.now();
    const r = await get(url, timeout);
    if (r.status !== 429) return r;
    console.log('archive 429: waiting five minutes');
    await sleep(300000);
  }
  return { status: 429 };
}
const textOf = (html) => { const t = normalise(mainText(html).text); return t.length >= 200 ? t : null; };
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

// two archived copies of a URL inside [from, to] at least `gap` days apart (different captures) -> [{ ts, text }]
async function wayback(url, from, to, gap = 2) {
  const cdx = await archiveGet(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&from=${from}&to=${to}&output=json&filter=statuscode:200&fl=timestamp&limit=200`);
  let ts = [];
  try { ts = JSON.parse(cdx.text || '[]').slice(1).map((r) => r[0]); } catch { /* none */ }
  if (ts.length < 2) return { copies: [], note: `${ts.length} archived copies in the window` };
  const day = (t) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8)) / 86400000;
  // the last copy in the window, and the latest one at least `gap` days before it
  const b = ts[ts.length - 1];
  const a = [...ts].reverse().find((t) => day(b) - day(t) >= gap) || ts[0];
  const out = [];
  for (const t of [a, b]) {
    const r = await archiveGet(`https://web.archive.org/web/${t}id_/${url}`);
    out.push({ ts: t, text: r.status === 200 ? textOf(r.text) : null, status: r.status });
  }
  return { copies: out };
}
const iso = (t) => `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10) || '00'}:${t.slice(10, 12) || '00'}:00Z`;
const priceLines = (readings) => readings.map((r) => ({ read_at: r.read_at, lines: r.text ? r.text.split('\n').filter((l) => /[$€£¥]\s?\d|\bfree\b/i.test(l)).slice(0, 80) : null }));
const summary = (h) => ({ changes: h.changes.map((c) => ({ type: c.type, text: c.text, before: c.before.date, after: c.after.date })), review: h.review.map((c) => ({ type: c.type, text: c.text, reason: c.reason })), pending: h.pending.map((c) => c.text), states: h.states });

const log = { started: new Date().toISOString(), vendors: [], known: [] };

if (ONLY !== 'known') {
  const half = Math.floor(N / 2);
  const picked = VENDOR_ARCHIVE_LIST.slice(0, half);
  const rest = VENDOR_ARCHIVE_LIST.slice(half);
  for (let i = 0; picked.length < N && i < rest.length; i += Math.max(1, Math.floor(rest.length / (N - half)))) picked.push(rest[i]);
  const now = new Date();
  const from = ymd(new Date(now - 120 * 86400000)), to = ymd(new Date(now - 75 * 86400000));
  for (const [domain] of picked) {
    const v = { domain };
    log.vendors.push(v);
    const home = await get(`https://${domain}/`);
    const robots = await get(`https://${domain}/robots.txt`, 15000);
    const rules = robots.status === 200 ? robotsRules(robots.text) : robotsRules('');
    let url = home.status === 200 ? discoverPages(home.text, home.url || `https://${domain}/`, domain).pricing : null;
    if (!url) { v.result = 'no pricing page found from the home page'; console.log(domain, v.result); continue; }
    v.url = url;
    if (!robotsAllows(rules, url)) { v.result = 'robots.txt asks robots not to read it'; console.log(domain, v.result); continue; }
    const l1 = await get(url); await sleep(3000); const l2 = await get(url);
    const live = [l1, l2].map((r) => (r.status === 200 ? textOf(r.text) : null));
    if (NO_WAYBACK) { await sleep(60000 / 6); live.push(textOf((await get(url)).text || '')); }
    if (!live[0]) { v.result = `live page not readable (${l1.status}${l1.status === 200 ? ', needs JavaScript' : ''})`; console.log(domain, v.result); continue; }
    const wb = NO_WAYBACK ? { copies: [] } : await wayback(url, from, to);
    const readings = [
      ...wb.copies.map((c, i) => ({ id: i + 1, read_at: iso(c.ts), url, text: c.text })),
      { id: 3, read_at: now.toISOString(), url, text: live[0] },
      { id: 4, read_at: new Date(+now + 7 * 86400000).toISOString(), url, text: live[1] },
      ...(NO_WAYBACK ? [{ id: 5, read_at: new Date(+now + 14 * 86400000).toISOString(), url, text: live[2] }] : []),
    ];
    const snap = priceSnapshot(live[0]);
    v.plans_now = Object.keys(snap.plans).length;
    v.currency = snap.currency;
    v.free_now = snap.free;
    v.wayback = wb.copies.map((c) => ({ ts: c.ts, readable: Boolean(c.text) })).concat(wb.note ? [{ note: wb.note }] : []);
    v.history = summary(priceHistory(readings));
    v.readings = priceLines(readings);
    v.result = v.history.changes.length ? 'changes' : v.history.review.length ? 'review only' : 'no change';
    console.log(domain, v.result, v.plans_now, 'plans', JSON.stringify(v.history.changes.map((c) => c.text)), JSON.stringify(v.history.review.map((c) => `${c.text} [${c.reason}]`)));
  }
}

// The ten announced changes: src/lib/price-history-known.js (row 6569; the Worker job runs the same list).
if (ONLY !== 'vendors') {
  for (const k of KNOWN) {
    const b = await wayback(k.url, k.before[0], k.before[1]);
    const a = await wayback(k.url, k.after[0], k.after[1]);
    const readings = [...b.copies, ...a.copies].map((c, i) => ({ id: i + 1, read_at: iso(c.ts), url: k.url, text: c.text }));
    const h = priceHistory(readings);
    const types = h.changes.map((c) => c.type);
    const res = { ...k, copies: [...b.copies, ...a.copies].map((c) => ({ ts: c.ts, readable: Boolean(c.text) })), notes: [b.note, a.note].filter(Boolean), history: summary(h), readings: priceLines(readings) };
    res.result = readings.filter((r) => r.text).length < 4 ? 'not readable' : types.some((t) => k.expect.includes(t)) ? 'hit' : 'miss';
    log.known.push(res);
    console.log('KNOWN', k.name, res.result, JSON.stringify(res.history.changes.map((c) => c.text)), JSON.stringify(res.history.review.map((c) => `${c.text} [${c.reason}]`)), res.notes.join('; '));
  }
}
log.finished = new Date().toISOString();
writeFileSync(OUT, JSON.stringify(log, null, 2));
console.log('written', OUT);
