// The test helpers are part of the evidence, so they are tested too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from './helpers/d1.js';
import { createClock } from './helpers/clock.js';
import { createFakeSes, answers } from './helpers/fake-ses.js';
import { createFakePages } from './helpers/fake-pages.js';
import { spyConsole } from './helpers/console-spy.js';

test('D1 stand-in: prepare, bind, first, all, run', async () => {
  const db = createD1({ migrate: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, n INTEGER)');
  const ins = await db.prepare('INSERT INTO t (name, n) VALUES (?, ?)').bind('a', 1).run();
  assert.equal(ins.meta.changes, 1);
  assert.equal(ins.meta.last_row_id, 1);
  await db.prepare('INSERT INTO t (name, n) VALUES (?, ?)').bind('b', 2).run();
  assert.deepEqual(await db.prepare('SELECT name FROM t WHERE id = ?').bind(2).first(), { name: 'b' });
  assert.equal(await db.prepare('SELECT n FROM t WHERE id = ?').bind(1).first('n'), 1);
  assert.equal(await db.prepare('SELECT n FROM t WHERE id = ?').bind(99).first(), null);
  const all = await db.prepare('SELECT name FROM t ORDER BY id').all();
  assert.deepEqual(all.results.map((r) => r.name), ['a', 'b']);
  assert.equal(all.success, true);
});

test('D1 stand-in: like D1, undefined and booleans cannot be bound', () => {
  const db = createD1({ migrate: false });
  assert.throws(() => db.prepare('SELECT ?').bind(undefined), /D1_TYPE_ERROR/);
  assert.throws(() => db.prepare('SELECT ?').bind(true), /D1_TYPE_ERROR/);
});

test('D1 stand-in: a batch is one transaction and rolls back on error', async () => {
  const db = createD1({ migrate: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)');
  await db.prepare('INSERT INTO t (id, name) VALUES (1, ?)').bind('keep').run();
  await assert.rejects(
    db.batch([
      db.prepare('INSERT INTO t (id, name) VALUES (2, ?)').bind('new'),
      db.prepare('INSERT INTO t (id, name) VALUES (3, ?)').bind('keep'), // violates UNIQUE
    ]),
    /UNIQUE/,
  );
  assert.equal(db.count('t'), 1, 'the first insert of the failed batch was rolled back');
  const out = await db.batch([db.prepare('INSERT INTO t (id, name) VALUES (4, ?)').bind('ok'), db.prepare('SELECT count(*) AS n FROM t')]);
  assert.equal(out.length, 2);
  assert.equal(out[1].results[0].n, 2);
});

test('D1 stand-in: a batch counts as one query, as in D1', async () => {
  const db = createD1({ migrate: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');
  db.resetStats();
  await db.batch([1, 2, 3, 4, 5].map((i) => db.prepare('INSERT INTO t (id) VALUES (?)').bind(i)));
  assert.equal(db.stats.queries, 1);
  await db.prepare('SELECT 1').first();
  assert.equal(db.stats.queries, 2);
});

test('D1 stand-in: INSERT ... RETURNING comes back as rows', async () => {
  const db = createD1({ migrate: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)');
  const r = await db.prepare('INSERT INTO t (v) VALUES (?) RETURNING id').bind('x').all();
  assert.deepEqual(r.results, [{ id: 1 }]);
});

test('clock: set, advance, iso', () => {
  const c = createClock('2026-12-01T00:00:00.000Z');
  assert.equal(c.iso(), '2026-12-01T00:00:00.000Z');
  c.minutes(5).hours(1).days(1);
  assert.equal(c.iso(), '2026-12-02T01:05:00.000Z');
  c.set('2027-01-01T00:00:00.000Z');
  assert.equal(c.now(), Date.parse('2027-01-01T00:00:00.000Z'));
});

test('fake SES: records requests and answers from a script', async () => {
  const ses = createFakeSes([answers.ok('m1'), answers.throttled(), answers.network()]);
  const body = JSON.stringify({ Destination: { ToAddresses: ['a@example.com'] } });
  const r1 = await ses.fetch('https://email.us-east-2.amazonaws.com/v2/email/outbound-emails', { method: 'POST', headers: { 'X-Test': '1' }, body });
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { MessageId: 'm1' });
  const r2 = await ses.fetch('https://x/', { method: 'POST', body });
  assert.equal(r2.status, 429);
  await assert.rejects(ses.fetch('https://x/', { method: 'POST', body }), /fetch failed/);
  assert.equal(ses.count, 3);
  assert.equal(ses.requests[0].headers['x-test'], '1');
  assert.deepEqual(ses.recipients(), ['a@example.com', 'a@example.com', 'a@example.com']);
});

test('fake pages: answers, redirects, errors, 404 by default, recorded headers', async () => {
  const pages = createFakePages({
    'https://a.test/': { status: 200, body: '<p>hi</p>' },
    'https://a.test/old': { status: 301, location: 'https://a.test/new' },
    'https://a.test/down': 'network',
    'https://a.test/slow': 'timeout',
  });
  assert.equal((await pages.fetch('https://a.test/', { headers: { 'User-Agent': 'T' } })).status, 200);
  const moved = await pages.fetch('https://a.test/old', { redirect: 'manual' });
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), 'https://a.test/new');
  await assert.rejects(pages.fetch('https://a.test/down'), /fetch failed/);
  await assert.rejects(pages.fetch('https://a.test/slow'), (e) => e.name === 'TimeoutError');
  assert.equal((await pages.fetch('https://a.test/unknown')).status, 404);
  assert.equal(pages.calls[0].headers['user-agent'], 'T');
});

test('console spy captures every console method and restores them', () => {
  const before = console.log;
  const spy = spyConsole();
  try {
    console.log('one', { a: 1 });
    console.error('two');
    assert.deepEqual(spy.lines, ['one {"a":1}', 'two']);
  } finally {
    spy.restore();
  }
  assert.equal(console.log, before);
});
