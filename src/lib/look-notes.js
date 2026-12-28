// Row 7189: the lines the scheduled checks want a person to look at, kept in our own database (look_notes) instead of
// mailed. Read once a week with `node scripts/look-notes.mjs list`. One statement for any number of lines.
import { nowIso } from './time.js';

// A line is a string or a list of parts (text and { href, label } links), as in the maintainer email.
export const lineText = (l) => (Array.isArray(l) ? l : [l]).map((p) => (typeof p === 'string' ? p : p.label === p.href ? p.href : `${p.label} (${p.href})`)).join('').replace(/\s+/g, ' ').trim().slice(0, 1000);

export async function keepNotes(ctx, source, lines) {
  const texts = [...new Set(lines.map(lineText).filter(Boolean))];
  if (!texts.length) return 0;
  const iso = nowIso(ctx);
  await ctx.db.prepare("INSERT INTO look_notes (source, line, first_seen, last_seen) SELECT ?, value, ?, ? FROM json_each(?) WHERE value <> '' ON CONFLICT(line) DO UPDATE SET last_seen = excluded.last_seen, times = times + 1, done_at = NULL").bind(source, iso, iso, JSON.stringify(texts)).run();
  return texts.length;
}
