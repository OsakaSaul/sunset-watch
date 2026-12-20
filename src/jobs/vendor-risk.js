// Row 5930: vendor-risk: one vendor domain a tick, the one looked up longest ago, once it is VENDOR_RISK_DAYS old (see
// src/lib/vendor-risk.js). Only vendors of WATCHED projects of confirmed accounts are looked up. Every call is logged in
// vendor_risk_calls; at most VENDOR_RISK_WEEKLY_MAX calls in any 7 days.
// Row 6047: each lookup also reads the domain's registration end and stores the vendor's tier (healthy, watch, at risk).
// The owner of every watched project that uses the vendor gets ONE email when the vendor MOVES into "at risk" (not while it
// stays there, and nothing for a rise inside watch): the 'vendor_at_risk' outbox row, with one link to each project.
// Rises no longer go into the weekly digest.
import { domainExpiry, healthOf, lookupVendor, replacementFor, replacementOptions, tierOf, vendorRiskLimits, vendorsOfResult } from '../lib/vendor-risk.js';
import { pageSignOf } from '../lib/vendor-pages.js';
import { minusHours, nowIso } from '../lib/time.js';
import { queueStatement } from '../lib/outbox.js';

export async function watchedProjects(ctx) {
  return (await ctx.db.prepare("SELECT p.id, p.subscriber_id, s.email, p.name, p.kind, p.result_json FROM projects p JOIN subscribers s ON s.id = p.subscriber_id AND s.status = 'confirmed' WHERE p.watched = 1 AND p.result_json IS NOT NULL ORDER BY p.id LIMIT 500").all()).results;
}

// -> { vendor, projects } for the vendor most overdue, or null
async function nextDue(ctx) {
  const lim = vendorRiskLimits(ctx.env);
  if (!ctx.env.FOXAPIS_INTERNAL_KEY) return null;
  // row 6064: the Doomsday Check's lookups have budgets of their own (src/api/doomsday.js, src/jobs/doomsday.js)
  const used = await ctx.db.prepare("SELECT count(*) AS n FROM vendor_risk_calls WHERE created_at > ? AND source NOT IN ('doomsday', 'doomsday_weekly')").bind(minusHours(ctx, 7 * 24)).first();
  if ((used?.n || 0) >= lim.weeklyMax) return null;
  const byDomain = new Map();
  for (const p of await watchedProjects(ctx)) {
    let result = null;
    try { result = JSON.parse(p.result_json); } catch { continue; }
    for (const v of vendorsOfResult(result, lim.perProject, ctx.registry)) {
      const e = byDomain.get(v.domain) || { vendor: v, projects: [] };
      e.projects.push({ ...p, via: v.via });
      byDomain.set(v.domain, e);
    }
  }
  if (!byDomain.size) return null;
  const domains = [...byDomain.keys()];
  const rows = (await ctx.db.prepare(`SELECT domain, checked_at FROM vendor_risk WHERE domain IN (${domains.map(() => '?').join(',')})`).bind(...domains).all()).results;
  const checked = new Map(rows.map((r) => [r.domain, r.checked_at]));
  const cutoff = minusHours(ctx, lim.days * 24);
  const due = domains.filter((d) => !checked.get(d) || checked.get(d) < cutoff).sort((a, b) => String(checked.get(a) || '').localeCompare(String(checked.get(b) || '')) || a.localeCompare(b));
  return due.length ? byDomain.get(due[0]) : null;
}

