// Row 6064: the weekly refresh behind the Doomsday Check. The well-known vendors (src/lib/doomsday-domains.js) are looked
// up in turn, the stalest first, so their result pages are ready (and indexable when they carry a sourced sign) before
// anyone asks. Row 6151: up to PER_RUN companies a run, every 10 minutes, inside DOOMSDAY_WEEKLY_MAX lookups in any 7 days (its own
// budget, apart from the projects' VENDOR_RISK_WEEKLY_MAX). 0 turns it off.
// Row 6151: queued lookups first (a live check that hit the free daily cap), then the EXAMPLES (the first 40 of the status
// seed, shown as "Closest to midnight") until each has all four parts answered: records, status page and its own pages.
// Up to PER_RUN companies a run, every 10 minutes, inside the same weekly budget.
import { WELL_KNOWN_LIST } from '../lib/doomsday-domains.js';
import { vendorRiskLimits } from '../lib/vendor-risk.js';
import { minusHours, nowIso, plusMinutes } from '../lib/time.js';
import { PAGE_DAYS } from '../lib/vendor-pages.js';
import { readStatus, storeStatus, statusReadsOn, pageReadsOn, STATUS_HOURS } from '../lib/doomsday-findings.js';
import { lookupAndStore } from './vendor-risk.js';
import { discoverSite, checkPage } from './vendor-pages.js';
import { SEED } from './doomsday-status.js';

export const EVERY_MINUTES = 10;
export const PER_RUN = 3;
export const EXAMPLES = SEED.slice(0, 40);

// A company's own pages, read now: its site joins the weekly page reads, its home page is read for links when not read
// this week, then each page not read this week (a first read sets the baseline later changes are compared with).
export async function readPagesNow(ctx, domain, name = domain) {
  const iso = nowIso(ctx);
  await ctx.db.prepare("INSERT INTO vendor_sites (domain, name, source, seen_at) VALUES (?, ?, 'doomsday', ?) ON CONFLICT(domain) DO UPDATE SET seen_at = excluded.seen_at").bind(domain, name, iso).run();
  const week = minusHours(ctx, PAGE_DAYS * 24);
  const site = await ctx.db.prepare('SELECT * FROM vendor_sites WHERE domain = ?').bind(domain).first();
  if (!site.discovered_at || site.discovered_at < week || site.discover_status === 'reading') await discoverSite(ctx, site);
  const due = (await ctx.db.prepare('SELECT * FROM vendor_pages WHERE domain = ? AND (checked_at IS NULL OR checked_at < ?) LIMIT 4').bind(domain, week).all()).results;
  await Promise.all(due.map((pg) => checkPage(ctx, pg).catch(() => null)));
}

// What is missing for one company. -> { records, status, pages } (true = needs doing)
async function missing(ctx, domain) {
  const lim = vendorRiskLimits(ctx.env);
  const row = await ctx.db.prepare('SELECT checked_at, error FROM vendor_risk WHERE domain = ?').bind(domain).first();
  const st = await ctx.db.prepare('SELECT checked_at FROM doomsday_status WHERE domain = ?').bind(domain).first();
  const site = await ctx.db.prepare('SELECT discovered_at, discover_status FROM vendor_sites WHERE domain = ?').bind(domain).first();
  return {
    records: !row || row.error === 'queued' || row.checked_at < minusHours(ctx, lim.days * 24) || Boolean(row.error && row.error !== 'company not identified'),
    status: statusReadsOn(ctx.env) && (!st || st.checked_at < minusHours(ctx, STATUS_HOURS)),
    pages: pageReadsOn(ctx.env) && (!site || !site.discovered_at || site.discovered_at < minusHours(ctx, PAGE_DAYS * 24) || site.discover_status === 'reading'),
  };
}

// The next companies to complete: queued ones first, then the examples with any part missing.
// records = false when the weekly budget is spent: then only a missing status or pages part counts.
export async function nextToComplete(ctx, n = PER_RUN, records = true) {
  const queued = records ? (await ctx.db.prepare("SELECT domain FROM vendor_risk WHERE error = 'queued' ORDER BY checked_at LIMIT ?").bind(n).all()).results.map((r) => r.domain) : [];
  const out = [...queued];
  for (const d of EXAMPLES) {
    if (out.length >= n) break;
    if (out.includes(d)) continue;
    const m = await missing(ctx, d);
    if ((records && m.records) || m.status || m.pages) out.push(d);
  }
  return out;
}
export const dailyMax = (env = {}) => { const n = Math.floor(Number(env.DOOMSDAY_DAILY_MAX)); return Number.isFinite(n) && n >= 0 ? n : 150; };   // row 6207, as doomsdayLimits (row 6218: 150)
export const dailyCredits = (env = {}) => { const n = Math.floor(Number(env.DOOMSDAY_DAILY_CREDITS)); return Number.isFinite(n) && n >= 0 ? n : 1000; };   // row 6218
export const weeklyMax = (env = {}) => { const n = Math.floor(Number(env.DOOMSDAY_WEEKLY_MAX)); return Number.isFinite(n) && n >= 0 ? n : 100; };

