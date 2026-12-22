// Wraps a D1 database so that a failed INSERT is always logged, whoever made it and whatever the caller does with the
// error afterwards (several callers deliberately swallow errors). What is logged is fixed words only: the table name
// and, for a constraint failure, the kind and the column. Never a value, an address, a token or the SQL text.
//   db_insert_failed <table> <reason>
// Statements are wrapped in a Proxy so that `batch()` can hand D1 the real statement objects back.
const INSERT = /^\s*(?:INSERT|REPLACE)(?:\s+OR\s+\w+)?\s+INTO\s+"?([a-z_][a-z0-9_]*)"?/i;
const CONSTRAINT = /(UNIQUE|NOT NULL|CHECK|FOREIGN KEY|PRIMARY KEY) constraint failed: ([a-z_][a-z0-9_.]*)/i;
export const insertTable = (sql) => {
  const m = INSERT.exec(String(sql));
  return m ? m[1].toLowerCase() : null;
};
export function reasonOf(error) {
  const m = CONSTRAINT.exec(String((error && error.message) || ''));
  if (m) return `${m[1].toLowerCase().replace(/ /g, '_')}:${m[2].toLowerCase()}`;
  return String((error && error.name) || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'Error';
}
export function logInsertFailure(tables, error) {
  const list = [...new Set(tables)].filter(Boolean);
  if (!list.length) return;
  console.error('db_insert_failed', list.join(','), reasonOf(error));
}
// Row 6225: one wrapper per binding, so ctx.db is the same object across requests in an isolate (caches key on it).
const wrappers = new WeakMap();
export function logInsertErrors(db) {
  if (!db || typeof db !== 'object' || db.__logsInsertErrors) return db;
  if (wrappers.has(db)) return wrappers.get(db);
  const made = wrapDb(db);
  wrappers.set(db, made);
  return made;
}
function wrapDb(db) {
  const raw = new WeakMap(); // wrapped statement -> real statement
  const sqlOf = new WeakMap(); // wrapped statement -> its SQL
  const wrap = (stmt, sql) => {
    const proxy = new Proxy(stmt, {
      get(target, key) {
        const value = target[key];
        if (key === 'bind') return (...args) => wrap(target.bind(...args), sql);
        if (key === 'run' || key === 'all' || key === 'first' || key === 'raw') {
          return async (...args) => {
            try {
              return await value.apply(target, args);
            } catch (e) {
              logInsertFailure([insertTable(sql)], e);
              throw e;
            }
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    raw.set(proxy, stmt);
    sqlOf.set(proxy, sql);
    return proxy;
  };
  return new Proxy(db, {
    get(target, key) {
      if (key === '__logsInsertErrors') return true;
      const value = target[key];
      if (key === 'prepare') return (sql) => wrap(target.prepare(sql), sql);
      if (key === 'batch') {
        return async (statements) => {
          try {
            return await target.batch(statements.map((s) => raw.get(s) || s));
          } catch (e) {
            logInsertFailure(statements.map((s) => insertTable(sqlOf.get(s))), e);
            throw e;
          }
        };
      }
      if (key === 'exec') {
        return async (sql) => {
          try {
            return await target.exec(sql);
          } catch (e) {
            logInsertFailure(String(sql).split(';').map(insertTable), e);
            throw e;
          }
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
