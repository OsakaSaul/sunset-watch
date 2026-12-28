// Row 7189: reads and closes the notes the scheduled checks left (table look_notes), on the production database
// (wrangler logged in, Node 22). They replace the "Needs a look" and "Source re-check results" emails.
//   node scripts/look-notes.mjs list             every open note, the oldest first
//   node scripts/look-notes.mjs done <id> [id]   these are dealt with (a note seen again by a later check opens again)
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function sqlFor(cmd, ids, nowIso) {
  if (cmd === 'list') return 'SELECT id, source, line, first_seen, last_seen, times FROM look_notes WHERE done_at IS NULL ORDER BY first_seen, id';
  const nums = (ids || []).map(Number);
  if (cmd !== 'done' || !nums.length || nums.some((n) => !Number.isInteger(n) || n < 1)) return null;
  return `UPDATE look_notes SET done_at = '${nowIso}' WHERE id IN (${nums.join(',')}) AND done_at IS NULL`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...ids] = process.argv.slice(2);
  const sql = sqlFor(cmd, ids, new Date().toISOString());
  if (!sql) { console.error('usage: node scripts/look-notes.mjs list | done <id> [id]'); process.exit(2); }
  const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--remote', '--json', '--command', sql], { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' }, maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) { console.error(`wrangler: ${(r.stderr || r.stdout).slice(0, 400)}`); process.exit(1); }
  const out = JSON.parse(r.stdout)[0];
  if (cmd === 'list') { for (const n of out.results) console.log(`${n.id}  [${n.source}] seen ${n.times} time(s), ${n.first_seen.slice(0, 10)} to ${n.last_seen.slice(0, 10)}\n    ${n.line}`); console.log(`${out.results.length} open note(s)`); } else console.log(`done: ${out.meta && out.meta.changes} note(s) closed`);
}
