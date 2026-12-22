// Row 6260: the move tracker (Team). A team of 3 test people and 6 test repositories, one in each state: not started,
// pull request open, merged, checked gone, deleted, and one that never used it. Nothing here reaches GitHub or a registry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { movesJob } from '../src/jobs/moves.js';
import { changeLine } from '../src/emails/project.js';
import { itemMatches, moveRows, movesCsv, placesOf, subjectKey, subjectOfItem, thresholdDue } from '../src/lib/moves.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const API_ID = 'google-custom-search';   // scheduled, ends 2027-01-01 in the test registry
const START = '2026-12-02T00:00:00.000Z';   // 30 days before the end

function siteReq(path, { method = 'POST', body, cookie, origin = SITE } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9' };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: method === 'GET' || method === 'HEAD' || body === undefined ? undefined : JSON.stringify(body) });
}
async function signUp(t, email) {
  await handle(t.ctx, siteReq('/projects/api/signin', { body: { email } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, siteReq('/projects/api/confirm', { body: { token } }));
  return c.headers.get('set-cookie').split(';')[0];
}
const apiItem = (lines = 3) => ({ key: `api:${API_ID}`, kind: 'api', name: 'Google Custom Search JSON API', version: '', status: 'scheduled', date: '2027-01-01', note: '', url: 'https://example.com/notice', fix: '', where: 'src/search.js:12', sites: { files: 1, lines } });
const okItem = { key: 'pkg:npm:left-pad@1.3.0', kind: 'package', name: 'left-pad', eco: 'npm', version: '1.3.0', status: 'ok', date: '', note: '', url: '' };
const result = (items) => JSON.stringify({ checked_at: START, items, notes: [] });

async function addProject(t, subId, name, items, { watched = 1, fixit = 0 } = {}) {
  const r = await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, result_json, checked_at, watched, fixit_enabled, created_at, updated_at) VALUES (?, 'repo', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(subId, name, name, result(items), START, watched, fixit, START, START).first();
  return r.id;
}
const setItems = (t, id, items, at) => t.db.prepare('UPDATE projects SET result_json = ?, checked_at = ? WHERE id = ?').bind(result(items), at, id).run();

async function team() {
  const t = await makeTestCtx({ start: START });
  const owner = await signUp(t, 'owner@example.com');
  const ana = await signUp(t, 'ana@example.com');
  const ben = await signUp(t, 'ben@example.com');
  const outsider = await signUp(t, 'solo@example.com');
  const id = (e) => t.db.row('SELECT id FROM subscribers WHERE email = ?', e).id;
  await t.db.prepare("UPDATE subscribers SET plan = 'team' WHERE id = ?").bind(id('owner@example.com')).run();
  for (const e of ['ana@example.com', 'ben@example.com']) await t.db.prepare('INSERT INTO team_members (owner_id, email, created_at) VALUES (?, ?, ?)').bind(id('owner@example.com'), e, START).run();
  const p = {};
  p.notStarted = await addProject(t, id('owner@example.com'), 'acme/web', [apiItem(5), okItem], { fixit: 0 });
  p.prOpen = await addProject(t, id('ana@example.com'), 'acme/api', [apiItem(2)], { fixit: 1 });
  p.merged = await addProject(t, id('ana@example.com'), 'acme/worker', [apiItem(1)], { fixit: 1 });
  p.gone = await addProject(t, id('ben@example.com'), 'acme/mobile', [apiItem(4)], { watched: 0 });
  p.deleted = await addProject(t, id('ben@example.com'), 'acme/old', [apiItem(1)]);
  p.unused = await addProject(t, id('owner@example.com'), 'acme/docs', [okItem]);
  await t.db.prepare("INSERT INTO fixit_prs (repo, api_id, branch, number, state, opened_at) VALUES ('acme/api', ?, 'scriptsold/fix-x', 41, 'open', ?), ('acme/worker', ?, 'scriptsold/fix-x', 7, 'merged', ?)").bind(API_ID, START, API_ID, START).run();
  return { t, owner, ana, ben, outsider, p, id };
}
const getJson = async (t, path, cookie) => { const r = await handle(t.ctx, siteReq(path, { method: 'GET', cookie })); return { status: r.status, body: await r.json() }; };

test('moves lib: subjects from findings, runtime and package matching, places, thresholds', () => {
  const rt = { key: 'rt:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'ended', date: '2025-04-30', note: 'Release line 18; newest is 24.' };
  const s = subjectOfItem(rt);
  assert.equal(s.name, 'Node.js 18');
  assert.equal(subjectKey(s), 'runtime:nodejs@2025-04-30');
  assert.equal(itemMatches(s, rt), true);
  assert.equal(itemMatches(s, { ...rt, key: 'rt:nodejs@16', version: '16', date: '2023-09-11' }), true, 'an older line still counts as not moved');
  assert.equal(itemMatches(s, { ...rt, key: 'rt:nodejs@22', version: '22', status: 'scheduled', date: '2027-04-30' }), false, 'moving to 22 takes it out');
  const pkg = { key: 'pkg:npm:request@2.88.2', kind: 'package', name: 'request', eco: 'npm', version: '2.88.2', status: 'deprecated' };
  assert.equal(subjectKey(subjectOfItem(pkg)), 'package:npm:request');
  assert.equal(subjectOfItem(pkg).fixit_id, 'pkg-npm-request');
  assert.equal(subjectOfItem({ ...pkg, status: 'ok' }), null, 'nothing that is fine becomes a move');
  assert.deepEqual(placesOf([apiItem(5), { kind: 'runtime' }]), { places: 6, files: 2 });
  assert.equal(thresholdDue('2027-01-01', '2026-12-02'), 30);
  assert.equal(thresholdDue('2027-01-01', '2026-10-01'), null, '92 days: nothing yet');
  assert.equal(thresholdDue('2027-01-01', '2026-11-02'), 60);
  assert.equal(thresholdDue('2027-01-01', '2026-11-01'), null, '61 days: not yet');
  assert.equal(thresholdDue('2027-01-01', '2026-12-26'), 7);
  assert.equal(thresholdDue('2027-01-01', '2027-01-02'), null, 'past the date: no reminder');
});

test('moves lib: CSV cells that look like formulas are neutralised', () => {
  const csv = movesCsv([{ title: '=HYPERLINK("x")', end_date: null, days_left: null, created_at: START, rows: [{ name: '+acme', owner: 'a@b', state: 'gone', places: 0, places_at_start: 1, pr: null, checked_at: START, gone_at: START }] }], { generatedAt: START });
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'\+acme/);
  assert.match(csv.split('\r\n')[0], /^move,ends,days_left,project,owner,state,places_left/);
});

test('moves: Free and Pro get the Team upgrade message, not the tracker', async () => {
  const { t, outsider } = await team();
  const r = await getJson(t, '/projects/api/moves', outsider);
  assert.equal(r.status, 403);
  assert.equal(r.body.upgrade.plan, 'team');
  const signedOut = await getJson(t, '/projects/api/moves', null);
  assert.equal(signedOut.status, 401);
});

test('moves: a team of 3 starts a move from a finding; each project gets its state from scans and pull requests', async () => {
  const { t, owner, ana, p } = await team();
  const list = await getJson(t, '/projects/api/moves', ana);
  assert.equal(list.status, 200);
  assert.equal(list.body.team.people, 3);
  assert.equal(list.body.team.projects, 6);
  const cand = list.body.candidates.find((c) => c.key === `api:${API_ID}`);
  assert.equal(cand.projects, 5, 'five of the six repositories use it');
  const start = await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: cand.key }, cookie: ana }));
  assert.equal(start.status, 201);
  const m = (await start.json()).move;
  assert.equal(m.end_date, '2027-01-01');
  assert.equal(m.days_left, 30);
  assert.equal(m.reminder, 30);
  const state = Object.fromEntries(m.rows.map((r) => [r.project_id, r.state]));
  assert.equal(state[p.notStarted], 'not_started');
  assert.equal(state[p.prOpen], 'pr_open');
  assert.equal(state[p.merged], 'merged');
  assert.equal(state[p.unused], undefined, 'a repository that never used it is not in the move');
  const pr = m.rows.find((r) => r.project_id === p.prOpen).pr;
  assert.equal(pr.url, 'https://github.com/acme/api/pull/41');
  assert.equal(m.rows.find((r) => r.project_id === p.notStarted).places, 5);
  assert.equal(m.rows.find((r) => r.project_id === p.notStarted).owner, 'owner@example.com');
  // Starting the same move twice points at the first one.
  const again = await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: cand.key }, cookie: owner }));
  assert.equal(again.status, 409);
  assert.equal((await again.json()).move_id, m.id);
  // The next scan of acme/mobile no longer finds it; acme/old is deleted.
  await setItems(t, p.gone, [okItem], '2026-12-03T05:00:00.000Z');
  await t.db.prepare('DELETE FROM projects WHERE id = ?').bind(p.deleted).run();
  const after = (await getJson(t, '/projects/api/moves', owner)).body.moves[0];
  const st2 = Object.fromEntries(after.rows.map((r) => [r.project_id, r.state]));
  assert.equal(st2[p.gone], 'gone');
  assert.equal(after.rows.find((r) => r.project_id === p.gone).gone_at, '2026-12-03T05:00:00.000Z', 'dated by the scan that found it gone');
  assert.equal(st2[p.deleted], 'removed');
  assert.deepEqual(after.totals, { not_started: 1, pr_open: 1, merged: 1, gone: 1, removed: 1 });
  assert.equal(after.places_left, 5 + 2 + 1);
  assert.equal(after.finished_at, null);
});

