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
// Row 5992: the home and manage tables list the APIs; the AI model retirements in registry.json are not rows there.
const browserFile = JSON.parse(read('public', 'registry.json'));
const registry = { ...browserFile, apis: browserFile.apis.filter((a) => !a.retirement) };
const flush = () => new Promise((r) => setTimeout(r, 0));

// A fake browser window. routes maps "METHOD /path" to a body object, or a function (init) => { status, body }.
function makeWin(routes = {}, hash = '') {
  const calls = [];
  const replaced = [];
  const win = {
    calls,
    replaced,
    assigned: [],
    replacedTo: [],
    location: { hash, pathname: '/x', assign(p) { win.assigned.push(p); }, replace(p) { win.replacedTo.push(p); } },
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
  assert.equal(registry.apis.filter((a) => a.packages).length, 20, 'the limit the page states');
  assert.deepEqual(matchPackages('package.json', [{ name: 'proxycurl', section: 'dependencies' }], [{ id: 'z', name: 'Z', packages: null }]), []);
});

test('install commands are matched by package name (pip, npm, pnpm, yarn), versions and flags dropped', () => {
  assert.deepEqual(analyse('pip install -U proxycurl==2.1', registry).matches.map((m) => [m.id, m.reasons[0]]), [['proxycurl', 'package "proxycurl" in the install command']]);
  assert.deepEqual(analyse('npm i --save clearbit@1.3.0', registry).matches.map((m) => m.id), ['clearbit-enrichment']);
  assert.deepEqual(analyse('yarn add clearbit', registry).matches.map((m) => m.id), ['clearbit-enrichment']);
  assert.deepEqual(analyse('npm install express', registry).matches, []);
});

test('code is matched by the engine, with line numbers that start at 1', () => {
  const code = 'import requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin", headers={"Authorization": "Bearer x"})\n';
  const r = analyse(code, registry);
  assert.equal(r.kind, 'code');
  assert.equal(r.matches[0].id, 'proxycurl');
  assert.match(r.matches[0].reasons[0], /^line 2: host nubela\.co/);
  assert.deepEqual(analyse('console.log("hello")', registry).matches, []);
});

// ---------- the header (every page) ----------
const NEUTRAL_MSG = 'If that address can receive email, we are sending a link now.';
test('header: Sign up opens a small dialog, sends only the address (and what is ticked), and shows the neutral answer', async () => {
  const doc = page('about.html');
  const win = makeWin({ 'POST /api/subscribe': { status: 202, body: { ok: true, message: NEUTRAL_MSG } }, 'GET /api/whoami': { status: 401, body: { error: 'Not signed in.' } } });
  const { initHeader } = await import('../public/lib/header.js');
  initHeader(doc, win);
  await flush();
  assert.equal(doc.getElementById('acct-out').hidden, false);
  assert.equal(doc.getElementById('acct-in').hidden, true);
  const ev = await doc.getElementById('open-signup').dispatch('click');
  assert.equal(ev.defaultPrevented, true, 'the link does not navigate when scripts run');
  assert.ok(doc.getElementById('dlg-signup').hasAttribute('open'));
  doc.getElementById('signup-email').value = 'bad';
  await doc.getElementById('signup-form').dispatch('submit');
  assert.match(doc.getElementById('signup-error').textContent, /valid email address/);
  assert.equal(win.calls.filter((c) => c.url === '/api/subscribe').length, 0);
  doc.getElementById('signup-email').value = 'me@example.com';
  await doc.getElementById('signup-form').dispatch('submit');
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.url === '/api/subscribe').body), { email: 'me@example.com', services: [] });
  assert.equal(doc.getElementById('signup-result').textContent, NEUTRAL_MSG);
});

test('header: Sign in sends the address to /api/signin and shows the same neutral answer', async () => {
  const doc = page('privacy.html');
  const win = makeWin({ 'POST /api/signin': { status: 202, body: { ok: true, message: NEUTRAL_MSG } } });
  const { initHeader } = await import('../public/lib/header.js');
  initHeader(doc, win);
  await doc.getElementById('open-signin').dispatch('click');
  assert.ok(doc.getElementById('dlg-signin').hasAttribute('open'));
  doc.getElementById('signin-email').value = 'me@example.com';
  await doc.getElementById('signin-form').dispatch('submit');
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.url === '/api/signin').body), { email: 'me@example.com' });
  assert.equal(doc.getElementById('signin-result').textContent, NEUTRAL_MSG);
  await doc.querySelectorAll('button[data-close]').find((x) => x.getAttribute('data-close') === 'dlg-signin').dispatch('click');
  assert.ok(!doc.getElementById('dlg-signin').hasAttribute('open'));
});

