// Runs the page scripts against the generated pages in a small fake DOM, with a fake fetch that records every request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHtml } from './helpers/fake-dom.js';
import { sniff, parsePackageJson, parseRequirements, matchPackages, normalizePypi } from '../public/lib/deps.js';
import { analyse } from '../public/paste.js';
import { init as initApp } from '../public/app.js';
import { init as initConfirm } from '../public/confirm.js';
import { init as initSignin } from '../public/signin.js';
import { init as initManage } from '../public/manage.js';
import { init as initService, WORDS } from '../public/service.js';
import { handle } from '../src/worker.js';
import { makeTestCtx } from './helpers/ctx.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const registry = JSON.parse(read('public', 'registry.json'));
const flush = () => new Promise((r) => setTimeout(r, 0));

// A fake browser window. routes maps "METHOD /path" to a body object, or a function (init) => { status, body }.
function makeWin(routes = {}, hash = '') {
  const calls = [];
  const replaced = [];
  const win = {
    calls,
    replaced,
    assigned: [],
    location: { hash, pathname: '/x', assign(p) { win.assigned.push(p); } },
    history: { replaceState: (a, b, url) => replaced.push(url) },
    async fetch(url, init = {}) {
      const method = init.method || 'GET';
      calls.push({ method, url, init, body: init.body });
      let r = routes[`${method} ${url}`];
      if (typeof r === 'function') r = r(init);
      if (r === undefined) r = { status: 404, body: { error: 'nope' } };
      if (r === 'network') throw new TypeError('fetch failed');
      const status = r.status ?? 200;
      return { ok: status >= 200 && status < 300, status, json: async () => r.body ?? {} };
    },
  };
  return win;
}
const page = (file) => parseHtml(read('public', file));
const click = (el) => el.dispatch('click');
const REG = { 'GET /registry.json': { body: registry } };

// ---------- dependency files ----------
test('sniff tells code, package.json and requirements.txt apart', () => {
  assert.equal(sniff('{"name":"a","version":"1.0.0","dependencies":{"x":"1"}}'), 'package.json');
  assert.equal(sniff('{"dependencies":{"x":"1"}}'), 'package.json');
  assert.equal(sniff('{"a": 1}'), 'code');
  assert.equal(sniff('requests==2.31.0\n# comment\nproxycurl>=1.0\n'), 'requirements.txt');
  assert.equal(sniff('-r base.txt\nflask\n'), 'requirements.txt');
  assert.equal(sniff('import requests\nr = requests.get("https://example.com")'), 'code');
  assert.equal(sniff('x = 1'), 'code');
  assert.equal(sniff(''), 'code');
});

test('package.json: all four dependency sections are read, names lower-cased', () => {
  const text = JSON.stringify({ dependencies: { Proxycurl: '^1' }, devDependencies: { a: '1' }, peerDependencies: { b: '1' }, optionalDependencies: { clearbit: '1' } });
  assert.deepEqual(parsePackageJson(text).map((p) => [p.name, p.section]), [['proxycurl', 'dependencies'], ['a', 'devDependencies'], ['b', 'peerDependencies'], ['clearbit', 'optionalDependencies']]);
  assert.deepEqual(parsePackageJson('not json'), []);
});

test('requirements.txt: version marks, extras, markers, comments, options, case and separators are handled', () => {
  const text = ['# top', '', '-r other.txt', '--index-url https://example.com/simple', 'Proxycurl==1.2.3', 'Clear_bit>=2 ; python_version > "3"', 'clearbit[extra]~=1.0  # note', 'git+https://example.com/x.git', 'flask'].join('\n');
  assert.deepEqual(parseRequirements(text), [{ name: 'proxycurl', line: 5 }, { name: 'clear-bit', line: 6 }, { name: 'clearbit', line: 7 }, { name: 'flask', line: 9 }]);
  assert.equal(normalizePypi('Foo.Bar_baz'), 'foo-bar-baz');
});

