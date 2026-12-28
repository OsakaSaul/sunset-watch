// Row 7292: the stand-in files for Google's Custom Search (recipes/custom-search) really run here in JavaScript, Python and
// PHP, ask each service the same thing, and answer in the old shape. No outside service is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ANSWERS, EMPTY, ENV, PARAMS, WAYS, sameRequest } from './helpers/custom-search-cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', 'recipes', 'custom-search');
const js = await import('../recipes/custom-search/custom-search-adapter.mjs');
const URL_OLD = 'https://www.googleapis.com/customsearch/v1';
const RUNS = WAYS.flatMap((way) => PARAMS.map((params) => ({ way, params, answer: ANSWERS[way], status: 200, env: { ...ENV, SEARCH_PROVIDER: way } })));

async function withFetch(answer, status, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), headers: init.headers || {}, body: init.body }); return new Response(JSON.stringify(answer), { status }); };
  try { return { out: await fn(), calls }; } finally { globalThis.fetch = real; }
}
const setEnv = (env) => Object.assign(process.env, env);
async function runJs(r) {
  setEnv(r.env);
  const { out, calls } = await withFetch(r.answer, r.status, () => js.customSearch(r.params));
  return { ...out, request: calls[0] };
}
function run(cmd, args, job) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
    let out = '';
    let err = '';
    p.on('error', () => ok(null));   // the language is not installed here
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => { try { ok(JSON.parse(out)); } catch { no(new Error(`${cmd}: ${err || out}`)); } });
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify(job));
  });
}
const bodyOf = (r) => JSON.parse(JSON.stringify(r.body));

test('every service: the old answer comes back with title, link, snippet and totals', async () => {
  for (const way of WAYS) {
    const r = await runJs(RUNS.find((x) => x.way === way));
    assert.equal(r.status, 200, way);
    assert.deepEqual(r.body.items.map((i) => [i.title, i.link, i.snippet, i.displayLink]), [['Refund policy', 'https://www.example.com/refunds', 'Our refund policy & terms', 'www.example.com'], ['Shipping', 'https://docs.example.com/shipping', '', 'docs.example.com']], way);
    assert.equal(r.body.searchInformation.totalResults, { agent: '76', brave: '3', serpapi: '1340000', searxng: '3' }[way]);
    assert.equal(r.body.queries.nextPage[0].startIndex, 11, way);
  }
});

test('what each service is asked, as its interface description says', async () => {
  const at = async (way, n) => sameRequest((await runJs(RUNS.filter((x) => x.way === way)[n])).request);
  assert.deepEqual(await at('brave', 1), { address: 'https://api.search.brave.com/res/v1/web/search', query: { count: '5', offset: '2', q: 'refund policy', result_filter: 'web', text_decorations: 'false' }, headers: { accept: 'application/json', 'x-subscription-token': 'k+1/2' }, body: null });
  assert.deepEqual((await at('brave', 2)).query, { count: '10', country: 'DE', freshness: 'pw', offset: '0', q: 'käse & brot site:example.com', result_filter: 'web', safesearch: 'strict', search_lang: 'de', text_decorations: 'false' });
  assert.equal((await at('brave', 3)).query.q, 'plans "free plan" -beta filetype:pdf -site:old.example.com');
  assert.deepEqual((await at('serpapi', 2)).query, { api_key: 'k+1/2', engine: 'google', gl: 'de', lr: 'lang_de', q: 'käse & brot site:example.com', safe: 'active', tbs: 'qdr:w1' });
  const a = await at('agent', 2);
  const config = 'projects/proj/locations/global/collections/default_collection/engines/app/servingConfigs/default_search';
  assert.equal(a.address, `https://discoveryengine.googleapis.com/v1/${config}:searchLite`);
  assert.deepEqual(a.body, { servingConfig: config, query: 'käse & brot', pageSize: 10, offset: 0, contentSearchSpec: { snippetSpec: { returnSnippet: true } }, filter: 'siteSearch:"https://example.com" AND lr:"lang_de"', safeSearch: true });
  assert.deepEqual((await at('searxng', 1)).query, { format: 'json', pageno: '2', q: 'refund policy' });
});

test('nothing found leaves "items" out, as Google did', async () => {
  for (const way of WAYS) {
    const r = await runJs({ params: { q: 'x' }, answer: EMPTY[way], status: 200, env: { ...ENV, SEARCH_PROVIDER: way } });
    assert.equal('items' in r.body, false, way);
    assert.equal(r.body.searchInformation.totalResults, '0', way);
  }
});

test('SEARCH_SITES keeps a search on the sites of the old engine', async () => {
  const one = await runJs({ ...RUNS[4], env: { ...RUNS[4].env, SEARCH_SITES: 'example.com' } });
  const two = await runJs({ ...RUNS[4], env: { ...RUNS[4].env, SEARCH_SITES: 'example.com, docs.example.com' } });
  setEnv({ SEARCH_SITES: '' });
  assert.equal(sameRequest(one.request).query.q, 'refund policy site:example.com');
  assert.equal(sameRequest(two.request).query.q, 'refund policy (site:example.com OR site:docs.example.com)');
});

