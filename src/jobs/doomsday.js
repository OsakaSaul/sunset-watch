// Row 6064: the weekly refresh behind the Doomsday Check. The well-known vendors (src/lib/doomsday-domains.js) are looked
// up in turn, the stalest first, so their result pages are ready (and indexable when they carry a sourced sign) before
// anyone asks. One lookup a run, at most every 30 minutes, inside DOOMSDAY_WEEKLY_MAX lookups in any 7 days (its own
// budget, apart from the projects' VENDOR_RISK_WEEKLY_MAX). 0 turns it off.
import { WELL_KNOWN_LIST } from '../lib/doomsday-domains.js';
import { vendorRiskLimits } from '../lib/vendor-risk.js';
import { minusHours, nowIso, plusMinutes } from '../lib/time.js';
import { lookupAndStore } from './vendor-risk.js';

export const EVERY_MINUTES = 30;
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
    const used = Number(await ctx.db.prepare("SELECT count(*) AS n FROM vendor_risk_calls WHERE source = 'doomsday_weekly' AND created_at > ?").bind(minusHours(ctx, 7 * 24)).first('n')) || 0;
    if (used >= weeklyMax(ctx.env)) return { state, budget: 'spent' };
    const domain = await nextDomain(ctx);
    if (!domain) return { state, idle: true };
    const r = await lookupAndStore(ctx, { domain, name: domain }, 'doomsday_weekly');
    return { state, looked_up: domain, tier: r.tier, error: r.got?.error || undefined };
  },
};