test('package names match the two services that record them, with the reason, and nothing else matches', () => {
  const pj = analyse(JSON.stringify({ dependencies: { proxycurl: '1', express: '4' }, devDependencies: { clearbit: '2' } }), registry);
  assert.equal(pj.kind, 'package.json');
  assert.deepEqual(pj.matches.map((m) => m.id).sort(), ['clearbit-enrichment', 'proxycurl']);
  assert.deepEqual(pj.matches.find((m) => m.id === 'proxycurl').reasons, ['package "proxycurl" in dependencies']);
  const rq = analyse('Proxycurl==1.0\nrequests\n', registry);
  assert.equal(rq.kind, 'requirements.txt');
  assert.deepEqual(rq.matches, [{ id: 'proxycurl', name: 'Proxycurl', reasons: ['package "proxycurl" on line 1'] }]);
  assert.deepEqual(analyse('{"dependencies":{"express":"4"}}', registry).matches, []);
  assert.deepEqual(analyse('requests\nflask\n', registry).matches, []);
  assert.equal(registry.apis.filter((a) => a.packages).length, 2, 'the limit the page states');
  assert.deepEqual(matchPackages('package.json', [{ name: 'proxycurl', section: 'dependencies' }], [{ id: 'z', name: 'Z', packages: null }]), []);
});

test('code is matched by the engine, with line numbers that start at 1', () => {
  const code = 'import requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin", headers={"Authorization": "Bearer x"})\n';
  const r = analyse(code, registry);
  assert.equal(r.kind, 'code');
  assert.equal(r.matches[0].id, 'proxycurl');
  assert.match(r.matches[0].reasons[0], /^line 2: host nubela\.co/);
  assert.deepEqual(analyse('console.log("hello")', registry).matches, []);
});

// ---------- the home page ----------
const MARKER = 'PASTE-MARKER-7f3a9c';
function home(routes = {}, hash = '') {
  const doc = page('index.html');
  const win = makeWin({ ...REG, ...routes }, hash);
  initApp(doc, win);
  return { doc, win, $: (id) => doc.getElementById(id) };
}
const boxFor = (doc, id) => doc.querySelector('input[data-service]') && doc.querySelectorAll('input[data-service]').find((b) => b.getAttribute('data-service') === id);

test('home: the search filters the list and says when nothing matches', () => {
  const { doc, $ } = home();
  const search = $('search');
  search.value = 'proxy';
  search.dispatch('input');
  const shown = doc.querySelectorAll('li[data-id]').filter((li) => !li.hidden).map((li) => li.getAttribute('data-id'));
  assert.deepEqual(shown, ['proxycurl']);
  search.value = 'zzzz';
  search.dispatch('input');
  assert.equal($('no-match').hidden, false);
  search.value = '';
  search.dispatch('input');
  assert.equal(doc.querySelectorAll('li[data-id]').filter((li) => li.hidden).length, 0);
});

test('home: the count follows the ticks, and a link from a service page ticks that service', () => {
  const { doc, $ } = home({}, '#watch=proxycurl');
  assert.equal($('selected-count').textContent, '1 service chosen');
  boxFor(doc, 'bing-search').checked = true;
  boxFor(doc, 'bing-search').dispatch('change');
  assert.equal($('selected-count').textContent, '2 services chosen');
});

test('home: the paste check ticks the matches, shows why, and the page never sends the pasted text anywhere', async () => {
  const { doc, win, $ } = home();
  $('paste-text').value = `// ${MARKER}\nimport requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")\n`;
  await click($('paste-run'));
  await flush();
  assert.equal(boxFor(doc, 'proxycurl').checked, true);
  assert.match($('paste-result').textContent, /Found 1 watched service/);
  assert.match($('paste-result').textContent, /Proxycurl: line 3/);
  // a person can untick and tick others
  boxFor(doc, 'proxycurl').checked = false;
  boxFor(doc, 'bing-search').checked = true;
  boxFor(doc, 'bing-search').dispatch('change');
  // submit
  $('email').value = 'me@example.com';
  win.routes = null;
  const ok = makeWin({ ...REG, 'POST /api/subscribe': { status: 202, body: { ok: true, message: 'If that address can receive email, we are sending a link now.' } } });
  initApp(doc, ok);
  await $('watch-form').dispatch('submit');
  await flush();
  const all = [...win.calls, ...ok.calls];
  for (const c of all) assert.ok(!JSON.stringify(c).includes(MARKER), `request to ${c.url} carries the pasted text`);
  assert.deepEqual(all.map((c) => `${c.method} ${c.url}`).filter((x, i, a) => a.indexOf(x) === i).sort(), ['GET /registry.json', 'POST /api/subscribe']);
  const sent = JSON.parse(ok.calls.find((c) => c.url === '/api/subscribe').body);
  assert.deepEqual(sent, { email: 'me@example.com', services: ['bing-search'] });
});

