// Row 7189: every message about something ending says where the person uses it and links one place to read what to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOES, SEARCH, searchWords } from '../src/lib/service-does.js';
import { answersOf, apiAdvice, lineUrl, lookups, notFoundLines, placeOfFinding, placesByApi, placesOf, scriptOf, whereBlocks, whereUsed } from '../src/lib/where-used.js';
import { REGISTRY } from '../src/generated/registry.js';
import { REPLACEMENT_OPTIONS } from '../src/generated/replacement-options.js';
import { RETIREMENTS } from '../src/generated/retirements.js';
import { queueEmail, renderRow } from '../src/lib/outbox.js';
import { alertItem, webhookBody } from '../src/lib/webhook.js';
import { diffItems } from '../src/lib/project-check.js';
import { changeLine } from '../src/emails/project.js';
import { renderSharePage, summary } from '../src/api/projects.js';
import { sqlFor } from '../scripts/look-notes.mjs';
import { siteCalls } from '../src/lib/site-calls.js';
import { addEvent, addSubscriber, makeTestCtx } from './helpers/ctx.js';

const api = (id) => REGISTRY.apis.find((a) => a.id === id);
const LOGO = api('clearbit-logo');
const DAY = '2026-12-20T00:00:00.000Z';
const project = (over = {}) => ({ id: 7, kind: 'repo', name: 'acme/shop', target: 'acme/shop', checked_at: DAY, check_error: null, result_json: JSON.stringify({ v: 2, items: [] }), ...over });
const item = (over = {}) => ({ key: 'api:clearbit-logo', kind: 'api', name: 'Clearbit Logo API', version: '', status: 'ended', date: '2025-12-08', where: 'src/Logo.jsx:12', places: [{ file: 'src/Logo.jsx', line: 12, match: 'logo.clearbit.com', how: 'call' }], url: 'https://clearbit.com/changelog', ...over });
const withItem = (over = {}, it = {}) => project({ result_json: JSON.stringify({ v: 2, items: [item(it)] }), ...over });
const text = (blocks) => JSON.stringify(blocks);

test('every listed service has a plain sentence, and none is left over', () => {
  assert.deepEqual(REGISTRY.apis.map((a) => a.id).filter((id) => !DOES[id]), []);
  assert.deepEqual([...Object.keys(DOES), ...Object.keys(SEARCH)].filter((id) => !api(id)), []);
  for (const [id, d] of Object.entries(DOES)) assert.ok(/^[a-z].{8,110}[^.]$/.test(d), `${id}: ${d}`);
  for (const a of [...REGISTRY.apis, ...RETIREMENTS]) assert.ok(searchWords(a).length > 2, a.id);
});

test('a place keeps the path, the line and the name that matched, never the line of code', () => {
  const f = { id: 'x', file: 'a.js', line: 3, reason: 'host logo.clearbit.com, path /x', call: 'fetch("https://logo.clearbit.com/?key=SECRET")' };
  assert.deepEqual(placeOfFinding(f), { file: 'a.js', line: 3, match: 'logo.clearbit.com', how: 'call' });
  const by = placesByApi([f, f, { ...f, line: 4 }, { ...f, line: 5 }, { ...f, line: 6 }]);
  assert.deepEqual(by.get('x').map((p) => p.line), [3, 4, 5], 'at most three, no place twice');
  assert.ok(!JSON.stringify([...by]).includes('SECRET'));
  assert.equal(scriptOf(['https://x.com/a.js?token=SECRET (version comment in the file)']), 'https://x.com/a.js');
  assert.equal(scriptOf(['server header nginx/1.18']), null);
  const calls = siteCalls([{ kind: 'text', url: 'https://shop.example.com/js/app.js?v=SECRET', text: 'a\nb\nfetch("https://logo.clearbit.com/stripe.com?key=SECRET");\n' }], REGISTRY, 'https://shop.example.com/');
  assert.deepEqual([calls[0].id, calls[0].script, calls[0].line], ['clearbit-logo', 'https://shop.example.com/js/app.js', 3]);
  assert.ok(!JSON.stringify(calls).includes('SECRET'));
});