test('moves: nobody ticks a box; the move finishes when every scan finds it gone and writes a dated, chained record', async () => {
  const { t, owner, ben, p } = await team();
  const m = await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: `api:${API_ID}` }, cookie: owner }))).json();
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.move.id}/state`, { body: { state: 'gone' }, cookie: owner }))).status, 404, 'there is no way to set a state by hand');
  for (const [id, at] of [[p.notStarted, '2026-12-04'], [p.prOpen, '2026-12-05'], [p.merged, '2026-12-06'], [p.gone, '2026-12-03'], [p.deleted, '2026-12-07']]) await setItems(t, id, [okItem], `${at}T01:00:00.000Z`);
  const v = (await getJson(t, '/projects/api/moves', ben)).body.moves[0];
  assert.equal(v.finished_at, '2026-12-07T01:00:00.000Z', 'dated by the last scan that found it gone');
  const rec = t.db.row('SELECT * FROM move_records WHERE move_id = ?', m.move.id);
  const body = JSON.parse(rec.record_json);
  assert.equal(body.projects.length, 5);
  assert.equal(body.prev_hash, null);
  assert.match(rec.hash, /^[0-9a-f]{64}$/);
  // A second finished move chains to the first record.
  await setItems(t, p.unused, [{ key: 'rt:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'ended', date: '2025-04-30', note: 'Release line 18.' }], '2026-12-08T00:00:00.000Z');
  const m2 = await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: 'runtime:nodejs@2025-04-30' }, cookie: ben }))).json();
  assert.equal(m2.move.title, 'Move off Node.js 18');
  await setItems(t, p.unused, [{ key: 'rt:nodejs@22', kind: 'runtime', name: 'nodejs', version: '22', status: 'scheduled', date: '2027-04-30', note: 'Release line 22.' }], '2026-12-09T00:00:00.000Z');
  await getJson(t, '/projects/api/moves', ben);
  const rec2 = t.db.row('SELECT * FROM move_records WHERE move_id = ?', m2.move.id);
  assert.equal(rec2.prev_hash, rec.hash);
  // The record is in the exit-plan evidence pack of a project that was in the move.
  const zip = await handle(t.ctx, siteReq(`/projects/api/projects/${p.notStarted}/export.exit-pack.zip`, { method: 'GET', cookie: owner }));
  assert.equal(zip.status, 200);
  const bytes = new TextDecoder('latin1').decode(await zip.arrayBuffer());
  assert.match(bytes, /moves\.json/);
  assert.match(bytes, /Move off Google Custom Search/);
  assert.match(bytes, /"name": "moves\.json"/, 'listed in the manifest, so its hash is checked');
});

test('moves: the read-only link shows one move without full addresses, has a CSV, and stops when switched off', async () => {
  const { t, owner, ana } = await team();
  const m = (await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: `api:${API_ID}` }, cookie: ana }))).json()).move;
  const on = await (await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}/share`, { body: { on: true }, cookie: owner }))).json();
  const path = new URL(on.share_url).pathname;
  const page = await handle(t.ctx, siteReq(path, { method: 'GET', origin: null }));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  assert.match(html, /Move off Google Custom Search/);
  assert.doesNotMatch(html, /@example\.com/, 'owners by the part before the @ only');
  assert.match(html, />owner</);
  const csv = await (await handle(t.ctx, siteReq(`${path}/export.csv`, { method: 'GET', origin: null }))).text();
  assert.match(csv, /acme\/web/);
  assert.doesNotMatch(csv, /@example\.com/);
  // The team's own CSV of all moves has the full addresses.
  const all = await (await handle(t.ctx, siteReq('/projects/api/moves/export.csv', { method: 'GET', cookie: owner }))).text();
  assert.match(all, /owner@example\.com/);
  assert.equal(all.split('\r\n').filter((l) => l.startsWith('Move off')).length, 5);
  await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}/share`, { body: { on: false }, cookie: ana }));
  assert.equal((await handle(t.ctx, siteReq(path, { method: 'GET', origin: null }))).status, 404);
  // Writes need the site's own origin.
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}/share`, { body: { on: true }, cookie: ana, origin: 'https://evil.example' }))).status, 403);
});

