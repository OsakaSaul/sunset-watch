// GET /api/rechecks: the date and result of the last monthly source check of each service, for the service pages.
// Nothing about any person. Never cached, because it changes once a month and a stale answer would mislead.
import { json } from '../lib/http.js';
export async function rechecks(ctx) {
  const rows = (await ctx.db.prepare('SELECT service_id, result, checked_at FROM source_checks WHERE id IN (SELECT max(id) FROM source_checks GROUP BY service_id)').all()).results;
  const checks = {};
  for (const r of rows) checks[r.service_id] = { result: r.result, checked_at: r.checked_at };
  return json({ checks });
}
