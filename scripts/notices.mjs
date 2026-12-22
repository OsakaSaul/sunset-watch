// Row 6225: the maintainer's side of vendor notices, against the production database (wrangler logged in, Node 22).
//   node scripts/notices.mjs list               notices waiting for approval or held after reports
//   node scripts/notices.mjs show <id>          one notice in full, with its claim and reports
//   node scripts/notices.mjs approve <id>       publish a waiting notice (the vendor-notices job does it within 5 minutes)
//   node scripts/notices.mjs hold <id>          keep it off the list, feeds and scans
//   node scripts/notices.mjs release <id>       put a held notice back (published again; nobody is emailed twice)
//   node scripts/notices.mjs withdraw <id>      take it down for good (its page says withdrawn)
//   node scripts/notices.mjs revoke <domain>    stop every claim on a domain (for someone who posted for a domain not theirs)
// Approving marks approved_at, so the domain's later notices go out without review (unless it looks like a listed vendor).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
export function sqlFor(cmd, arg, nowIso) {
  const id = lit(arg);
  switch (cmd) {
    case 'list': return "SELECT id, domain, status, created_at, reports FROM vendor_notices WHERE status IN ('pending_review', 'held') ORDER BY created_at";
    case 'show': return `SELECT n.*, c.method, c.verified_at, c.lookalike_of, (SELECT group_concat(reason) FROM vendor_notice_reports r WHERE r.notice_id = n.id) AS report_reasons FROM vendor_notices n LEFT JOIN vendor_claims c ON c.id = n.claim_id WHERE n.id = ${id}`;
    case 'approve': return `UPDATE vendor_notices SET status = 'approved', approved_at = ${lit(nowIso)} WHERE id = ${id} AND status = 'pending_review'`;
    case 'hold': return `UPDATE vendor_notices SET status = 'held', held_at = ${lit(nowIso)} WHERE id = ${id} AND status = 'published'`;
    case 'release': return `UPDATE vendor_notices SET status = 'published', held_at = NULL WHERE id = ${id} AND status = 'held'`;
    case 'withdraw': return `UPDATE vendor_notices SET status = 'withdrawn' WHERE id = ${id}`;
    case 'revoke': return `UPDATE vendor_claims SET status = 'revoked' WHERE domain = ${id}`;
    default: return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, arg] = process.argv.slice(2);
  const sql = sqlFor(cmd, arg, new Date().toISOString());
  if (!sql || (cmd !== 'list' && !arg)) { console.error('usage: node scripts/notices.mjs list | show <id> | approve <id> | hold <id> | release <id> | withdraw <id> | revoke <domain>'); process.exit(2); }
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--remote', '--json', '--command', sql], { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' }, maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) { console.error(`wrangler: ${(r.stderr || r.stdout).slice(0, 400)}`); process.exit(1); }
  const out = JSON.parse(r.stdout)[0];
  if (/^SELECT/.test(sql)) console.log(JSON.stringify(out.results, null, 2));
  else console.log(`${cmd} ${arg}: ${out.meta && out.meta.changes} row(s) changed`);
}
