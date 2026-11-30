// Writing a services row. One statement, so the sync job can put many in a single db.batch().
export const SERVICE_COLUMNS = ['id', 'name', 'status', 'date', 'summary', 'source_url', 'source_read_on', 'quote', 'replacement_state', 'replacement_url', 'replacement_note', 'unverified_note', 'has_page', 'registry_rev', 'updated_at'];

export function upsertServiceStatement(ctx, row) {
  const cols = SERVICE_COLUMNS.join(', ');
  const marks = SERVICE_COLUMNS.map(() => '?').join(', ');
  const updates = SERVICE_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
  return ctx.db.prepare(`INSERT INTO services (${cols}) VALUES (${marks}) ON CONFLICT(id) DO UPDATE SET ${updates}`).bind(...SERVICE_COLUMNS.map((c) => row[c]));
}
