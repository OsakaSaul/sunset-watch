// Row 7292: the change made for code that calls Google's Custom Search. Each patch is applied with git itself, and the
// changed JavaScript, Python and PHP programs really run against a small local server (the SearXNG way needs no key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { guessLang, makePatch } from '../public/google-custom-search/patch.js';
import { HELPERS } from '../public/google-custom-search/helpers.js';
import { helpersModule } from '../scripts/custom-search-helpers.mjs';
import { ANSWERS } from './helpers/custom-search-cases.mjs';

const U = 'https://www.googleapis.com/customsearch/v1';
const one = (path, text, way) => makePatch([{ path, text }], way);
const rows = (r) => r.changed.flatMap((c) => c.rows.map((x) => x.after));
function applied(files, r) {
  const dir = mkdtempSync(join(tmpdir(), 'cs-patch-'));
  for (const f of files) { mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), f.text); }
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir });
  writeFileSync(join(dir, 'fix.patch'), r.diff + r.draftDiff);
  const g = spawnSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  return dir;
}

test('helpers.js is the current copy of recipes/custom-search', () => {
  assert.equal(readFileSync(new URL('../public/google-custom-search/helpers.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), helpersModule());
  for (const [k, t] of Object.entries(HELPERS)) if (k !== 'csFactory') assert.ok(t.includes('__WAY__'), k);
});

test('JavaScript: the called function changes, the rest stays', () => {
  assert.deepEqual(rows(one('a.js', `const r = await fetch(\`${U}?key=\${k}&cx=\${c}&q=\${q}\`);\n`)), [`const r = await customSearchFetch(\`${U}?key=\${k}&cx=\${c}&q=\${q}\`);`]);
  assert.deepEqual(rows(one('a.js', `const url = new URL('${U}');\nurl.searchParams.set('q', q);\nconst r = await fetch(url);\nconst other = await fetch('https://example.com/x');\n`)), ['const r = await customSearchFetch(url);']);
  assert.deepEqual(rows(one('a.js', `const { data } = await axios.get('${U}', { params: { key, cx, q } });`)), [`const { data } = await customSearchAxios(axios.get)('${U}', { params: { key, cx, q } });`]);
  assert.deepEqual(rows(one('a.ts', `const { data } = await axios.get<Answer>(\n  '${U}',\n  { params },\n);`)), ['const { data } = await customSearchAxios(axios.get)(']);
  assert.deepEqual(rows(one('a.js', "const { google } = require('googleapis');\nconst s = google.customsearch('v1');\nconst r = await s.cse.list({ q, cx, auth });")), ["const s = customSearchService('v1');"]);
  assert.deepEqual(rows(one('a.js', "import { customsearch } from '@googleapis/customsearch';\nconst s = customsearch({ version: 'v1', auth });")), ["const s = customSearchService({ version: 'v1', auth });"]);
  const r = one('src/a.ts', `import x from 'x';\nconst r = await fetch(\`${U}?q=\${q}\`);\n`);
  assert.equal(r.changed[0].imported, "import { customSearchFetch } from './custom-search-adapter';");
  assert.deepEqual(r.added.map((a) => a.path), ['src/custom-search-adapter.ts']);
});

test('Python, PHP, Go and C#', () => {
  assert.deepEqual(rows(one('a.py', `import requests\nurl = f"${U}?key={k}&cx={c}&q={q}"\nr = requests.get(url, timeout=5)\nx = requests.get("https://example.com")\n`)), ['r = custom_search(requests.get)(url, timeout=5)']);
  assert.deepEqual(rows(one('a.py', `service = build("customsearch", "v1", developerKey=k)\nr = service.cse().list(q=q, cx=c).execute()\n`)), ['service = custom_search_service("customsearch", "v1", developerKey=k)']);
  assert.deepEqual(rows(one('a.py', `service = build(\n    "customsearch", "v1",\n    developerKey=k)\n`)), ['service = custom_search_service(']);
  assert.deepEqual(rows(one('a.py', `class S:\n    BASE = "${U}"\n    def go(self, q):\n        with urllib.request.urlopen(self.BASE + "?q=" + q) as r:\n            return r.read()\n`)), ['with custom_search(urllib.request.urlopen)(self.BASE + "?q=" + q) as r:']);
  assert.deepEqual(rows(one('a.php', `<?php\n$u = "${U}?q=" . urlencode($q);\n$ch = curl_init();\ncurl_setopt($ch, CURLOPT_URL, $u);\n$out = curl_exec($ch);\n`)), ['$out = custom_search_curl_exec($ch);']);
  assert.deepEqual(rows(one('a.php', `<?php\n$j = json_decode(file_get_contents("${U}?q=$q"), true);\n`)), [`$j = json_decode(custom_search_get_contents("${U}?q=$q"), true);`]);
  assert.deepEqual(rows(one('a.php', '<?php\n$service = new Google_Service_Customsearch($client);\n')), ['$service = new \\CustomSearchService($client);']);
  assert.deepEqual(rows(one('a.go', `package find\n\nfunc F() {\n\treq, err := http.NewRequest("GET", "${U}?q=x", nil)\n\tres, err := client.Do(req)\n}\n`)), ['res, err := customSearchWrap(client).Do(req)']);
  assert.deepEqual(rows(one('a.go', 'package find\nimport "google.golang.org/api/customsearch/v1"\nvar s, _ = customsearch.NewService(ctx, option.WithAPIKey(k))\n')), ['var s, _ = customsearch.NewService(ctx, option.WithAPIKey(k), option.WithHTTPClient(customSearchWrap(nil)))']);
  assert.deepEqual(rows(one('a.cs', `var url = $"${U}?q={q}";\nvar json = await _http.GetStringAsync(url);\n`)), ['var json = await CustomSearchAdapter.Wrap(_http).GetStringAsync(url);']);
  const go = one('pkg/a.go', `package find\nfunc F() { http.Get("${U}?q=x") }\n`);
  assert.match(go.added[0].text, /^package find$/m);
  assert.equal(go.diff, '', 'a language we have not compiled is not part of the tested patch');
  assert.ok(go.draftDiff);
  assert.equal(go.places[0].state, 'draft');
});

test('from real public code: async Python, own names, one function\'s url is not another\'s', () => {
  assert.deepEqual(rows(one('a.py', `async def f(s):\n    async with session.get("${U}", params=p) as r:\n        pass`)), ['async with custom_search_async(session.get)("' + U + '", params=p) as r:']);
  const own = one('a.py', `import requests\ndef custom_search(q):\n    return requests.get("${U}", params={"q": q}).json()\n`);
  assert.deepEqual(rows(own), [`return adapted_custom_search(requests.get)("${U}", params={"q": q}).json()`]);
  assert.equal(own.changed[0].imported, 'from custom_search_adapter import custom_search as adapted_custom_search');
  assert.deepEqual(rows(one('a.py', `url = "${U}"\nr = requests.request("GET", url, params=p)`)), ['r = custom_search(requests.get)(url, params=p)']);
  assert.deepEqual(rows(one('a.js', `const customSearch = google.customsearch('v1')`)), ["const customSearch = customSearchService('v1')"]);
  assert.deepEqual(rows(one('a.ts', `await axios\n  .get(\n    \`${U}?q=\${q}\`\n  )`)), ['await customSearchAxios(axios', '.get)(']);
  const two = one('a.js', `async function a(q) {\n  const url = \`${U}?q=\${q}\`;\n  return fetch(url);\n}\nasync function b(q) {\n  const url = 'https://example.com/' + q;\n  return fetch(url);\n}\n`);
  assert.deepEqual(two.changed[0].rows.map((x) => x.line), [3]);
  assert.equal(makePatch([{ path: 'x.js', text: `fetch('${U}?q=1')` }, { path: 'y.js', text: `fetch('${U}?q=2')` }], 'brave', { only: 'x.js' }).changed.length, 1);
});

test('what a patch cannot do is said, with the line and the reason', () => {
  const hand = (path, text) => { const r = one(path, text); assert.equal(r.changed.length, 0, path); return r.places.map((p) => [p.line, p.state, p.why.slice(0, 24)]); };
  assert.deepEqual(hand('a.html', `<script>\nfetch("${U}?q=x")\n</script>`), [[2, 'hand', "This runs in the visitor"]]);
  assert.deepEqual(hand('a.jsx', `'use client';\nfetch("${U}?q=x");`), [[2, 'hand', 'This runs in the visitor']]);
  assert.deepEqual(hand('a.js', `const api = axios.create({ baseURL: '${U}' });\napi.get('', { params });`), [[1, 'hand', 'The address is the base ']]);
  assert.match(one('a.py', `url = "${U}"\nr = http.get_json(url)`).places[0].why, /^The address goes into line 2, .*http\.get_json\(url\)/);
  assert.deepEqual(makePatch([{ path: 'A.java', text: `String u = "${U}?q=x";` }], 'brave').places, []);
  assert.equal(makePatch([{ path: 'A.java', text: `String u = "${U}?q=x";` }], 'brave', { also: () => [0] }).places[0].state, 'hand');
  assert.deepEqual(one('a.js', `// fetch("${U}")\nfetch(x);`).places, []);
  assert.equal(one('a.js', `const r = await fetch("${U}?q=" + q);\nshow(r.items[0].pagemap.cse_image);`).notes.length, 1);
});

test('an address kept in one file and called in another', () => {
  const files = [{ path: 'src/config.js', text: `export const GOOGLE_SEARCH_URL = '${U}';\n` }, { path: 'src/lib/find.js', text: "import { GOOGLE_SEARCH_URL } from '../config.js';\nexport const find = (q) => fetch(`${GOOGLE_SEARCH_URL}?q=${q}`);\n" }, { path: 'src/other.js', text: "fetch('/api/x');\n" }];
  const r = makePatch(files, 'serpapi');
  assert.deepEqual(r.changed.map((c) => c.path), ['src/lib/find.js']);
  assert.ok(r.places.every((p) => p.state === 'patched'), JSON.stringify(r.places));
  applied(files, r);
});

test('git applies the patch: several files, Windows line ends, no line break at the end, changes far apart', () => {
  const far = Array.from({ length: 30 }, (_, i) => `const a${i} = ${i};`).join('\n');
  const files = [
    { path: 'a/one.js', text: `'use strict';\r\nconst x = require('x');\r\nasync function f() { return fetch('${U}?q=x'); }\r\n` },
    { path: 'a/b/two.mjs', text: `${far}\nawait fetch('${U}?q=1');\n${far.replace(/a/g, 'b')}\nawait fetch('${U}?q=2')` },
    { path: 'web/find.php', text: `<?php\ndeclare(strict_types=1);\nnamespace App;\nuse X;\necho file_get_contents('${U}?q=x');` },
    { path: 'py/pkg/__init__.py', text: '' },
    { path: 'py/pkg/find.py', text: `"""Finds things\nfrom the web."""\nfrom __future__ import annotations\nimport requests\nr = requests.get("${U}", params={"q": "x"})\n` },
    { path: 'go/find.go', text: `package find\n\nimport "net/http"\n\nfunc F() (*http.Response, error) { return http.Get("${U}?q=x") }\n` },
    { path: 'net/Find.cs', text: `using Google.Apis.CustomSearchAPI.v1;\nvar s = new CustomSearchAPIService(new BaseClientService.Initializer {\n  ApiKey = k });\n` },
  ];
  const dir = applied(files, makePatch(files, 'brave'));
  const read = (p) => readFileSync(join(dir, p), 'utf8');
  assert.match(read('a/one.js'), /^'use strict';\r\nconst \{ customSearchFetch \} = require\('\.\/custom-search-adapter\.cjs'\);\r\nconst x/);
  assert.match(read('a/b/two.mjs'), /customSearchFetch\('[^']+q=2'\)$/);
  assert.match(read('web/find.php'), /namespace App;\nrequire_once __DIR__ \. '\/custom_search_adapter\.php';\nuse X;/);
  assert.match(read('py/pkg/find.py'), /annotations\nfrom \.custom_search_adapter import custom_search\nimport requests/);
  assert.match(read('net/Find.cs'), /Initializer \{ HttpClientFactory = new CustomSearchClientFactory\(\),\n/);
  for (const p of ['a/custom-search-adapter.cjs', 'a/b/custom-search-adapter.mjs', 'web/custom_search_adapter.php', 'py/pkg/custom_search_adapter.py', 'go/custom_search_adapter.go', 'net/CustomSearchAdapter.cs', 'net/CustomSearchClientFactory.cs']) assert.ok(existsSync(join(dir, p)), p);
});

test('the patched programs run and print the first link', async (t) => {
  const server = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(ANSWERS.searxng)); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const run = (cmd, args, cwd) => new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, SEARCH_PROVIDER: '', SEARCH_BASE_URL: `http://127.0.0.1:${server.address().port}`, PYTHONDONTWRITEBYTECODE: '1' } });
    let out = '';
    p.on('error', () => ok(null));
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', () => ok(out.trim()));
  });
  try {
    const files = [
      { path: 'a.mjs', text: `const url = \`${U}?key=k&cx=c&q=\${encodeURIComponent('refund policy')}\`;\nconst res = await fetch(url);\nif (!res.ok) throw new Error('no');\nconst data = await res.json();\nconsole.log(data.items[0].link);\n` },
      { path: 'b.cjs', text: `const go = async () => {\n  const res = await fetch('${U}?key=k&cx=c&q=x');\n  console.log((await res.json()).items[0].link);\n};\ngo();\n` },
      { path: 'c.py', text: `import json\nimport urllib.request\n\nwith urllib.request.urlopen("${U}?key=k&cx=c&q=x") as r:\n    print(json.load(r)["items"][0]["link"])\n` },
      { path: 'd.py', text: 'from googleapiclient.discovery import build\n\nservice = build("customsearch", "v1", developerKey="k")\nprint(service.cse().list(q="x", cx="c").execute()["items"][0]["link"])\n' },
      { path: 'googleapiclient/discovery.py', text: 'def build(*a, **k):\n    raise SystemExit("the old library was called")\n' },
      { path: 'e.php', text: `<?php\n$data = json_decode(file_get_contents('${U}?key=k&cx=c&q=x'), true);\necho $data['items'][0]['link'];\n` },
    ];
    const dir = applied(files, makePatch(files, 'searxng'));
    const want = 'https://www.example.com/refunds';
    assert.equal(await run(process.execPath, ['a.mjs'], dir), want);
    assert.equal(await run(process.execPath, ['b.cjs'], dir), want);
    const py = await run('python', ['c.py'], dir);
    if (py === null || /Python was not found/.test(py)) t.diagnostic('Python is not installed here'); else {
      assert.equal(py, want);
      assert.equal(await run('python', ['d.py'], dir), want);
    }
    const php = await run('php', ['e.php'], dir);
    if (php === null) t.diagnostic('PHP is not installed here'); else assert.equal(php, want);
  } finally { server.close(); }
});

test('the language of pasted code', () => {
  assert.equal(guessLang(`$u = "${U}";`), 'php');
  assert.equal(guessLang('res, err := http.Get(u)'), 'go');
  assert.equal(guessLang('var json = await client.GetStringAsync(url);\nusing System;'), 'cs');
  assert.equal(guessLang(`r = requests.get("${U}", params=p)`), 'py');
  assert.equal(guessLang(`service = build("customsearch", "v1", developerKey=k)`), 'py');
  assert.equal(guessLang(`const r = await fetch("${U}")`), 'js');
  assert.equal(guessLang(`import axios from 'axios';\naxios.get("${U}")`), 'js');
});