// One lookup of one vendor, stored. Shared by the weekly job and the MCP tool (source 'job' or 'mcp').
// -> { got, prevTier, tier, row } (row = the stored row after the lookup)
export async function lookupAndStore(ctx, vendor, source = 'job') {
  const iso = nowIso(ctx);
  const today = iso.slice(0, 10);
  const prev = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(vendor.domain).first();
  const pageSign = await pageSignOf(ctx, vendor.domain);   // row 6055: the vendor's own pages count as one more sign
  const prevTier = prev ? (prev.tier || tierOf(prev, today, pageSign)) : null;
  const got = await lookupVendor(ctx, vendor);
  const stmts = [ctx.db.prepare('INSERT INTO vendor_risk_calls (domain, http, credits, created_at, source) VALUES (?, ?, ?, ?, ?)').bind(vendor.domain, got.http || 0, got.credits || 0, iso, source)];
  if (got.error) {
    // Not checked is never news: the stored result stays, the error is noted, and the vendor waits its turn again.
    stmts.push(ctx.db.prepare('INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES (?, ?, ?, ?) ON CONFLICT(domain) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error').bind(vendor.domain, vendor.name, iso, got.error));
    await ctx.db.batch(stmts);
    return { got, prevTier, tier: prevTier || 'unknown', row: await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(vendor.domain).first() };
  }
  const expires = await domainExpiry(ctx, vendor.domain);
  const tier = tierOf({ warning_signs: got.warning_signs, domain_expires: expires }, today, pageSign);
  stmts.push(ctx.db.prepare('INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, error, domain_expires, tier) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?) ON CONFLICT(domain) DO UPDATE SET name = excluded.name, warning_signs = excluded.warning_signs, checks_run = excluded.checks_run, summary = excluded.summary, signals_json = excluded.signals_json, checked_at = excluded.checked_at, error = NULL, domain_expires = excluded.domain_expires, tier = excluded.tier')
    .bind(vendor.domain, vendor.name, got.warning_signs, got.checks_run, got.summary, JSON.stringify(got.signals), iso, expires, tier));
  await ctx.db.batch(stmts);
  return { got, prevTier, tier, row: await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(vendor.domain).first() };
}

// The email trigger, on its own for the tests: only a move INTO at risk.
export const movedToAtRisk = (prevTier, tier) => tier === 'at_risk' && prevTier !== 'at_risk';

// One 'vendor_at_risk' email per owner, listing that owner's watched projects that use the vendor. Shared with the page
// watch (src/jobs/vendor-pages.js), whose page sign can be what moves a vendor into "at risk". -> owners warned
export async function queueAtRisk(ctx, vendor, projects, row, today, pageSign = null) {
  const pages = pageSign ? { checked: 0, checked_on: null, sign: pageSign } : null;
  const health = healthOf(vendor, row, { today, replacement: replacementFor(vendor.domain, ctx.registry, await replacementOptions(ctx)), pages });
  const bySub = new Map();
  for (const p of projects) {
    const e = bySub.get(p.subscriber_id) || { email: p.email, projects: [] };
    e.projects.push({ id: p.id, name: p.name, via: p.via });
    bySub.set(p.subscriber_id, e);
  }
  const stmts = [...bySub].map(([sid, e]) => queueStatement(ctx, { subscriberId: sid, to: e.email, kind: 'vendor_at_risk', payload: { domain: vendor.domain, name: vendor.name, projects: e.projects.slice(0, 20), signals: health.signals, replacement: health.replacement } }));
  if (stmts.length) await ctx.db.batch(stmts);
  return bySub.size;
}

export const vendorRiskJob = {
  name: 'vendor-risk',
  async due(ctx) { return Boolean(await nextDue(ctx)); },
  async run(ctx) {
    const pick = await nextDue(ctx);
    if (!pick) return { done: true };
    const { vendor, projects } = pick;
    const { got, prevTier, tier, row } = await lookupAndStore(ctx, vendor, 'job');
    if (got.error) return { checked: 1, failed: true };
    if (!movedToAtRisk(prevTier, tier)) return { checked: 1, tier, warned: 0 };
    const warned = await queueAtRisk(ctx, vendor, projects, row, nowIso(ctx).slice(0, 10), await pageSignOf(ctx, vendor.domain));
    return { checked: 1, tier, warned };
  },
};
