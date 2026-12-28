import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry, updateEntry, checkEntries, EntryError, serialize, orderEntry, inspectSource } from '../scripts/entry-core.mjs';
import { parseArgs, inputFromArgs } from '../scripts/entry.mjs';
import { createFakePages } from './helpers/fake-pages.js';
import { baselineOf } from './helpers/baseline.js';
import { validateRegistry } from '../src/lib/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const text = readFileSync(join(root, 'data', 'registry.json'), 'utf8');
// Row 7189: Lusha v2 has ended; here it is again the entry it was, a scheduled date that has passed.
const fresh = () => {
  const r = baselineOf(JSON.parse(text));
  const l = r.apis.find((a) => a.id === 'lusha-person-v2');
  l.status = 'scheduled';
  delete l.quote;
  delete l.history;
  return r;
};
const TODAY = '2026-12-05';
const URL1 = 'https://example.com/notices/shutdown';
const QUOTE = 'The Example API will be shut down on 31 March 2027.';
const page = (body = `<html><body><p>Notice: ${QUOTE} Thank you.</p></body></html>`) => createFakePages({ [URL1]: { status: 200, body } });
const input = (over = {}) => ({ id: 'example-api', name: 'Example API', status: 'scheduled', date: '2027-03-31', summary: 'The notice says the API will be shut down on 31 March 2027.', source: { url: URL1, read_on: '2026-12-04' }, quote: QUOTE, hosts: ['api.example.com'], ...over });
const refused = async (promise, re) => {
  await assert.rejects(promise, (e) => { assert.ok(e instanceof EntryError, String(e)); assert.match(e.problems.join('\n'), re); return true; });
};

test('the registry file is in the canonical format: serialize(parse(file)) is the file', () => {
  assert.equal(serialize(JSON.parse(text)), text);
});

test('add: a good entry is written with the quote, the source and the date, at the end, and passes validation', async () => {
  const pages = page();
  const r = await addEntry(fresh(), input(), { fetch: pages.fetch, today: TODAY });
  assert.equal(r.registry.apis.length, 23);
  const e = r.registry.apis[22];
  assert.deepEqual(Object.keys(e), ['id', 'name', 'status', 'date', 'summary', 'source', 'quote', 'hosts', 'requirePath', 'endpoints']);
  assert.deepEqual(e.source, { url: URL1, read_on: '2026-12-04' });
  assert.equal(e.quote, QUOTE);
  assert.equal(r.report.quoteFound, true);
  assert.equal(r.report.status, 200);
  assert.deepEqual(validateRegistry(r.registry, { today: TODAY }).problems, []);
  assert.equal(r.text, serialize(r.registry));
  assert.equal(JSON.stringify(JSON.parse(r.text).apis.slice(0, 22)), JSON.stringify(fresh().apis), 'the 22 starting entries are byte for byte the same');
  assert.equal(pages.calls[0].headers['user-agent'].startsWith('ScriptsoldBot/1.0'), true, 'same fetch code as the re-check');
});

test('add refuses a missing source, read date, quote or id, a future read date and a bad quote length', async () => {
  const f = () => { throw new Error('should not fetch'); };
  await refused(addEntry(fresh(), input({ source: { url: '', read_on: '2026-12-04' } }), { fetch: f, today: TODAY }), /No source, no entry/);
  await refused(addEntry(fresh(), input({ source: { url: 'http://example.com/a', read_on: '2026-12-04' } }), { fetch: f, today: TODAY }), /https/);
  await refused(addEntry(fresh(), input({ source: { url: URL1 } }), { fetch: f, today: TODAY }), /date you read the source/);
  await refused(addEntry(fresh(), input({ source: { url: URL1, read_on: '2026-02-30' } }), { fetch: f, today: TODAY }), /real date/);
  await refused(addEntry(fresh(), input({ source: { url: URL1, read_on: '2027-01-01' } }), { fetch: f, today: TODAY }), /future/);
  await refused(addEntry(fresh(), input({ quote: '' }), { fetch: f, today: TODAY }), /verbatim quote/);
  await refused(addEntry(fresh(), input({ quote: 'short' }), { fetch: f, today: TODAY }), /10 to 600/);
  await refused(addEntry(fresh(), input({ id: '' }), { fetch: f, today: TODAY }), /id is needed/);
  await refused(addEntry(fresh(), input({ id: 'proxycurl' }), { fetch: f, today: TODAY }), /already exists/);
});

