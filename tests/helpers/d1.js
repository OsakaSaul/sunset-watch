// A stand-in for Cloudflare D1 over node:sqlite (Node 22.5 or later), with the same calls the Worker uses:
// prepare(sql).bind(...).first() / all() / run(), db.batch([...]) as one transaction, db.exec(sql).
// It is built from the real files in migrations/, so the tests run the same schema as production.
// Like D1 it throws when a bound value is undefined, and it counts queries so tests can check the
// 50-subrequest budget (a batch counts as one query, as in D1).
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const READS = /^\s*(select|with|pragma)\b/i;

export function createD1({ migrate = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const stats = { queries: 0 };

  if (migrate) {
    const dir = join(root, 'migrations');
    if (existsSync(dir)) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(join(dir, f), 'utf8'));
    }
  }

  const checked = (params) => {
    for (const p of params) {
      if (p === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
      if (typeof p === 'boolean') throw new TypeError('D1_TYPE_ERROR: booleans are not supported; bind 0 or 1');
    }
    return params;
  };
  const plain = (row) => ({ ...row });
  const isRead = (sql) => READS.test(sql) || /\breturning\b/i.test(sql);

  function execute(sql, params) {
    const st = sqlite.prepare(sql);
    if (isRead(sql)) {
      const results = st.all(...params).map(plain);
      return { success: true, results, meta: { rows_read: results.length, changes: 0 } };
    }
    const r = st.run(...params);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  class Statement {
    constructor(sql, params = []) { this.sql = sql; this.params = params; }
    bind(...params) { return new Statement(this.sql, checked(params)); }
    async first(col) {
      stats.queries += 1;
      const row = sqlite.prepare(this.sql).get(...this.params);
      if (row === undefined) return null;
      return col ? plain(row)[col] : plain(row);
    }
    async all() { stats.queries += 1; return execute(this.sql, this.params); }
    async run() { stats.queries += 1; return execute(this.sql, this.params); }
    async raw() { stats.queries += 1; return sqlite.prepare(this.sql).all(...this.params).map((r) => Object.values(r)); }
    _batchExec() { return execute(this.sql, this.params); }
  }

  const db = {
    prepare: (sql) => new Statement(sql),
    async batch(statements) {
      stats.queries += 1;
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => s._batchExec());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql) { stats.queries += 1; sqlite.exec(sql); return { count: 1 }; },
    // test conveniences, not part of D1
    stats,
    sqlite,
    rows: (sql, ...params) => sqlite.prepare(sql).all(...params).map(plain),
    row: (sql, ...params) => { const r = sqlite.prepare(sql).get(...params); return r === undefined ? null : plain(r); },
    count: (table, where = '1=1', ...params) => Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...params).n),
    resetStats() { stats.queries = 0; },
  };
  return db;
}