test('the link to a line, per host', () => {
  assert.equal(lineUrl('acme/shop', 'src/a b.js', 12), 'https://github.com/acme/shop/blob/HEAD/src/a%20b.js#L12');
  assert.match(lineUrl('gitlab.com/acme/shop', 'a.js', 12), /^https:\/\/gitlab\.com\/acme\/shop\/-\/blob\/HEAD\/a\.js#L12$/);
  assert.match(lineUrl('bitbucket.org/acme/shop', 'a.js', 12), /^https:\/\/bitbucket\.org\/acme\/shop\/src\/HEAD\/a\.js#lines-12$/);
  assert.match(lineUrl('dev.azure.com/org/proj/_git/shop', 'a.js', 12), /\?path=%2Fa\.js&line=12&/);
});

test('used: up to three places, then "and N more" that links the project', () => {
  const places = [1, 2, 3].map((n) => ({ file: `f${n}.js`, line: n, match: 'x', how: 'call' }));
  const p = withItem({}, { places, sites: { files: 5, lines: 9 } });
  assert.equal(placesOf(item({ places, sites: { files: 5, lines: 9 } }), p).more, 6);
  const w = whereUsed(LOGO, [p]);
  assert.equal(w.used.length, 1);
  const b = text(whereBlocks(LOGO, w));
  assert.match(b, /This is the call that fetches company logos\./);
  assert.match(b, /"https:\/\/github\.com\/acme\/shop\/blob\/HEAD\/f3\.js#L3"/);
  assert.match(b, /and 6 more in .*https:\/\/scriptsold\.com\/projects\/#p-7/);
});

test('checked and not found: said with the date, and only for a check that could have seen it', () => {
  const w = whereUsed(LOGO, [project()]);
  assert.deepEqual(notFoundLines(LOGO, w).lines, ['We checked acme/shop on 2026-12-20 and did not find it there.']);
  // a website check from before row 7189 did not look for calls; package files show no web address; a failed check says nothing
  const site = (v) => project({ id: 8, kind: 'site', name: 'x.com', target: 'https://x.com/', result_json: JSON.stringify({ v, items: [] }) });
  assert.deepEqual([whereUsed(LOGO, [site(undefined)]).unseen, whereUsed(LOGO, [site(2)]).clear.length], [1, 1]);
  assert.match(notFoundLines(LOGO, whereUsed(LOGO, [site(2)])).lines[0], /^We checked x\.com on 2026-12-20, reading the scripts its page loads, and did not find it there\.$/);
  assert.equal(whereUsed(LOGO, [project({ kind: 'manifest' })]).unseen, 1);
  assert.equal(whereUsed(LOGO, [project({ check_error: 'gone' })]).unseen, 1);
  assert.equal(whereUsed(LOGO, [project({ result_json: null, checked_at: null })]).unseen, 1);
  assert.equal(whereUsed(LOGO, [project()], { since: '2026-12-21T00:00:00.000Z' }).unseen, 1, 'a service listed after the check');
  assert.match(notFoundLines(LOGO, whereUsed(LOGO, [site(undefined)])).lines[0], /could not look for this one/);
});

test('no project: we say that we have not seen the code, what to search for, and link the scan with the service', () => {
  const b = text(whereBlocks(LOGO, whereUsed(LOGO, [])));
  assert.match(b, /We have not seen your code, so we cannot say where you use it\./);
  assert.match(b, /https:\/\/scriptsold\.com\/scan\/\?service=clearbit-logo/);
  assert.match(b, /search your code for: logo\.clearbit\.com/);
});

test('what to do: one link per service, to a page part that really holds advice; without an option, the notice', () => {
  for (const a of REGISTRY.apis) {
    const ad = apiAdvice(a, REPLACEMENT_OPTIONS[a.id]);
    const page = readFileSync(new URL(`../public/service/${a.id}/index.html`, import.meta.url), 'utf8');
    if (REPLACEMENT_OPTIONS[a.id]?.length) {
      assert.equal(ad.href, `https://watch.scriptsold.com/service/${a.id}/#replace-with`);
      assert.match(page, /<h3 id="replace-with"[^>]*>Replace it with<\/h3>\s*<\w+[^>]*>[\s\S]*?<a href="https:/, a.id);
    } else {
      assert.equal(ad.href, /taken down/.test(a.source.override_reason || '') ? `https://web.archive.org/web/${/copy of ([\d-]+)/.exec(a.source.override_reason)[1].replace(/-/g, '')}/${a.source.url}` : a.source.url);
      assert.equal(ad.text, 'No replacement is recorded yet.');
      assert.ok(page.includes(a.source.url.replace(/&/g, '&amp;')), a.id);
    }
  }
  const soon = RETIREMENTS.find((a) => a.status === 'scheduled');
  assert.equal(apiAdvice(soon, []).href, `https://watch.scriptsold.com/calendar/${soon.id}/`);
});

test('the alert: the places come from the subscriber\'s own projects, with one query, and never from another person\'s', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  const me = await addSubscriber(t, 'a@example.com', { services: ['clearbit-logo'] });
  const other = await addSubscriber(t, 'b@example.com', { services: ['clearbit-logo'] });
  const add = (sub, name, result) => t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'repo', ?, ?, '{}', ?, ?, 0, ?, ?)").bind(sub, name, name, result, DAY, DAY, DAY).run();
  await add(me, 'acme/shop', JSON.stringify({ v: 2, items: [item(), { key: 'npm:x@1', kind: 'package', name: 'x' }] }));
  await add(me, 'acme/empty', null);
  await add(other, 'secret/other', JSON.stringify({ v: 2, items: [item()] }));
  const ev = await addEvent(t, 'clearbit-logo', 'update');
  const id = await queueEmail(t.ctx, { to: 'a@example.com', subscriberId: me, kind: 'alert', payload: { eventIds: [ev] } });
  const row = t.db.row(id ? 'SELECT * FROM outbox WHERE id = ?' : 'SELECT * FROM outbox ORDER BY id DESC LIMIT 1', ...(id ? [id] : []));
  t.db.resetStats();
  const mail = await renderRow(t.ctx, row);
  assert.ok(t.db.stats.queries <= 2, `the events with the projects, and the services: ${t.db.stats.queries}`);
  assert.match(mail.text, /Where you use it: acme\/shop \(https:\/\/scriptsold\.com\/projects\/#p-1\)\. This is the call that fetches company logos\./);
  assert.match(mail.text, /- src\/Logo\.jsx, line 12 \(https:\/\/github\.com\/acme\/shop\/blob\/HEAD\/src\/Logo\.jsx#L12\)/);
  assert.match(mail.text, /What to do: See what to use instead of Clearbit Logo API \(https:\/\/watch\.scriptsold\.com\/service\/clearbit-logo\/#replace-with\)\./);
  assert.ok(!mail.text.includes('secret/other') && !mail.html.includes('secret/other'));
  const items = mail.webhookItems.map(alertItem);
  assert.equal(items[0].where_you_use_it[0].places[0].url, 'https://github.com/acme/shop/blob/HEAD/src/Logo.jsx#L12');
  const slack = webhookBody('https://hooks.slack.com/services/T/B/x', { type: 'alert', items }, 'https://watch.scriptsold.com');
  assert.match(slack, /Where you use it: .*src\/Logo\.jsx, line 12.*What to do: /s);
});

test('a project item: places, sentence and advice; a runtime and its link name the same version', () => {
  const look = lookups(REGISTRY, { apis: REPLACEMENT_OPTIONS });
  const a = answersOf(item(), project(), look);
  assert.deepEqual(a.places, [{ text: 'src/Logo.jsx, line 12', href: 'https://github.com/acme/shop/blob/HEAD/src/Logo.jsx#L12' }]);
  const rt = answersOf({ key: 'runtime:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'ended', where: '.nvmrc', fix: 'move to nodejs 26', target: '24', url: 'https://endoflife.date/nodejs' }, project(), look);
  assert.equal(rt.does, 'This is the version of Node.js your code asks for.');
  assert.equal(rt.advice.text, 'Move to Node.js 24 or newer.');
  assert.match(rt.advice.href, /from=18&to=24$/);
  const pkg = answersOf(item({ key: 'api:proxycurl', where: 'package proxycurl', installed: '1.0.2', places: undefined }), project({ kind: 'manifest', name: 'package.json' }), look);
  assert.equal(pkg.places[0].text, 'the package proxycurl 1.0.2');
  assert.equal(answersOf({ kind: 'package', key: 'npm:x@1', name: 'x', version: '1', status: 'ok' }, project(), look).advice, null);
});

test('the Projects page and the shared page carry the same answers, only on what needs a look', () => {
  const p = withItem({ inputs_json: '{}', result_json: JSON.stringify({ v: 2, checked_at: DAY, notes: [], items: [item(), { key: 'npm:ok@1', kind: 'package', name: 'ok', version: '1', status: 'ok', where: 'package.json' }] }) });
  const s = summary(p, { full: true });
  assert.equal(s.items[0].answers.places[0].text, 'src/Logo.jsx, line 12');
  assert.equal(s.items[1].answers, undefined);
  const html = renderSharePage(p, 'x'.repeat(43));
  const page = typeof html === 'string' ? html : html.body || '';
  if (typeof page === 'string') assert.match(page, /What to do: <a href="https:\/\/watch\.scriptsold\.com\/service\/clearbit-logo\/#replace-with"/);
  assert.match(readFileSync(new URL('../public/projects/projects.js', import.meta.url), 'utf8'), /Where you use it: /);
});

test('a deprecated package is news once: the day we looked is no end date', () => {
  const a = { key: 'npm:request@2', kind: 'package', name: 'request', version: '2', status: 'deprecated', date: '2026-12-01' };
  assert.deepEqual(diffItems([a], [{ ...a, date: '2026-12-08' }]), []);
  const e = { ...a, status: 'scheduled' };
  assert.equal(diffItems([e], [{ ...e, date: '2027-01-08' }]).length, 1, 'an end date that moves is');
  assert.ok(!/\.\.|\(2026/.test(changeLine({ type: 'new', what: 'request 2', to: 'deprecated', date: '2026-12-01', note: 'use something else.' })));
});

test('the scan page keeps the service in mind and marks the box as the first thing to do', () => {
  const js = readFileSync(new URL('../public/scan/scan.js', import.meta.url), 'utf8');
  assert.match(js, /get\('service'\)/);
  assert.match(js, /classList\.add\('jump-first'\)/);
  assert.match(readFileSync(new URL('../public/scan/look-for.js', import.meta.url), 'utf8'), /"clearbit-logo": "logo\.clearbit\.com"/);
});

test('look-notes: lists the open notes and closes only by number', () => {
  assert.match(sqlFor('list'), /WHERE done_at IS NULL/);
  assert.match(sqlFor('done', ['3', '4'], 'NOW'), /WHERE id IN \(3,4\) AND done_at IS NULL$/);
  for (const bad of [[], ['x'], ['1); --'], ['0']]) assert.equal(sqlFor('done', bad, 'NOW'), null);
  assert.equal(sqlFor('other', ['1'], 'NOW'), null);
});
