// Row 7292: scriptsold.com/google-custom-search: the words around the patch, the links to it, its address list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileFor, helperText, LANGS, makePatch } from '../public/google-custom-search/patch.js';
import { boxCode, byHand, engineId, note, settings, steps, tests, WAY_NAMES } from '../public/google-custom-search/kit.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const U = 'https://www.googleapis.com/customsearch/v1';

test('settings, steps, test list and note for every way', () => {
  const r = makePatch([{ path: 'a.py', text: `import requests\nr = requests.get("${U}?q=1")\n` }, { path: 'b.js', text: `const r = await fetch("${U}?q=1");\n` }], 'brave');
  for (const way of Object.keys(WAY_NAMES)) {
    assert.ok(settings(way).length >= 2);
    assert.match(steps(way).join(' '), /git apply fix\.patch/);
    const list = tests(r, way);
    assert.ok(list.length >= 5 && list.every((x) => x.length === 2 && x[1].length > 10), way);
    assert.match(list.map((x) => x[1]).join(' '), /a\.py, b\.js/);
    assert.match(note(r, way, { now: Date.UTC(2026, 11, 29) }), /will be switched off/);
    assert.match(note(r, way, { now: Date.UTC(2027, 0, 2) }), /was switched off/);
  }
  assert.match(note(r, 'brave'), /2 places in 2 files/);
});

test('lines that need a person: the request, the fields and the stand-in file are the ones of the tested stand-in', () => {
  const js = helperText('js', 'brave');
  for (const way of Object.keys(WAY_NAMES)) {
    const h = byHand(way);
    assert.deepEqual(h.params.map((x) => x[0]), ['q', 'num', 'start']);
    assert.deepEqual(h.answer.map((x) => x[0]), ['items', 'title', 'link', 'snippet', 'searchInformation.totalResults']);
    const host = /https:\/\/[a-z.]+/.exec(h.request);
    if (host) assert.ok(js.includes(host[0]), host[0]);
    for (const [n] of settings(way).filter(([x]) => x !== 'SEARCH_SITES')) assert.ok(h.request.includes(n), `${way} ${n}`);
  }
  for (const lang of Object.keys(LANGS)) { assert.ok(fileFor(lang), lang); assert.doesNotMatch(helperText(lang, 'agent'), /__WAY__/); }
});

test('the search box takes the engine id from the code, and nothing else', () => {
  assert.equal(engineId([{ text: "cx = '017576662512468239146:omuauf_lfve'" }]), '017576662512468239146:omuauf_lfve');
  assert.equal(engineId([{ text: 'cx: process.env.CX' }]), '');
  assert.match(boxCode('"><script>'), /cx=YOUR_ENGINE_ID"/);
});

test('the page: canonical, sitemap, tooltips, no price of ours typed in', () => {
  const html = read('public/google-custom-search/index.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/google-custom-search\/">/);
  assert.match(read('public/google-custom-search/sitemap.xml'), /<loc>https:\/\/scriptsold\.com\/google-custom-search\/<\/loc>/);
  for (const m of html.slice(html.indexOf('<main')).matchAll(/<(a|button|input|textarea)\b[^>]*>/g)) assert.match(m[0], / title="/, m[0]);
  for (const f of ['index.html', 'app.js', 'view.js', 'kit.js']) assert.doesNotMatch(read(`public/google-custom-search/${f}`), /\$\d/, f);
});

test('the service page, the calendar page and the Scan result lead to it', () => {
  assert.match(read('public/service/google-custom-search/index.html'), /https:\/\/scriptsold\.com\/google-custom-search\//);
  assert.match(read('public/calendar/google-custom-search/index.html'), /https:\/\/scriptsold\.com\/google-custom-search\//);
  assert.match(read('public/scan/scan.js'), /href: '\/google-custom-search\/'/);
});