test('header: signed in shows the address and Sign out instead; Sign out ends the session', async () => {
  const doc = page('calendar/index.html');
  const win = makeWin({ 'GET /api/whoami': { body: { email: 'me@example.com' } }, 'POST /api/logout': { body: { ok: true } } });
  const { initHeader } = await import('../public/lib/header.js');
  const h = initHeader(doc, win);
  assert.equal(await h.whoami, 'me@example.com');
  assert.equal(doc.getElementById('acct-out').hidden, true);
  assert.equal(doc.getElementById('acct-in').hidden, false);
  assert.equal(doc.getElementById('acct-email').textContent, 'me@example.com');
  assert.match(doc.getElementById('acct-email').getAttribute('aria-label'), /^me@example\.com: /);
  await doc.getElementById('sign-out').dispatch('click');
  assert.equal(win.calls.at(-1).url, '/api/logout');
  assert.equal(doc.getElementById('acct-out').hidden, false);
});

// ---------- the home page ----------
const MARKER = 'PASTE-MARKER-7f3a9c';
function home(routes = {}, hash = '') {
  const doc = page('index.html');
  const win = makeWin({ ...REG, ...routes }, hash);
  initApp(doc, win);
  return { doc, win, $: (id) => doc.getElementById(id) };
}
const boxFor = (doc, id) => doc.querySelectorAll('input[data-service]').find((b) => b.getAttribute('data-service') === id);
const shownIds = (doc) => doc.querySelectorAll('tr[data-id]').filter((tr) => !tr.hidden).map((tr) => tr.getAttribute('data-id'));
const type = async (doc, text) => { doc.getElementById('q').value = text; await doc.getElementById('q').dispatch('input'); await flush(); await flush(); };

test('home: typing a name filters the table live, and says when nothing matches', async () => {
  const { doc, $ } = home();
  await type(doc, 'proxy');
  assert.deepEqual(shownIds(doc), ['proxycurl']);
  await type(doc, 'zzzz');
  assert.equal($('no-match').hidden, false);
  assert.deepEqual(shownIds(doc), []);
  await type(doc, '');
  assert.equal(shownIds(doc).length, registry.apis.length);
  assert.equal($('no-match').hidden, true);
});

test('home: ticking shows the bar with the count; Sign up to watch these opens the dialog and sends exactly those', async () => {
  const { doc, win, $ } = home({ 'POST /api/subscribe': { status: 202, body: { ok: true, message: NEUTRAL_MSG } } }, '#watch=proxycurl');
  await flush();
  assert.equal($('pick-bar').hidden, false);
  assert.equal($('selected-count').textContent, '1 chosen');
  boxFor(doc, 'bing-search').checked = true;
  await boxFor(doc, 'bing-search').dispatch('change');
  assert.equal($('selected-count').textContent, '2 chosen');
  await $('pick-go').dispatch('click');
  assert.ok($('dlg-signup').hasAttribute('open'));
  assert.match($('signup-intro').textContent, /^2 APIs are chosen/);
  $('signup-email').value = 'me@example.com';
  await $('signup-form').dispatch('submit');
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.url === '/api/subscribe').body), { email: 'me@example.com', services: ['proxycurl', 'bing-search'] });
  await $('pick-clear').dispatch('click');
  assert.equal($('pick-bar').hidden, true);
});

test('home: signed in, the bar adds the ticked APIs straight to the list', async () => {
  const { doc, win, $ } = home({ 'GET /api/whoami': { body: { email: 'me@example.com' } }, 'POST /api/watch': { body: { ok: true, watches: [] } } });
  await flush(); await flush();
  boxFor(doc, 'proxycurl').checked = true;
  await boxFor(doc, 'proxycurl').dispatch('change');
  assert.equal($('pick-go').textContent, 'Add to my list');
  await $('pick-go').dispatch('click');
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.url === '/api/watch').body), { add: ['proxycurl'] });
  assert.match($('q-result').textContent, /Added 1 to your list/);
});

