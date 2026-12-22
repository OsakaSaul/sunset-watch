// Row 6259: after each reading of a vendor's pricing page (src/jobs/vendor-pages.js), the page's dated price history is
// rebuilt from the archive (row 6222) and what it confirms is recorded once:
//   a change two readings agree on, before and after  -> vendor_archive_events, shown, with both dates and the page link
//   anything unsure                                    -> vendor_archive_events type price_review, not shown, with the reason
// and every watched project that uses the vendor gets the change in its next alert email (project_changes, the same
// digest as every other change). No page is fetched here: the texts are the archive's own.
import { gunzipText } from '../lib/vendor-pages.js';
import { priceHistory, REVIEW_TYPE } from '../lib/price-history.js';

export const HISTORY_READINGS = 20;   // the newest readings of one pricing page that are compared (about 20 weeks)

/** The readings of one pricing page, oldest first, each with its text when the archive has it. */
export async function pricingReadings(ctx, domain, url, max = HISTORY_READINGS) {
  const rows = (await ctx.db.prepare("SELECT id, read_at, url, status, sha256, store, text_gz FROM vendor_archive WHERE domain = ? AND kind = 'pricing' AND url = ? ORDER BY id DESC LIMIT ?").bind(domain, url, max).all()).results.reverse();
  // an unchanged reading keeps no text: it is the text of the reading with the same hash (the last change, or a version
  // the page flipped back to)
  const texts = new Map();
  for (const r of rows) if (r.store === 'full' && r.text_gz && r.sha256 && !texts.has(r.sha256)) texts.set(r.sha256, await gunzipText(r.text_gz));
  const missing = [...new Set(rows.filter((r) => r.sha256 && !texts.has(r.sha256)).map((r) => r.sha256))].slice(0, 20);
  if (missing.length) {
    const got = (await ctx.db.prepare(`SELECT sha256, text_gz FROM vendor_archive WHERE domain = ? AND kind = 'pricing' AND store = 'full' AND sha256 IN (${missing.map(() => '?').join(',')}) GROUP BY sha256`).bind(domain, ...missing).all()).results;
    for (const g of got) texts.set(g.sha256, await gunzipText(g.text_gz));
  }
  return rows.map((r) => ({ id: r.id, read_at: r.read_at, url: r.url, text: r.sha256 ? texts.get(r.sha256) || null : null }));
}

/** page: { domain, url } of a pricing page. -> { added: [changes recorded now], review: n } */
export async function recordPriceChanges(ctx, page, iso) {
  const readings = await pricingReadings(ctx, page.domain, page.url);
  const h = priceHistory(readings);
  const rows = [
    ...h.changes.map((c) => ({ type: c.type, confidence: 'high', shown: 1, date: c.after.date, ukey: `pc:${c.key}:${c.after.id}`, archive: c.after.confirmed_id, detail: c })),
    ...h.review.map((c) => ({ type: REVIEW_TYPE, confidence: 'low', shown: 0, date: c.after?.date || null, ukey: `pr:${c.key}:${c.after?.id || ''}`, archive: c.after?.id || readings[readings.length - 1]?.id, detail: c })),
  ].filter((r) => r.archive);
  if (!rows.length) return { added: [], review: 0 };
  // one statement for all of them; RETURNING gives only the rows that are new (a change is recorded once)
  const got = (await ctx.db.prepare(`INSERT OR IGNORE INTO vendor_archive_events (domain, kind, url, archive_id, type, confidence, shown, event_date, ukey, detail_json, created_at) VALUES ${rows.map(() => "(?, 'pricing', ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(', ')} RETURNING id, ukey`)
    .bind(...rows.flatMap((r) => [page.domain, page.url, r.archive, r.type, r.confidence, r.shown, r.date, r.ukey, JSON.stringify({ ...r.detail, v: 1 }), iso])).all()).results || [];
  const fresh = new Set(got.map((g) => g.ukey));
  const added = rows.filter((r) => r.shown && fresh.has(r.ukey)).map((r) => r.detail);
  if (added.length) await alertWatchers(ctx, page.domain, added, iso);
  return { added, review: rows.filter((r) => !r.shown).length };
}

/** Watched projects that use the vendor: the company itself, a tool added by hand with its website, a website project
 * that loads it. One change line each in the next alert email. */
export async function alertWatchers(ctx, domain, changes, iso) {
  const like = (s) => `%${s.replace(/[%_]/g, '')}%`;
  const projects = (await ctx.db.prepare(`SELECT id, subscriber_id, name, kind FROM projects WHERE watched = 1 AND (
      (kind = 'vendor' AND target = ?) OR inputs_json LIKE ? OR (kind = 'site' AND result_json LIKE ?)) LIMIT 500`)
    .bind(domain, like(`"website":"${domain}"`), like(`"domain":"${domain}"`)).all()).results;
  if (!projects.length) return 0;
  const lines = changes.map((c) => ({ type: 'price', key: `price:${domain}:${c.key}`, what: domain, text: c.text, url: c.url, before: c.before?.date || '', after: c.after?.date || '', confirmed: c.after?.confirmed || '' }));
  await ctx.db.batch(projects.map((p) => ctx.db.prepare('INSERT INTO project_changes (project_id, subscriber_id, change_json, created_at) VALUES (?, ?, ?, ?)').bind(p.id, p.subscriber_id, JSON.stringify({ project: p.name, kind: p.kind, changes: lines }), iso)));
  return projects.length;
}