test('errors are plain: a missing setting, image search, a refusal of the service', async () => {
  setEnv({ ...ENV, SEARCH_PROVIDER: 'brave', SEARCH_API_KEY: '' });
  assert.match((await js.customSearch({ q: 'x' })).body.error.message, /Set SEARCH_API_KEY/);
  setEnv(ENV);
  assert.equal((await js.customSearch({ q: 'x', searchType: 'image' })).status, 400);
  assert.equal((await runJs({ ...RUNS[4], status: 429 })).status, 429);
});

test('JavaScript: in place of fetch, around axios.get, and in place of Google\'s library', async () => {
  setEnv({ ...ENV, SEARCH_PROVIDER: 'brave' });
  const { out } = await withFetch(ANSWERS.brave, 200, async () => {
    const f = await js.customSearchFetch(`${URL_OLD}?key=k&cx=c&q=refund+policy`);
    const get = async (...a) => ['passed through', ...a];
    const ax = await js.customSearchAxios(get)(URL_OLD, { params: { q: 'refund policy', num: 2 } });
    const whole = await js.customSearchAxios(get)({ url: URL_OLD, params: { q: 'refund policy' } });
    const lib = await js.customSearchService('v1').cse.list({ q: 'refund policy', cx: 'c' });
    return { ok: f.ok, f: await f.json(), ax: ax.data, whole: whole.data, lib: lib.data, other: await js.customSearchAxios(get)('https://example.com/a', { timeout: 3 }) };
  });
  assert.equal(out.ok, true);
  for (const x of [out.f, out.ax, out.whole, out.lib]) assert.equal(x.items[0].link, 'https://www.example.com/refunds');
  assert.deepEqual(out.other, ['passed through', 'https://example.com/a', { timeout: 3 }]);
  const { calls } = await withFetch({}, 200, () => js.customSearchFetch('https://example.com/b'));
  assert.equal(calls[0].url, 'https://example.com/b');
  await assert.rejects(() => withFetch({}, 500, () => js.customSearchAxios(async () => 0)(`${URL_OLD}?q=x`)), (e) => e.response.status === 500);
});

test('Python asks and answers the same, around requests, urlopen and Google\'s library', async (t) => {
  const job = { dir, runs: RUNS };
  const py = (await run('python', [join(here, 'helpers', 'custom_search_probe.py')], job).catch((e) => { if (/Python was not found/.test(e.message)) return null; throw e; }));
  if (!py) return t.skip('Python is not installed here');
  for (const [n, r] of RUNS.entries()) {
    const mine = await runJs(r);
    assert.deepEqual(sameRequest(py.runs[n].request).query, sameRequest(mine.request).query, `${r.way} ${n}`);
    assert.deepEqual(sameRequest(py.runs[n].request).body, sameRequest(mine.request).body, `${r.way} ${n}`);
    assert.deepEqual(py.runs[n].body, bodyOf(mine), `${r.way} ${n}`);
  }
  assert.deepEqual([py.same, py.opened, py.library, py.next, py.refused, py.raised], [true, true, 'Refund policy', 3, [429, false], 429]);
  assert.deepEqual(py.other, ['passed through', 'https://example.com/a', { timeout: 3 }]);
});

for (const curl of [false, true]) test(`PHP asks and answers the same, for file_get_contents, curl and Google's library (${curl ? 'with' : 'without'} the curl extension)`, async (t) => {
  const server = http.createServer((q, s) => {
    if (q.url.startsWith('/broken')) { s.writeHead(500); return s.end('{}'); }
    if (!q.url.startsWith('/search?')) return s.end('passed through');
    s.setHeader('content-type', 'application/json');
    return s.end(JSON.stringify(ANSWERS.searxng));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const php = await run('php', [...(curl ? ['-d', 'extension=curl'] : []), join(here, 'helpers', 'custom_search_probe.php')], { file: join(dir, 'custom_search_adapter.php'), runs: RUNS, server: `http://127.0.0.1:${server.address().port}` });
    if (!php) return t.skip('PHP is not installed here');
    for (const [n, r] of RUNS.entries()) {
      const mine = await runJs(r);
      assert.deepEqual(sameRequest(php.runs[n].request), sameRequest(mine.request), `${r.way} ${n}`);
      assert.deepEqual(php.runs[n].body, bodyOf(mine), `${r.way} ${n}`);
    }
    assert.equal(php.contents.items[0].link, 'https://www.example.com/refunds');
    if (php.has_curl) {
      assert.deepEqual(php.curl, php.contents);
      assert.equal(php.curl_code, 200);
      assert.equal(php.other, 'passed through');
    } else assert.equal(curl, false, 'the curl extension could not be loaded');
    assert.equal(php.other_contents, 'passed through');
    assert.deepEqual(php.library, ['Refund policy', 'https://www.example.com/refunds', 'Our refund policy & terms', '3']);
    assert.equal(php.library_old, 'https://www.example.com/refunds');
    assert.equal(php.refused, 500);
  } finally { server.close(); }
});