test('add refuses a source that does not answer 2xx, or does not contain the quote, unless an override reason is given and then stores it', async () => {
  const dead = createFakePages({ [URL1]: { status: 404, body: 'gone' } });
  await refused(addEntry(fresh(), input(), { fetch: dead.fetch, today: TODAY }), /HTTP 404/);
  const down = createFakePages({ [URL1]: 'network' });
  await refused(addEntry(fresh(), input(), { fetch: down.fetch, today: TODAY }), /could not be read/);
  const other = page('<p>Something else entirely.</p>');
  await refused(addEntry(fresh(), input(), { fetch: other.fetch, today: TODAY }), /quote was not found/);
  const ok = await addEntry(fresh(), input(), { fetch: dead.fetch, today: TODAY, override: 'The vendor page needs a login; I read it signed in on 2026-12-04.' });
  assert.equal(ok.entry.source.override_reason, 'The vendor page needs a login; I read it signed in on 2026-12-04.');
  assert.equal(ok.report.status, 404);
  const quoteMissing = await addEntry(fresh(), input(), { fetch: other.fetch, today: TODAY, override: 'The text is in an image on the page.' });
  assert.equal(quoteMissing.entry.source.override_reason, 'The text is in an image on the page.');
  const clean = await addEntry(fresh(), input(), { fetch: page().fetch, today: TODAY, override: 'unneeded' });
  assert.equal(clean.entry.source.override_reason, undefined, 'an override is stored only when it was needed');
});

test('add: the whole-registry rules still apply (status and date agree, a moved entry has no date, a scheduled entry needs one)', async () => {
  const p = page();
  await refused(addEntry(fresh(), input({ status: 'moved' }), { fetch: p.fetch, today: TODAY }), /moved has no end date/);
  await refused(addEntry(fresh(), input({ date: undefined }), { fetch: p.fetch, today: TODAY }), /needs a real ISO date/);
  await refused(addEntry(fresh(), input({ status: 'ended', date: '2027-03-31' }), { fetch: p.fetch, today: TODAY }), /future/);
  await refused(addEntry(fresh(), input({ status: 'nope' }), { fetch: p.fetch, today: TODAY }), /status must be one of/);
  await refused(addEntry(fresh(), input({ replacement_url: 'http://x.example/a' }), { fetch: p.fetch, today: TODAY }), /replacement_url/);
  await refused(addEntry(fresh(), input({ packages: { npm: ['not-in-any-pattern'] } }), { fetch: p.fetch, today: TODAY }), /not spelled/);
});

test('update: needs a new source triple, appends the old state to history, and keeps the rest of the registry as it was', async () => {
  const reg = fresh();
  const before = reg.apis.find((a) => a.id === 'lusha-person-v2');
  assert.equal(before.status, 'scheduled');
  const changes = { status: 'ended', date: before.date, source: { url: URL1, read_on: '2026-12-04' }, quote: QUOTE };
  const r = await updateEntry(reg, 'lusha-person-v2', changes, { fetch: page().fetch, today: TODAY });
  assert.deepEqual(r.changed, ['status']);
  const after = r.registry.apis.find((a) => a.id === 'lusha-person-v2');
  assert.equal(after.status, 'ended');
  assert.deepEqual(after.history, [{ status: 'scheduled', date: before.date, summary: before.summary, source: before.source, quote: null, replaced_on: TODAY }]);
  assert.deepEqual(after.source, { url: URL1, read_on: '2026-12-04' });
  assert.equal(after.quote, QUOTE);
  assert.equal(JSON.stringify(r.registry.apis.filter((a) => a.id !== 'lusha-person-v2')), JSON.stringify(fresh().apis.filter((a) => a.id !== 'lusha-person-v2')), 'no other entry changed');
  assert.equal(JSON.stringify(reg.apis.find((a) => a.id === 'lusha-person-v2')), JSON.stringify(fresh().apis.find((a) => a.id === 'lusha-person-v2')), 'the input registry is not modified');
  // a second update stacks the history
  const r2 = await updateEntry(r.registry, 'lusha-person-v2', { date: '2026-11-29', source: { url: URL1, read_on: '2026-12-05' }, quote: QUOTE }, { fetch: page().fetch, today: TODAY });
  assert.equal(r2.entry.history.length, 2);
  assert.equal(r2.entry.history[1].status, 'ended');
});