test('home: pasted code ticks the matches and shows why, and nothing typed or pasted ever reaches a request', async () => {
  const { doc, win, $ } = home({ 'POST /api/subscribe': { status: 202, body: { ok: true, message: NEUTRAL_MSG } } });
  await type(doc, `// ${MARKER}\nimport requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")\n`);
  assert.equal(boxFor(doc, 'proxycurl').checked, true);
  assert.deepEqual(shownIds(doc), ['proxycurl']);
  assert.match($('q-result').textContent, /Found 1 watched API, ticked: Proxycurl \(line 3/);
  assert.equal($('q').getAttribute('rows'), '4', 'the field grows to show the code');
  await type(doc, `${MARKER} search`);
  await $('pick-go').dispatch('click');
  $('signup-email').value = 'me@example.com';
  await $('signup-form').dispatch('submit');
  for (const c of win.calls) assert.ok(!JSON.stringify(c).includes(MARKER), `request to ${c.url} carries what was typed or pasted`);
  assert.deepEqual([...new Set(win.calls.map((c) => `${c.method} ${c.url}`))].sort(), ['GET /api/whoami', 'GET /registry.json', 'POST /api/subscribe']);
});

test('home: a package.json and an install command are matched; "nothing found" never says the code is safe', async () => {
  const { doc, $ } = home();
  await type(doc, JSON.stringify({ dependencies: { proxycurl: '1', clearbit: '1' } }));
  assert.equal(boxFor(doc, 'proxycurl').checked && boxFor(doc, 'clearbit-enrichment').checked, true);
  assert.equal($('pkg-note').hidden, false, 'the limit of package matching is stated');
  await type(doc, 'pip install proxycurl');
  assert.deepEqual(shownIds(doc), ['proxycurl'], 'a search with no name match is tried as code');
  await type(doc, 'console.log("hi")');
  const t = $('q-result').textContent;
  assert.match(t, /^No watched API was found\. Only listed APIs are watched/);
  assert.match(t, /does not mean your code is safe/);
  assert.equal(shownIds(doc).length, registry.apis.length);
});

test('home: More opens the details of that API from the registry, as text', async () => {
  const { doc, $ } = home();
  await doc.querySelectorAll('button[data-more]').find((b) => b.getAttribute('data-more') === 'lusha-person-v2').dispatch('click');
  await flush();
  assert.ok($('dlg-more').hasAttribute('open'));
  const text = $('more-body').textContent;
  assert.match(text, /^Lusha Person API v2/);
  assert.match(text, /retirement date 2026-11-30 passed; no shutdown confirmed by vendor/);
  assert.match(text, /docs\.lusha\.com read on 2026-11-30/);
  assert.match(text, /FoxAPIs has a matching endpoint/);
  assert.match(text, /Lusha API V3/);
  const links = $('more-body').querySelectorAll('a').map((x) => x.getAttribute('href'));
  for (const h of ['/service/lusha-person-v2/', '/calendar/lusha-person-v2/', '/calendar/lusha-person-v2.ics', 'https://foxapis.com/signup?from=scriptsold']) assert.ok(links.includes(h), h);
  for (const l of $('more-body').querySelectorAll('a')) assert.ok(l.getAttribute('title') && l.getAttribute('aria-label').includes(l.textContent), l.getAttribute('href'));
  // Row 5925: yahoo-boss now cites Yahoo's own notice and names YPA, so a press source is alexa-awis and no replacement is x-v11-search.
  await doc.querySelectorAll('button[data-more]').find((b) => b.getAttribute('data-more') === 'alexa-awis').dispatch('click');
  await flush();
  assert.match($('more-body').textContent, /Source/);
  await doc.querySelectorAll('button[data-more]').find((b) => b.getAttribute('data-more') === 'x-v11-search').dispatch('click');
  await flush();
  assert.match($('more-body').textContent, /No FoxAPIs equivalent is known/);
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
  assert.match($('request-result').textContent, /only the name and address you typed/);
});

// ---------- confirm and sign-in ----------
const TOKEN = '12.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOP0';
test('confirm: nothing is sent until the button is pressed; the token goes in the body; then the list page opens', async () => {
  const doc = page('confirm.html');
  const win = makeWin({ 'POST /api/confirm': { body: { ok: true, watches: [] } } }, `#${TOKEN}`);
  initConfirm(doc, win);
  assert.equal(win.calls.filter((c) => c.url === '/api/confirm').length, 0);
  assert.equal(doc.getElementById('confirm-btn').hidden, false);
  await click(doc.getElementById('confirm-btn'));
  const call = win.calls.find((c) => c.url === '/api/confirm');
  assert.deepEqual(JSON.parse(call.body), { token: TOKEN });
  assert.ok(!call.url.includes(TOKEN), 'not in the address');
  assert.deepEqual(win.replaced, ['/x'], 'the fragment is cleared');
  assert.deepEqual(win.assigned, ['/manage#welcome']);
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
  assert.equal(doc.getElementById('confirm-missing').hidden, false);
  assert.deepEqual(win.assigned, []);
});

test('/signin: the page form sends a link; an old /signin#<token> link is sent on to /manage', async () => {
  const ask = page('signin.html');
  const w1 = makeWin({ 'POST /api/signin': { status: 202, body: { ok: true, message: NEUTRAL_MSG } } });
  initSignin(ask, w1);
  ask.getElementById('page-signin-email').value = 'me@example.com';
  await ask.getElementById('page-signin-form').dispatch('submit');
  assert.deepEqual(JSON.parse(w1.calls.find((c) => c.url === '/api/signin').body), { email: 'me@example.com' });
  assert.equal(ask.getElementById('page-signin-result').textContent, NEUTRAL_MSG);
  const old = page('signin.html');
  const w2 = makeWin({}, `#${TOKEN}`);
  initSignin(old, w2);
  assert.deepEqual(w2.replacedTo, [`/manage#signin=${TOKEN}`]);
  assert.equal(w2.calls.length, 0);
});

// ---------- manage ----------
const ME = { email: 'me@example.com', watches: [{ id: 'proxycurl', name: 'Proxycurl', status: 'ended', date: '2025-07-04' }], sent: [{ sent_at: '2026-12-02T01:05:00.000Z', items: [{ service: 'Proxycurl', change: 'New end date' }] }] };
test('manage: a sign-in link shows one button; nothing is used until it is pressed; then the list opens', async () => {
  const doc = page('manage.html');
  let signedIn = false;
  const win = makeWin({ 'POST /api/session': () => { signedIn = true; return { body: { ok: true } }; }, 'GET /api/me': () => (signedIn ? { body: ME } : { status: 401, body: { error: 'x' } }), 'GET /api/whoami': () => (signedIn ? { body: { email: ME.email } } : { status: 401, body: {} }) }, `#signin=${TOKEN}`);
  initManage(doc, win);
  await flush();
  assert.equal(doc.getElementById('manage-link').hidden, false);
  assert.equal(win.calls.filter((c) => c.url === '/api/session').length, 0, 'not used until pressed');
  await click(doc.getElementById('signin-btn'));
  await flush(); await flush();
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.url === '/api/session').body), { token: TOKEN });
  assert.deepEqual(win.replaced, ['/x']);
  assert.equal(doc.getElementById('manage-signedin').hidden, false);
  assert.equal(doc.getElementById('acct-email').textContent, 'me@example.com', 'the header follows');
});