test('moves: only the team owner or whoever started a move can stop it; another team cannot see it', async () => {
  const { t, owner, ana, ben, outsider } = await team();
  const m = (await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: `api:${API_ID}` }, cookie: ana }))).json()).move;
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}`, { method: 'DELETE', cookie: ben }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}`, { method: 'DELETE', cookie: outsider }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}/export.csv`, { method: 'GET', cookie: outsider }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/moves/${m.id}`, { method: 'DELETE', cookie: owner }))).status, 200);
  assert.equal((await getJson(t, '/projects/api/moves', ana)).body.moves.length, 0);
});

test('moves: from the calendar, with your own end date only when none is announced', async () => {
  const { t, owner } = await team();
  const found = await getJson(t, '/projects/api/moves/calendar?q=lusha', owner);
  assert.equal(found.status, 200);
  assert.equal(found.body.results[0].key, 'api:lusha-person-v2');
  const short = await getJson(t, '/projects/api/moves/calendar?q=l', owner);
  assert.equal(short.status, 400);
  const r = await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: 'api:lusha-person-v2', end_date: '2030-01-01' }, cookie: owner }))).json();
  assert.equal(r.not_used, true, 'no project uses it: tracked anyway, empty');
  assert.equal(r.move.end_date, '2026-11-30', 'the announced date wins over a date of your own');
  assert.equal(r.move.end_date_source, 'announced');
  assert.equal((await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: 'api:not-a-real-api' }, cookie: owner }))).status, 404);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: 'api:lusha-person-v2', end_date: 'soon' }, cookie: owner }))).status, 400);
  // A deprecated package has no announced date: the team's own date is kept and marked as theirs.
  const ownerId = t.db.row("SELECT id FROM subscribers WHERE email = 'owner@example.com'").id;
  await addProject(t, ownerId, 'acme/legacy', [{ key: 'pkg:npm:request@2.88.2', kind: 'package', name: 'request', eco: 'npm', version: '2.88.2', status: 'deprecated', date: '2026-12-01' }]);
  const pk = await (await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: 'package:npm:request', end_date: '2027-03-31' }, cookie: owner }))).json();
  assert.equal(pk.move.end_date, '2027-03-31');
  assert.equal(pk.move.end_date_source, 'yours');
});