test('home: a package.json and "nothing found" are reported, and "nothing found" never says the code is safe', async () => {
  const { doc, $ } = home();
  $('paste-text').value = JSON.stringify({ dependencies: { proxycurl: '1', clearbit: '1' } });
  await click($('paste-run'));
  await flush();
  assert.equal(boxFor(doc, 'proxycurl').checked && boxFor(doc, 'clearbit-enrichment').checked, true);
  $('paste-text').value = 'console.log("hi")';
  await click($('paste-run'));
  await flush();
  const t = $('paste-result').textContent;
  assert.match(t, /^No watched service was found\. Only listed services are watched/);
  assert.match(t, /does not mean your code is safe/);
});

test('home: errors are shown next to the field, in an alert, and nothing is sent when the form is incomplete', async () => {
  const { doc, win, $ } = home();
  await $('watch-form').dispatch('submit');
  assert.match($('result').textContent, /Choose at least one service/);
  assert.equal($('result').childNodes[0].getAttribute('role'), 'alert');
  boxFor(doc, 'proxycurl').checked = true;
  $('email').value = 'not-an-address';
  await $('watch-form').dispatch('submit');
  assert.equal($('email-error').hidden, false);
  assert.match($('email-error').textContent, /valid email address/);
  assert.equal(win.calls.filter((c) => c.url === '/api/subscribe').length, 0);
});

test('home: the server answer is shown, and a server error or a network error is explained', async () => {
  const { doc, win, $ } = home({ 'POST /api/subscribe': { status: 429, body: { error: 'Too many requests from this network. Try again in an hour.' } } });
  boxFor(doc, 'proxycurl').checked = true;
  $('email').value = 'me@example.com';
  await $('watch-form').dispatch('submit');
  assert.match($('result').textContent, /Too many requests/);
  const down = home({ 'POST /api/subscribe': 'network' });
  boxFor(down.doc, 'proxycurl').checked = true;
  down.$('email').value = 'me@example.com';
  await down.$('watch-form').dispatch('submit');
  assert.match(down.$('result').textContent, /could not be reached/);
  void win;
});

test('home: the request form sends only a name and an address, and shows errors by the field', async () => {
  const { $, win } = home({ 'POST /api/requests': (init) => (JSON.parse(init.body).name === 'x' ? { status: 400, body: { error: 'Enter the name of the service, 2 to 100 characters.' } } : { status: 201, body: { ok: true } }) });
  $('req-name').value = 'x';
  await $('request-form').dispatch('submit');
  assert.match($('req-name-error').textContent, /name of the service/);
  $('req-name').value = 'Some API';
  $('req-url').value = 'https://example.com/notice';
  await $('request-form').dispatch('submit');
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { name: 'Some API', url: 'https://example.com/notice' });
  assert.match($('request-result').textContent, /Only the name and address you typed were stored/);
});