test('manage: the same table of every API; ticks are the list and each tick is saved at once', async () => {
  const doc = page('manage.html');
  const win = makeWin({ ...REG, 'GET /api/me': { body: ME }, 'POST /api/watch': { body: { ok: true, watches: [] } } }, '#welcome');
  initManage(doc, win);
  await flush(); await flush();
  assert.equal(doc.getElementById('manage-signedin').hidden, false);
  assert.equal(doc.getElementById('manage-welcome').hidden, false);
  assert.equal(doc.getElementById('manage-email').textContent, 'me@example.com');
  assert.equal(doc.querySelectorAll('input[data-service]').length, registry.apis.length);
  assert.equal(boxFor(doc, 'proxycurl').checked, true);
  assert.equal(boxFor(doc, 'bing-search').checked, false);
  assert.match(doc.getElementById('watch-count').textContent, /You watch 1 API\./);
  boxFor(doc, 'bing-search').checked = true;
  await boxFor(doc, 'bing-search').dispatch('change');
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { add: ['bing-search'] });
  assert.match(doc.getElementById('watch-count').textContent, /You watch 2 APIs/);
  boxFor(doc, 'proxycurl').checked = false;
  await boxFor(doc, 'proxycurl').dispatch('change');
  assert.deepEqual(JSON.parse(win.calls.at(-1).body), { remove: ['proxycurl'] });
  assert.match(doc.getElementById('sent-list').textContent, /2026-12-02: Proxycurl\. New end date/);
  doc.getElementById('mq').value = 'bing search';
  await doc.getElementById('mq').dispatch('input');
  assert.deepEqual(doc.querySelectorAll('tr[data-id]').filter((tr) => !tr.hidden).map((tr) => tr.getAttribute('data-id')), ['bing-search']);
});

