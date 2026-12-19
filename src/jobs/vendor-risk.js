// Row 5930: vendor-risk: one vendor domain a tick, the one looked up longest ago, once it is VENDOR_RISK_DAYS old (see
// src/lib/vendor-risk.js). Only vendors of WATCHED projects of confirmed accounts are looked up. Every call is logged in
// vendor_risk_calls; at most VENDOR_RISK_WEEKLY_MAX calls in any 7 days. When a vendor's count of warning signs goes up, each
// watched project that uses it gets an 'early_warning' change, which the weekly-at-most project digest carries.
import { lookupVendor, riseOf, vendorRiskLimits, vendorsOfResult } from '../lib/vendor-risk.js';
import { minusHours, nowIso } from '../lib/time.js';

async function watchedProjects(ctx) {
  return (await ctx.db.prepare("SELECT p.id, p.subscriber_id, p.name, p.kind, p.result_json FROM projects p JOIN subscribers s ON s.id = p.subscriber_id AND s.status = 'confirmed' WHERE p.watched = 1 AND p.result_json IS NOT NULL ORDER BY p.id LIMIT 500").all()).results;
}

// -> { vendor, projects } for the vendor most overdue, or null
async function nextDue(ctx) {
  const lim = vendorRiskLimits(ctx.env);
  if (!ctx.env.FOXAPIS_INTERNAL_KEY) return null;
  const used = await ctx.db.prepare('SELECT count(*) AS n FROM vendor_risk_calls WHERE created_at > ?').bind(minusHours(ctx, 7 * 24)).first();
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

export const vendorRiskJob = {
  name: 'vendor-risk',
  async due(ctx) { return Boolean(await nextDue(ctx)); },
  async run(ctx) {
    const pick = await nextDue(ctx);
    if (!pick) return { done: true };
    const { vendor, projects } = pick;
    const iso = nowIso(ctx);
    const prev = await ctx.db.prepare('SELECT * FROM vendor_risk WHERE domain = ?').bind(vendor.domain).first();
    const got = await lookupVendor(ctx, vendor);
    const stmts = [ctx.db.prepare('INSERT INTO vendor_risk_calls (domain, http, credits, created_at) VALUES (?, ?, ?, ?)').bind(vendor.domain, got.http || 0, got.credits || 0, iso)];
    if (got.error) {
      // Not checked is never news: the stored result stays, the error is noted, and the vendor waits its turn again.
      stmts.push(ctx.db.prepare('INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES (?, ?, ?, ?) ON CONFLICT(domain) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error').bind(vendor.domain, vendor.name, iso, got.error));
      await ctx.db.batch(stmts);
      return { checked: 1, failed: true };
    }
    const rise = riseOf(prev, got);
    stmts.push(ctx.db.prepare('INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(domain) DO UPDATE SET name = excluded.name, warning_signs = excluded.warning_signs, checks_run = excluded.checks_run, summary = excluded.summary, signals_json = excluded.signals_json, checked_at = excluded.checked_at, error = NULL')
      .bind(vendor.domain, vendor.name, got.warning_signs, got.checks_run, got.summary, JSON.stringify(got.signals), iso));
    if (rise) {
      for (const p of projects) {
        const change = { type: 'early_warning', key: `vendor:${vendor.domain}`, what: vendor.name, domain: vendor.domain, via: p.via, from: rise.from, to: rise.to, signals: rise.signals };
        stmts.push(ctx.db.prepare('INSERT INTO project_changes (project_id, subscriber_id, change_json, created_at) VALUES (?, ?, ?, ?)').bind(p.id, p.subscriber_id, JSON.stringify({ project: p.name, kind: p.kind, changes: [change] }), iso));
      }
    }
    await ctx.db.batch(stmts);
    return { checked: 1, warned: rise ? projects.length : 0 };
  },
};
