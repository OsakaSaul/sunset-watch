// Row 6055: a forced run of the vendor page watch over real vendor sites, against a local copy of the database schema
// (node:sqlite, tests/helpers/d1.js). Nothing is written to the live database. Pass 1 finds each vendor's pages and reads
// the baseline; pass 2 runs as if a week had passed (each page read a second time: unchanged, changed or skipped).
// Lines that already carry a flag word in the baseline are listed too (a first read is never a sign on its own).
//   node scripts/vendor-pages-run.mjs [--vendors stripe.com,twilio.com] [--out file.json]
import { writeFileSync } from 'node:fs';
import { createD1 } from '../tests/helpers/d1.js';
import { REGISTRY } from '../src/generated/registry.js';
import { discoverSite, checkPage, nextStep } from '../src/jobs/vendor-pages.js';
import { graveyardVendors, gunzipText, flagsOf, datesIn, inWindow } from '../src/lib/vendor-pages.js';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const PROJECT_VENDORS = ['stripe.com', 'twilio.com', 'sendgrid.com', 'mailgun.com', 'postmarkapp.com', 'algolia.com', 'auth0.com', 'supabase.com', 'cloudinary.com', 'mapbox.com', 'plaid.com', 'launchdarkly.com'];
const grave = graveyardVendors(REGISTRY).slice(0, 8);
const list = arg('--vendors') ? arg('--vendors').split(',').map((d) => ({ domain: d, name: d, source: 'project' }))
  : [...PROJECT_VENDORS.map((d) => ({ domain: d, name: d, source: 'project' })), ...grave.map((g) => ({ domain: g.domain, name: g.name, source: 'graveyard', url: g.url, kind: g.kind }))];

let now = Date.now();
const ctx = { db: createD1(), env: { VENDOR_PAGES: '1' }, fetch: (u, i) => fetch(u, i), now: () => now, registry: REGISTRY };
const iso = () => new Date(now).toISOString();
for (const v of list) {
  await ctx.db.prepare('INSERT INTO vendor_sites (domain, name, source, seen_at) VALUES (?, ?, ?, ?)').bind(v.domain, v.name, v.source, iso()).run();
  if (v.url) await ctx.db.prepare("INSERT INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES (?, ?, ?, 'graveyard source', ?)").bind(v.domain, v.kind, v.url, iso()).run();
}
const log = { discover: [], pass1: [], pass2: [] };
const state = () => ({ synced_at: iso() });
const t0 = Date.now();
for (let s = await nextStep(ctx, state()); s; s = await nextStep(ctx, state())) {
  if (s.kind === 'discover') { const d = await discoverSite(ctx, s.site); log.discover.push({ domain: d.domain, status: d.status, found: d.found }); console.log('discover', d.domain, d.status, Object.keys(d.found).join(',')); continue; }
  const r = await checkPage(ctx, s.page); log.pass1.push({ domain: s.page.domain, ...r }); console.log('pass1', s.page.domain, r.kind, r.status);
}
now += 8 * 86400000;
await ctx.db.prepare('UPDATE vendor_sites SET seen_at = ?').bind(iso()).run();
for (let s = await nextStep(ctx, state()); s; s = await nextStep(ctx, state())) {
  if (s.kind !== 'page') break;
  const r = await checkPage(ctx, s.page); log.pass2.push({ domain: s.page.domain, ...r }); console.log('pass2', s.page.domain, r.kind, r.status, r.sign ? r.sign.text : '');
}
// flag lines present in what was read (the baseline): what a later change would be judged against
const today = new Date(now).toISOString().slice(0, 10);
const present = [];
for (const p of ctx.db.rows("SELECT domain, kind, url, text_gz FROM vendor_pages WHERE text_gz IS NOT NULL")) {
  const lines = (await gunzipText(p.text_gz)).split('\n');
  const hits = lines.filter((l) => flagsOf(l).filter((f) => f !== 'removed').length && datesIn(l).some((d) => inWindow(d, today))).slice(0, 2);
  for (const l of hits) present.push({ domain: p.domain, kind: p.kind, url: p.url, flags: flagsOf(l), line: l.slice(0, 220) });
}
const all = [...log.pass1, ...log.pass2];
const count = (arr, f) => arr.filter(f).length;
const summary = {
  vendors: list.length, seconds: Math.round((Date.now() - t0) / 1000),
  discover: { ok: count(log.discover, (d) => d.status === 'ok'), skipped: log.discover.filter((d) => d.status !== 'ok').map((d) => `${d.domain} ${d.status}`) },
  pages: ctx.db.rows('SELECT count(*) AS n FROM vendor_pages')[0].n,
  pass1: { fetched: count(log.pass1, (r) => r.status === 'baseline'), skipped: count(log.pass1, (r) => r.status.startsWith('skipped') || r.status === 'error') },
  pass2: { fetched: count(log.pass2, (r) => ['unchanged', 'changed'].includes(r.status)), unchanged: count(log.pass2, (r) => r.status === 'unchanged'), changed: count(log.pass2, (r) => r.status === 'changed'), skipped: count(log.pass2, (r) => r.status.startsWith('skipped') || r.status === 'error') },
  skip_reasons: Object.fromEntries(Object.entries(all.filter((r) => r.status.startsWith('skipped') || r.status === 'error').reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {}))),
  changes: ctx.db.rows('SELECT domain, kind, url, added_count, removed_count, meaningful, sign_text, snippet FROM vendor_page_changes'),
  proposals: ctx.db.rows('SELECT domain, sign_text, snippet FROM graveyard_proposals'),
  flag_lines_with_dates_now: present,
};
console.log(JSON.stringify(summary, null, 2));
if (arg('--out')) writeFileSync(arg('--out'), JSON.stringify({ summary, log }, null, 2));