// ---------- confirm and sign-in ----------
const TOKEN = '12.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOP0';
test('confirm: nothing is sent until the button is pressed; the token goes in the body; the fragment is cleared', async () => {
  const doc = page('confirm.html');
  const win = makeWin({ 'POST /api/confirm': { body: { ok: true, watches: [{}, {}] } } }, `#${TOKEN}`);
  initConfirm(doc, win);
  assert.equal(win.calls.length, 0);
  assert.equal(doc.getElementById('confirm-btn').hidden, false);
  await click(doc.getElementById('confirm-btn'));
  assert.equal(win.calls.length, 1);
  assert.deepEqual(JSON.parse(win.calls[0].body), { token: TOKEN });
  assert.ok(!win.calls[0].url.includes(TOKEN), 'not in the address');
  assert.deepEqual(win.replaced, ['/x']);
  assert.match(doc.getElementById('confirm-result').textContent, /You are confirmed.*any of the 2 services/);
  assert.equal(doc.getElementById('confirm-after').hidden, false);
});

test('confirm: no link, and an expired link, explain what to do', async () => {
  const none = page('confirm.html');
  initConfirm(none, makeWin({}, ''));
  assert.equal(none.getElementById('confirm-btn').hidden, true);
  assert.equal(none.getElementById('confirm-missing').hidden, false);
  const doc = page('confirm.html');
  const win = makeWin({ 'POST /api/confirm': { status: 400, body: { error: 'This link has expired or was already used. Ask for a new one.' } } }, `#${TOKEN}`);
  initConfirm(doc, win);
  await click(doc.getElementById('confirm-btn'));
  assert.match(doc.getElementById('confirm-result').textContent, /expired or was already used/);
  assert.equal(doc.getElementById('confirm-result').childNodes[0].getAttribute('role'), 'alert');
  assert.equal(doc.getElementById('confirm-missing').hidden, false);
});

test('sign-in: asking for a link, the neutral answer, the link button, and the move to the list page', async () => {
  const ask = page('signin.html');
  const w1 = makeWin({ 'POST /api/signin': { status: 202, body: { ok: true, message: 'If that address can receive email, we are sending a link now.' } } });
  initSignin(ask, w1);
  assert.equal(ask.getElementById('signin-link').hidden, true);
  ask.getElementById('signin-email').value = 'bad';
  await ask.getElementById('signin-form').dispatch('submit');
  assert.equal(w1.calls.length, 0);
  assert.equal(ask.getElementById('signin-error').hidden, false);
  ask.getElementById('signin-email').value = 'me@example.com';
  await ask.getElementById('signin-form').dispatch('submit');
  assert.match(ask.getElementById('signin-result').textContent, /we are sending a link/);
  const use = page('signin.html');
  const w2 = makeWin({ 'POST /api/session': { body: { ok: true } } }, `#${TOKEN}`);
  initSignin(use, w2);
  assert.equal(use.getElementById('signin-ask').hidden, true);
  assert.equal(w2.calls.length, 0);
  await click(use.getElementById('signin-btn'));
  assert.deepEqual(JSON.parse(w2.calls[0].body), { token: TOKEN });
  assert.deepEqual(w2.assigned, ['/manage']);
  assert.deepEqual(w2.replaced, ['/x']);
});

// ---------- manage ----------
const ME = { email: 'me@example.com', watches: [{ id: 'proxycurl', name: 'Proxycurl', status: 'ended', date: '2025-07-04' }], sent: [{ sent_at: '2026-12-02T01:05:00.000Z', items: [{ service: 'Proxycurl', change: 'New end date' }] }] };
test('manage: signed out shows the sign-in link; signed in shows the list, what was sent, and changes it', async () => {
  const out = page('manage.html');
  initManage(out, makeWin({ 'GET /api/me': { status: 401, body: { error: 'Sign in to see your list.' } } }));
  await flush();
  assert.equal(out.getElementById('manage-signedout').hidden, false);
  assert.equal(out.getElementById('manage-signedin').hidden, true);

  const doc = page('manage.html');
  const win = makeWin({
    ...REG,
    'GET /api/me': { body: ME },
    'POST /api/watch': (init) => ({ body: { ok: true, watches: JSON.parse(init.body).add ? [...ME.watches, { id: 'bing-search', name: 'Bing Search', status: 'ended', date: '2025-08-11' }] : [] } }),
  });
  initManage(doc, win);
  await flush();
  await flush();
  assert.equal(doc.getElementById('manage-signedin').hidden, false);
  assert.equal(doc.getElementById('manage-email').textContent, 'me@example.com');
  assert.match(doc.getElementById('watch-list').textContent, /Proxycurl \(ended 2025-07-04\)/);
  assert.match(doc.getElementById('sent-list').textContent, /2026-12-02: Proxycurl\. New end date/);
  const options = doc.getElementById('add-select').childNodes.map((o) => o.getAttribute('value'));
  assert.ok(options.includes('bing-search') && !options.includes('proxycurl'));
  doc.getElementById('add-select').value = 'bing-search';
  await click(doc.getElementById('add-btn'));
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { add: ['bing-search'] });
  assert.match(doc.getElementById('watch-list').textContent, /Bing Search/);
  await click(doc.querySelector('button[data-remove]'));
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { remove: ['proxycurl'] });
  assert.equal(doc.getElementById('watch-empty').hidden, false);
});