test('moves: reminders at 60, 30 and 7 days go through the project email path, once, to watched projects only', async () => {
  const { t, owner, p } = await team();
  await handle(t.ctx, siteReq('/projects/api/moves', { body: { key: `api:${API_ID}` }, cookie: owner }));
  const row = { state_json: '{}' };
  const r1 = await movesJob.run(t.ctx, row);
  assert.equal(r1.reminders, 4, 'acme/mobile is not watched: no email line for it');
  const changes = t.db.rows('SELECT project_id, change_json FROM project_changes ORDER BY id');
  assert.equal(changes.length, 4);
  assert.ok(!changes.some((c) => c.project_id === p.gone));
  const c = JSON.parse(changes[0].change_json).changes[0];
  assert.equal(c.type, 'move');
  assert.match(changeLine(c), /30 days left \(ends 2027-01-01\)/);
  // The same threshold is never sent twice.
  const r2 = await movesJob.run(t.ctx, row);
  assert.equal(r2.reminders, 0);
  // 7 days before: the next one.
  t.clock.set('2026-12-25T02:00:00.000Z');
  const r3 = await movesJob.run(t.ctx, row);
  assert.equal(r3.reminders, 4);
  assert.match(changeLine(JSON.parse(t.db.rows('SELECT change_json FROM project_changes ORDER BY id DESC LIMIT 1')[0].change_json).changes[0]), /7 days left/);
});

test('moves: the page has a tooltip on every control and every link', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/projects/moves/index.html', import.meta.url), 'utf8');
  for (const tag of html.match(/<(a|button|select|input)\b[^>]*>/g)) {
    if (/type="radio"/.test(tag)) continue;   // the radio's label carries the tooltip
    assert.match(tag, /title="/, tag);
  }
  for (const lab of html.match(/<label title="[^"]+"><input type="radio"/g)) assert.ok(lab);
});

test('moves: a move row helper reports nothing for a project that never used it', () => {
  const s = { kind: 'api', id: 'x', fixit_id: 'x' };
  const res = moveRows({ subject: s, track: {}, end_date: null }, [{ id: 1, name: 'a', kind: 'repo', target: 'a/b', result_json: result([okItem]) }], [], { today: '2026-12-02' });
  assert.equal(res.rows.length, 0);
  assert.equal(res.finished, false, 'an empty move never counts as finished');
});
