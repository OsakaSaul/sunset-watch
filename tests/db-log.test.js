import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './helpers/d1.js';
import { spyConsole } from './helpers/console-spy.js';
import { logInsertErrors, insertTable, reasonOf } from '../src/lib/db-log.js';
import { makeCtx } from '../src/worker.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const SECRET_EMAIL = 'never-log-me@example.com';

test('insertTable reads the table of INSERT, INSERT OR IGNORE and REPLACE, and nothing else', () => {
  assert.equal(insertTable('INSERT INTO subscribers (a) VALUES (?)'), 'subscribers');
  assert.equal(insertTable("  insert or ignore into watches (a) values (?)"), 'watches');
  assert.equal(insertTable('REPLACE INTO jobs (a) VALUES (?)'), 'jobs');
  assert.equal(insertTable('SELECT * FROM subscribers'), null);
  assert.equal(insertTable('UPDATE subscribers SET a = 1'), null);
});

test('a failed INSERT (run, all, batch) is logged with the table and the constraint, never a value, and still throws', async () => {
  const db = logInsertErrors(createD1());
  const ok = (e) => db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES (?, 'pending', ?)").bind(e, 'now');
  await ok(SECRET_EMAIL).run();
  const spy = spyConsole();
  try {
    await assert.rejects(ok(SECRET_EMAIL).run());
    await assert.rejects(db.prepare('INSERT INTO subscribers (email) VALUES (?) RETURNING id').bind(SECRET_EMAIL).all());
    await assert.rejects(db.batch([ok('fine@example.com'), ok(SECRET_EMAIL)]));
    await assert.rejects(db.prepare('INSERT INTO no_such_table (a) VALUES (?)').bind(SECRET_EMAIL).run());
  } finally {
    spy.restore();
  }
  const text = spy.text();
  assert.equal(spy.lines.length, 4);
  assert.match(spy.lines[0], /^db_insert_failed subscribers unique:subscribers\.email$/);
  assert.match(spy.lines[1], /^db_insert_failed subscribers not_null:subscribers\.status$/);
  assert.match(spy.lines[2], /^db_insert_failed subscribers /);
  assert.match(spy.lines[3], /^db_insert_failed no_such_table /);
  assert.ok(!text.includes('example.com') && !/INSERT INTO/i.test(text), 'no value and no SQL in the log');
});

test('a failed SELECT or UPDATE is not reported as an insert; successful inserts log nothing; batch still returns results', async () => {
  const db = logInsertErrors(createD1());
  const spy = spyConsole();
  let results;
  try {
    await assert.rejects(db.prepare('SELECT * FROM no_such_table').all());
    results = await db.batch([db.prepare("INSERT INTO jobs (name) VALUES ('a')"), db.prepare("INSERT INTO jobs (name) VALUES ('b')")]);
  } finally {
    spy.restore();
  }
  assert.deepEqual(spy.lines, []);
  assert.equal(results.length, 2);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM jobs').first()).n, 2);
});

test('wrapping twice does not double-log, and reasonOf falls back to the error name', async () => {
  const db = logInsertErrors(logInsertErrors(createD1()));
  const spy = spyConsole();
  try {
    await assert.rejects(db.prepare('INSERT INTO no_such_table (a) VALUES (1)').run());
  } finally {
    spy.restore();
  }
  assert.equal(spy.lines.length, 1);
  assert.equal(reasonOf(new TypeError('secret value inside')), 'TypeError');
  assert.equal(reasonOf(null), 'Error');
});

test('the Worker builds its database through the wrapper, and no other source file reads env.DB', () => {
  const ctx = makeCtx({ DB: createD1() }, { waitUntil() {} });
  assert.equal(ctx.db.__logsInsertErrors, true);
  const hits = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js') && /env\.DB\b/.test(readFileSync(p, 'utf8'))) hits.push(p.replace(root, '')); } };
  walk(join(root, 'src'));
  assert.deepEqual(hits.map((h) => h.replace(/\\/g, '/')), ['/src/worker.js']);
});
