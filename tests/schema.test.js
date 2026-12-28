import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './helpers/d1.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the migration applies to an empty database and creates every table of the design', () => {
  const db = createD1();
  const tables = db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
  assert.deepEqual(tables, ['aftergame_games', 'brands', 'compliance_fields', 'compliance_packs', 'delivered_events', 'doomsday_audit', 'doomsday_status', 'fix_links', 'fix_purchases', 'fixit_prs', 'geo_checks', 'github_app', 'graveyard_proposals', 'jobs', 'link_checks', 'look_notes', 'move_records', 'moves', 'outbox', 'pack_purchases', 'price_known_copies', 'price_known_requests', 'price_known_results', 'project_changes', 'projects', 'report_cards', 'runtime_candidates', 'runtime_signals', 'scan_quota', 'scan_runs', 'scan_starts', 'service_events', 'service_requests', 'services', 'sessions', 'site_scans', 'source_checks', 'standards_signals', 'stripe_events', 'subscribers', 'suppressions', 'team_members', 'tokens', 'vendor_archive', 'vendor_archive_events', 'vendor_claims', 'vendor_notice_reach', 'vendor_notice_reports', 'vendor_notices', 'vendor_page_changes', 'vendor_pages', 'vendor_risk', 'vendor_risk_calls', 'vendor_robots', 'vendor_sites', 'watches', 'webhooks']);
});

test('migration files are numbered, in order, and hold no transaction statements (D1 wraps them itself)', () => {
  const files = readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 1);
  files.forEach((f, i) => {
    assert.match(f, /^\d{4}_[a-z0-9-]+\.sql$/);
    assert.equal(Number(f.slice(0, 4)), i + 1, `${f} is out of sequence`);
    assert.ok(!/^\s*(begin|commit|rollback)\b/im.test(readFileSync(join(root, 'migrations', f), 'utf8')), `${f} has a transaction statement`);
  });
});

test('the indexes the jobs rely on exist', () => {
  const db = createD1();
  const idx = new Set(db.rows("SELECT name FROM sqlite_master WHERE type = 'index'").map((r) => r.name));
  for (const name of ['outbox_due', 'outbox_sent', 'outbox_address', 'watches_service', 'service_events_created', 'subscribers_pending', 'tokens_expires', 'sessions_expires']) assert.ok(idx.has(name), `missing index ${name}`);
});

test('the due-mail query uses the outbox index and the per-address query uses its own', () => {
  const db = createD1();
  const plan = (sql, ...p) => db.rows(`EXPLAIN QUERY PLAN ${sql}`, ...p).map((r) => r.detail).join(' | ');
  assert.match(plan("SELECT id FROM outbox WHERE status = 'queued' AND next_attempt_at <= ? LIMIT 4", 'x'), /outbox_due/);
  assert.match(plan("SELECT count(*) FROM outbox WHERE status = 'accepted' AND sent_at > ?", 'x'), /outbox_sent/);
  assert.match(plan("SELECT count(*) FROM outbox WHERE to_email = ? AND created_at > ?", 'a', 'b'), /outbox_address/);
  assert.match(plan('SELECT subscriber_id FROM watches WHERE service_id = ?', 'x'), /watches_service/);
});

test('unique keys: one subscriber per address, one event per (service, kind, hash), one delivery per (subscriber, event)', async () => {
  const db = createD1();
  const sub = (e) => db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES (?, 'pending', 'now')").bind(e).run();
  await sub('a@example.com');
  await assert.rejects(sub('a@example.com'), /UNIQUE/);
  const ev = (h) => db.prepare("INSERT INTO service_events (service_id, kind, new_json, new_hash, created_at) VALUES ('s', 'new', '{}', ?, 'now')").bind(h).run();
  await ev('h1');
  await assert.rejects(ev('h1'), /UNIQUE/);
  await ev('h2');
  const del = () => db.prepare('INSERT INTO delivered_events (subscriber_id, event_id) VALUES (1, 1)').run();
  await del();
  await assert.rejects(del(), /UNIQUE|PRIMARY/);
});

test('the tables hold no column that could store a token, a pasted text or an IP address', () => {
  const db = createD1();
  const cols = db.rows("SELECT m.name AS t, p.name AS c FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table'").map((r) => `${r.t}.${r.c}`);
  for (const c of cols) assert.ok(!/(^|\.)(ip|ip_address|user_agent|token|code|paste|pasted)$/i.test(c), `suspicious column ${c}`);
  // sessions keep only a hash; tokens keep no hash and no value
  assert.ok(cols.includes('sessions.hash'));
  assert.ok(!cols.includes('tokens.hash'));
});
