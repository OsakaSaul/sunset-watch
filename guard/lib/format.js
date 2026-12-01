// Plain-text wording of a match, used by the MCP tool, `dead-api-guard check` and the hook report.
export function replacementLines(m) {
  const lines = [];
  const f = m.replacement.foxapis;
  if (f) {
    for (const e of f.endpoints) lines.push(`FoxAPIs ${e.method} ${e.path}${e.link ? `  ${e.link}` : ''}`);
    if (!f.verified) lines.push(`FoxAPIs mapping is NOT confirmed: ${f.note}`);
    if (f.comparison_link) lines.push(`FoxAPIs comparison page: ${f.comparison_link}`);
    lines.push(`FoxAPIs free key: ${f.key_signup}`);
  }
  const v = m.replacement.vendor;
  if (v) lines.push(`${v.name}  ${v.url}${v.note ? `  (${v.note})` : ''}`);
  if (m.replacement.none) lines.push('No replacement is on record. Read the notice.');
  return lines;
}
export const noticeLine = (m) => `${m.notice.official ? 'Official notice' : 'Source (not the vendor\'s own page)'}: ${m.notice.url} (read ${m.notice.read_on})`;
export function formatMatch(m) {
  const out = [`${m.name}: ${m.status.toUpperCase()}`, `  ${m.message}`, `  ${noticeLine(m)}`];
  if (m.status === 'deprecated' && m.shutdown_date) out.push(`  Shutdown date: ${m.shutdown_date}${m.date_passed ? ' (passed)' : ''}`);
  if (m.status === 'dead') out.push(`  Shutdown date: ${m.shutdown_date}`);
  out.push(`  Matched on: ${m.matched_by.join('; ')}`);
  out.push('  Replacement:');
  for (const l of replacementLines(m)) out.push(`    ${l}`);
  return out.join('\n');
}
export function formatResult(r) {
  if (!r.matches.length) return `UNLISTED\n${r.message}`;
  return [`${r.status.toUpperCase()}: ${r.message}`, '', ...r.matches.map(formatMatch).flatMap((t, i) => (i ? ['', t] : [t]))].join('\n');
}