test('update refuses what add refuses, an unknown id, and a change that changes nothing', async () => {
  const reg = fresh();
  const f = page().fetch;
  const ok = { source: { url: URL1, read_on: '2026-12-04' }, quote: QUOTE };
  await refused(updateEntry(reg, 'nope', { ...ok, status: 'ended' }, { fetch: f, today: TODAY }), /no such entry/);
  await refused(updateEntry(reg, 'lusha-person-v2', { status: 'ended', quote: QUOTE }, { fetch: f, today: TODAY }), /No source, no entry/);
  await refused(updateEntry(reg, 'lusha-person-v2', { status: 'ended', source: { url: URL1 }, quote: QUOTE }, { fetch: f, today: TODAY }), /date you read/);
  await refused(updateEntry(reg, 'lusha-person-v2', { status: 'ended', source: ok.source }, { fetch: f, today: TODAY }), /verbatim quote/);
  await refused(updateEntry(reg, 'lusha-person-v2', { status: 'ended', ...ok }, { fetch: createFakePages({}).fetch, today: TODAY }), /HTTP 404/);
  const added = await addEntry(fresh(), input(), { fetch: f, today: TODAY });
  await refused(updateEntry(added.registry, 'example-api', { status: 'scheduled', date: '2027-03-31', source: { url: URL1, read_on: '2026-12-04' }, quote: QUOTE }, { fetch: f, today: TODAY }), /Nothing changes/);
});

test('update to "moved" drops the date; changing a baseline entry\'s status keeps the registry valid', async () => {
  const reg = fresh();
  const r = await updateEntry(reg, 'lusha-person-v2', { status: 'moved', source: { url: URL1, read_on: '2026-12-04' }, quote: QUOTE }, { fetch: page().fetch, today: TODAY });
  assert.equal(r.entry.date, undefined);
  assert.deepEqual(validateRegistry(r.registry, { today: TODAY }).problems, []);
});

test('check reports problems and warnings of the real registry', () => {
  const r = checkEntries(fresh(), { today: '2026-12-05' });
  assert.deepEqual(r.problems, []);
  assert.ok(r.warnings.some((w) => w.startsWith('lusha-person-v2:') && /has passed/.test(w)), 'a scheduled date in the past is a warning, never an automatic change');
  const bad = fresh();
  bad.apis[0].source.url = 'http://x';
  assert.match(checkEntries(bad, { today: TODAY }).problems.join('\n'), /https/);
});

test('inspectSource says whether the quote is in the page and handles a redirect and a slow-down answer', async () => {
  const moved = createFakePages({ [URL1]: { status: 301, location: 'https://example.com/new' }, 'https://example.com/new': { status: 200, body: `<p>${QUOTE}</p>` } });
  const r = await inspectSource(moved.fetch, URL1, QUOTE);
  assert.deepEqual([r.ok, r.quoteFound, r.finalUrl], [true, true, 'https://example.com/new']);
  const slow = createFakePages({ [URL1]: { status: 429 } });
  assert.equal((await inspectSource(slow.fetch, URL1, QUOTE)).ok, false);
  assert.equal((await inspectSource(page().fetch, URL1, null)).quoteFound, null);
});

test('command line: arguments become the input', () => {
  const a = parseArgs(['add', '--id', 'x-y', '--name', 'X Y', '--status', 'ended', '--source', URL1, '--read-on', '2026-12-04', '--quote', QUOTE, '--npm', 'a,b', '--dry-run']);
  assert.deepEqual(a._, ['add']);
  assert.equal(a['dry-run'], true);
  const i = inputFromArgs(a);
  assert.deepEqual([i.id, i.source, i.packages], ['x-y', { url: URL1, read_on: '2026-12-04' }, { npm: ['a', 'b'] }]);
});

test('orderEntry puts known keys in the fixed order and keeps unknown keys after them', () => {
  assert.deepEqual(Object.keys(orderEntry({ endpoints: [], zzz: 1, id: 'a', quote: 'q', name: 'n' })), ['id', 'name', 'quote', 'endpoints', 'zzz']);
});