test('manage: deleting the account needs the box ticked first; a stranger\u2019s text is shown as text', async () => {
  const doc = page('manage.html');
  const win = makeWin({ ...REG, 'GET /api/me': { body: { ...ME, email: '<b>x</b>@example.com' } }, 'DELETE /api/me': { body: { ok: true } }, 'POST /api/logout': { body: { ok: true } } });
  initManage(doc, win);
  await flush();
  await flush();
  assert.equal(doc.getElementById('manage-email').textContent, '<b>x</b>@example.com');
  await click(doc.getElementById('delete-btn'));
  assert.equal(win.calls.filter((c) => c.method === 'DELETE').length, 0);
  assert.match(doc.getElementById('manage-error').textContent, /Tick the box/);
  doc.getElementById('delete-ok').checked = true;
  await click(doc.getElementById('delete-btn'));
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { confirm: true });
  assert.match(doc.getElementById('manage-result').textContent, /deleted/);
  assert.equal(doc.getElementById('manage-signedin').hidden, true);
  await click(doc.getElementById('logout-btn'));
  assert.equal(win.calls.at(-1).url, '/api/logout');
});

// ---------- service page and the rechecks route ----------
test('service page: fills in the last re-check, and stays as it is when there is none', async () => {
  const doc = page('service/proxycurl/index.html');
  initService(doc, makeWin({ 'GET /api/rechecks': { body: { checks: { proxycurl: { result: 'unchanged', checked_at: '2026-12-01T03:10:00.000Z' } } } } }));
  await flush();
  assert.equal(doc.getElementById('recheck').textContent, 'Source re-checked 2026-12-01: the page is unchanged.');
  const none = page('service/proxycurl/index.html');
  initService(none, makeWin({ 'GET /api/rechecks': { body: { checks: {} } } }));
  await flush();
  assert.match(none.getElementById('recheck').textContent, /no result yet/);
  for (const k of ['unchanged', 'changed', 'moved', 'dead', 'blocked', 'unreachable', 'skipped']) assert.ok(WORDS[k]);
});

test('GET /api/rechecks returns the latest result of each service, with no-store, and nothing about a person', async () => {
  const t = await makeTestCtx();
  const ins = (id, run, result, at) => t.db.prepare('INSERT INTO source_checks (service_id, run_id, checked_at, result) VALUES (?, ?, ?, ?)').bind(id, run, at, result).run();
  await ins('proxycurl', 'a', 'changed', '2026-11-01T03:00:00.000Z');
  await ins('proxycurl', 'b', 'unchanged', '2026-12-01T03:00:00.000Z');
  await ins('bing-search', 'b', 'dead', '2026-12-01T03:05:00.000Z');
  const res = await handle(t.ctx, new Request('https://watch.scriptsold.com/api/rechecks'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { checks: { proxycurl: { result: 'unchanged', checked_at: '2026-12-01T03:00:00.000Z' }, 'bing-search': { result: 'dead', checked_at: '2026-12-01T03:05:00.000Z' } } });
});