test('manage: a save that fails puts the tick back and says why', async () => {
  const doc = page('manage.html');
  const win = makeWin({ 'GET /api/me': { body: ME }, 'POST /api/watch': { status: 400, body: { error: 'One of those services is not on the list.' } } });
  initManage(doc, win);
  await flush(); await flush();
  boxFor(doc, 'bing-search').checked = true;
  await boxFor(doc, 'bing-search').dispatch('change');
  assert.equal(boxFor(doc, 'bing-search').checked, false);
  assert.equal(doc.getElementById('manage-error').hidden, false);
});

test('manage: signed out says so; deleting needs the box ticked; a stranger\u2019s text is shown as text', async () => {
  const out = page('manage.html');
  initManage(out, makeWin({ 'GET /api/me': { status: 401, body: { error: 'Sign in to see your list.' } } }));
  await flush();
  assert.equal(out.getElementById('manage-signedout').hidden, false);
  assert.equal(out.getElementById('manage-signedin').hidden, true);
  const doc = page('manage.html');
  const win = makeWin({ 'GET /api/me': { body: { ...ME, email: '<b>x</b>@example.com' } }, 'DELETE /api/me': { body: { ok: true } } });
  initManage(doc, win);
  await flush(); await flush();
  assert.equal(doc.getElementById('manage-email').textContent, '<b>x</b>@example.com');
  await click(doc.getElementById('delete-btn'));
  assert.equal(win.calls.filter((c) => c.method === 'DELETE').length, 0);
  assert.match(doc.getElementById('manage-error').textContent, /Tick the box/);
  doc.getElementById('delete-ok').checked = true;
  await click(doc.getElementById('delete-btn'));
  assert.deepEqual(JSON.parse(win.calls.find((c) => c.method === 'DELETE').body), { confirm: true });
  assert.match(doc.getElementById('manage-result').textContent, /deleted/);
});

test('manage: the webhook section saves an address, shows its state and secret as text, shows a refusal, and sends a test', async () => {
  const doc = page('manage.html');
  const W = { url: 'https://hooks.slack.com/services/T/B/x', slack: true, paused: false, paused_at: null, failures: 0, last_at: null, last_status: null, last_error: null, signing_secret: 'whsec_<b>abc</b>' };
  const win = makeWin({ 'GET /api/me': { body: ME }, 'POST /api/webhook': (init) => (JSON.parse(init.body).url === 'https://10.0.0.1/x' ? { status: 400, body: { error: 'That address points to a private or local network.' } } : { body: { ok: true, webhook: JSON.parse(init.body).url ? W : null } }), 'POST /api/webhook/test': { body: { ok: true, status: 200, error: null } } });
  initManage(doc, win);
  await flush(); await flush();
  assert.match(doc.getElementById('wh-state').textContent, /email only/);
  assert.equal(doc.getElementById('wh-secret-row').hidden, true);
  doc.getElementById('wh-url').value = 'https://10.0.0.1/x';
  await click(doc.getElementById('wh-save'));
  assert.match(doc.getElementById('wh-error').textContent, /private or local/);
  doc.getElementById('wh-url').value = W.url;
  await click(doc.getElementById('wh-save'));
  assert.deepEqual(JSON.parse(win.calls.filter((c) => c.url === '/api/webhook').at(-1).body), { url: W.url });
  assert.equal(doc.getElementById('wh-error').hidden, true);
  assert.equal(doc.getElementById('wh-secret').textContent, 'whsec_<b>abc</b>');
  assert.match(doc.getElementById('wh-state').textContent, /Slack on\. Nothing delivered yet/);
  await click(doc.getElementById('wh-test'));
  assert.match(doc.getElementById('manage-result').textContent, /Test sent: the address answered HTTP 200/);
  await click(doc.getElementById('wh-remove'));
  assert.deepEqual(JSON.parse(win.calls.filter((c) => c.url === '/api/webhook').at(-1).body), { url: null });
  assert.match(doc.getElementById('wh-state').textContent, /email only/);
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