// The next well-known domain to look up: never looked up first (in list order), then the oldest; none fresher than a week.
export async function nextDomain(ctx) {
  const lim = vendorRiskLimits(ctx.env);
  const rows = new Map((await ctx.db.prepare('SELECT domain, checked_at FROM vendor_risk').all()).results.map((r) => [r.domain, r.checked_at]));
  const stale = minusHours(ctx, lim.days * 24);
  const never = WELL_KNOWN_LIST.find((d) => !rows.has(d));
  if (never) return never;
  const old = WELL_KNOWN_LIST.filter((d) => rows.get(d) < stale).sort((a, b) => String(rows.get(a)).localeCompare(String(rows.get(b))));
  return old[0] || null;
}

export const doomsdayJob = {
  name: 'doomsday-refresh',
  schedule(ctx) { return plusMinutes(ctx, EVERY_MINUTES); },
  async due(ctx, row) { return weeklyMax(ctx.env) > 0 && Boolean(ctx.env.FOXAPIS_INTERNAL_KEY) && Boolean(row.next_due_at) && row.next_due_at <= nowIso(ctx); },
  async run(ctx, row) {
    const state = row ? JSON.parse(row.state_json || '{}') : {};
    const usedOf = async () => Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_risk_calls WHERE source = 'doomsday_weekly' AND created_at > ?").bind(minusHours(ctx, 7 * 24)).first('n')) || 0;
    // Row 6207: a visitor's queued lookup may also use what is left of the page's own daily budget (DOOMSDAY_DAILY_MAX,
    // source 'doomsday', the same cap src/api/doomsday.js spends from). The weekly refresh keeps its own budget full, so
    // queued lookups waited days for a free weekly slot. No new spend: both caps stay as they are.
    const dailyLeft = async () => {   // row 6218: the page's lookups and its credits (about $1 a day), whichever runs out first
      const d = await ctx.db.prepare("SELECT count(*) AS n, coalesce(sum(credits), 0) AS c FROM vendor_risk_calls WHERE source = 'doomsday' AND created_at > ?").bind(minusHours(ctx, 24)).first();
      return (Number(d?.c) || 0) + 10 > dailyCredits(ctx.env) ? 0 : dailyMax(ctx.env) - (Number(d?.n) || 0);
    };
    const queuedNow = new Set((await ctx.db.prepare("SELECT domain FROM vendor_risk WHERE error = 'queued' ORDER BY checked_at LIMIT ?").bind(PER_RUN).all()).results.map((r) => r.domain));
    const list = (await usedOf()) < weeklyMax(ctx.env) ? await nextToComplete(ctx, PER_RUN, true) : [...queuedNow, ...(await nextToComplete(ctx, PER_RUN, false))];
    const done = [];
    for (const domain of [...new Set(list)].slice(0, PER_RUN)) {
      const m = await missing(ctx, domain);
      if (m.status) await storeStatus(ctx, await readStatus(ctx, domain), nowIso(ctx)).catch(() => {});
      if (m.pages) await readPagesNow(ctx, domain).catch(() => {});
      if (m.records && (await usedOf()) < weeklyMax(ctx.env)) await lookupAndStore(ctx, { domain, name: domain }, 'doomsday_weekly');
      else if (m.records && queuedNow.has(domain) && (await dailyLeft()) > 0) await lookupAndStore(ctx, { domain, name: domain }, 'doomsday');
      done.push(domain);
    }
    if (done.length) return { state, completed: done };
    if ((await usedOf()) >= weeklyMax(ctx.env)) return { state, budget: 'spent' };
    const domain = await nextDomain(ctx);
    if (!domain) return { state, idle: true };
    const r = await lookupAndStore(ctx, { domain, name: domain }, 'doomsday_weekly');
    return { state, looked_up: domain, tier: r.tier, error: r.got?.error || undefined };
  },
};
