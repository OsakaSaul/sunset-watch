// Row 7124: the people we write to about the end of Google Custom Search must see that call in their own scan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detect } from '../public/scan/engine/detect.js';
import { pickFiles, readRank, LIMITS } from '../public/scan/repo.js';
import { endsSoon } from '../public/scan/first-fix.js';
import { apiName, riskScore } from '../public/scan/score.js';
import { buildReport, harmWord } from '../public/scan/report-model.js';
import { siteCalls } from '../src/lib/site-calls.js';
import { renderSite } from '../src/api/site-page.js';
import { pickAssets } from '../src/api/site-scan.js';

const registry = JSON.parse(readFileSync(new URL('../data/registry.json', import.meta.url), 'utf8'));
const ID = 'google-custom-search';
const lines = (code) => detect(code, registry).filter((m) => m.apiId === ID).map((m) => m.line + 1);

const FOUND = {
  '.NET': ['using Google.Apis.CustomSearchAPI.v1;\nusing Google.Apis.Services;\n\nvar s = new CustomSearchAPIService(new BaseClientService.Initializer {', [1, 4]],
  '.NET, old name': ['using Google.Apis.Customsearch.v1;', [1]],
  Python: ['from googleapiclient.discovery import build\nservice = build("customsearch", "v1", developerKey=key)', [2]],
  'Python over two lines': ["service = build(\n    'customsearch', 'v1',\n    developerKey=key)", [2]],
  'Node, googleapis': ["const { google } = require('googleapis');\nconst customsearch = google.customsearch('v1');", [2]],
  'Node, own package': ["import { customsearch } from '@googleapis/customsearch';", [1]],
  Java: ['import com.google.api.services.customsearch.v1.CustomSearchAPI;', [1]],
  'Java, old name': ['import com.google.api.services.customsearch.Customsearch;', [1]],
  'PHP, old names': ['$service = new Google_Service_Customsearch($client);', [1]],
  'PHP namespace': ['use Google\\Service\\CustomSearchAPI;\nuse Google\\Service\\Customsearch;', [1, 2]],
  Go: ['import (\n\t"google.golang.org/api/customsearch/v1"\n)', [2]],
  Ruby: ["require 'google/apis/customsearch_v1'\nservice = Google::Apis::CustomsearchV1::CustomSearchAPIService.new", [1, 2]],
};
for (const [lang, [code, at]] of Object.entries(FOUND)) test(`Google Custom Search through the client library is found: ${lang}`, () => assert.deepEqual(lines(code), at));

test('no false alarm on other Google libraries, the search box Google keeps, or a class of the same name', () => {
  for (const code of [
    'using Google.Apis.Sheets.v4;\nvar s = new SheetsService(new BaseClientService.Initializer());',
    'using Google.Cloud.DiscoveryEngine.V1;',
    'service = build("sheets", "v4", credentials=creds)',
    'service = build("searchconsole", "v1", credentials=creds)',
    "const drive = google.drive({ version: 'v3', auth });",
    "import { youtube } from '@googleapis/youtube';",
    'import com.google.api.services.drive.Drive;',
    'use Google\\Service\\Drive;\n$x = new Google_Service_Sheets($client);',
    'import "google.golang.org/api/drive/v3"',
    "require 'google/apis/drive_v3'\nGoogle::Apis::DriveV3::DriveService.new",
    '<script async src="https://cse.google.com/cse.js?cx=1"></script>',
    'export class CustomSearchApiService { constructor(private http: HttpClient) {} }',
    'const s = new CustomSearchAPIService(http);',
    'const customSearch = require("./customsearch");',
  ]) assert.deepEqual(lines(code), [], code);
});

test('a long encoded line does not freeze the scan, and a call on such a line is still found', () => {
  const noise = 'QWxhZGRpbjpvcGVuIHNlc2FtZQ'.repeat(4000);
  const t0 = performance.now();
  const hits = detect(`const a = "${noise}";\nconst b = "${noise}"; fetch("https://www.googleapis.com/customsearch/v1?q=1"); const c = "${noise}";`, registry).filter((m) => m.apiId === ID);
  assert.ok(performance.now() - t0 < 2000, 'under two seconds (it took minutes)');
  assert.deepEqual(hits.map((m) => [m.line, m.endpointId, m.urlText]), [[1, 'search', 'https://www.googleapis.com/customsearch/v1?q=1']]);
});

const blob = (path) => ({ type: 'blob', path, size: 10 });
test('a repository with more code than one scan reads: the files that may call a service are read first, tests last', () => {
  assert.equal(readRank('src/Search/N3O.Umbraco.Search.Google/Services/Searcher.cs'), 0);
  assert.equal(readRank('DomainDetective/Protocols/Search/Google/SearchClient.cs'), 0);
  assert.equal(readRank('pkg/tools/web_search.go'), 1);
  assert.equal(readRank('pkg/coder/plan.go'), 2);
  for (const p of ['pkg/tools/web_search_test.go', 'tests/google.py', 'Foo.Tests/GoogleClient.cs', 'examples/google.js', 'src/api.generated.ts']) assert.equal(readRank(p), 3, p);
  for (const p of ['resources/libraries/awsphpsdk_3_356_37/Aws/data/s3.php', 'x/google-api-php-client-2.1.3/src/Google/Client.php']) assert.equal(readRank(p), 4, p);
  assert.equal(readRank('LBWP/Theme/Feature/Search.php'), 1);
  assert.equal(readRank('src/latest/contest.py'), 2, 'a word that only contains "test" is not a test');
  const tree = [...Array.from({ length: LIMITS.codeFiles + 50 }, (_, i) => blob(`a/f${i}.go`)), blob('pkg/tools/web_search.go'), blob('z/google.go')];
  const p = pickFiles(tree);
  assert.equal(p.code.length, LIMITS.codeFiles);
  assert.equal(p.skipped.over, 52);
  for (const want of ['pkg/tools/web_search.go', 'z/google.go', 'a/f0.go']) assert.ok(p.code.some((t) => t.path === want), want);
  const crowd = pickFiles([...Array.from({ length: LIMITS.codeFiles * 2 }, (_, i) => blob(`api/f${i}.go`)), ...Array.from({ length: 900 }, (_, i) => blob(`core/f${i}.go`))]).code;
  assert.equal(crowd.filter((t) => t.path.startsWith('core/')).length, LIMITS.codeFiles / 4, 'a quarter of the room is for the ordinary files');
  assert.deepEqual(pickFiles([blob('b.go'), blob('google.go')]).code.map((t) => t.path), ['b.go', 'google.go'], 'nothing is reordered when everything fits');
});

test('an API that ends within 30 days gets its own line at the top', () => {
  const a = (id, date, status = 'scheduled') => ({ id, name: 'Google Custom Search JSON API', status, date });
  const s = endsSoon([a('far', '2027-03-01'), a('g', '2027-01-01'), a('past', '2026-12-27'), a('dead', '2026-12-30', 'ended')], '2026-12-28');
  assert.deepEqual(s.map((x) => x.text), ['Ends in 4 days: Google Custom Search JSON API, on 2027-01-01.']);
  assert.match(endsSoon([a('g', '2027-01-01')], '2026-12-31')[0].text, /^Ends tomorrow: /);
  assert.match(endsSoon([a('g', '2027-01-01')], '2027-01-01')[0].text, /^Ends today: /);
  assert.deepEqual(endsSoon([a('g', '2027-01-01')], '2026-12-28', 'g'), [], 'not when "Fix this first" names it already');
});

test('"API" is not said twice', () => {
  assert.equal(apiName('Google Custom Search JSON API'), 'Google Custom Search JSON API');
  assert.equal(apiName('Proxycurl'), 'Proxycurl API');
  assert.equal(riskScore([{ type: 'api', id: 'g', name: 'Bing Search APIs', status: 'ended' }]).lines[0].what, 'Bing Search APIs');
});

const PAGE = 'https://www.shoptest.com/';
const text = (url, t) => ({ kind: 'text', url, text: t });
test('a website: the call in its own script is found with file and line, and never its key', () => {
  const js = '\n\n\n\n\n\n  jQuery.get( "https://www.googleapis.com/customsearch/v1?key=AIzaSECRET&cx=1" + q, function(data) {';
  const c = siteCalls([text(`${PAGE}assets/application.js`, js), text(PAGE, '<p>hello</p>')], registry, PAGE);
  assert.equal(c.length, 1);
  assert.equal(c[0].id, ID);
  assert.equal(c[0].seen, 'https://www.googleapis.com/customsearch/v1 in application.js, line 7');
  assert.ok(!JSON.stringify(c).includes('SECRET'));
  assert.ok(c[0].instead && /^https:/.test(c[0].instead_url));
  const inline = siteCalls([text(PAGE, '<html>\n<script>\nfetch("https://www.googleapis.com/customsearch/v1?q=1")\n</script>\n</html>\n\n')], registry, PAGE);
  assert.equal(inline[0].seen, 'https://www.googleapis.com/customsearch/v1 in the page itself, line 3');
});

test('a website: up to three of its own scripts are read after the first ten files', () => {
  const at = (n) => `${PAGE}assets/${n}.js`;
  const libs = Array.from({ length: 12 }, (_, i) => at(`jquery.plugin${i}`));
  assert.deepEqual(pickAssets([...libs, at('application'), at('touchscreen')]), [...libs.slice(0, 10), at('application')]);
  assert.equal(pickAssets([...libs, at('app'), at('main'), at('custom'), at('search')]).length, 13);
  assert.deepEqual(pickAssets([at('app'), at('app')]), [at('app')]);
});

test('a website: text, links, comments, other Google addresses and stylesheets are no calls', () => {
  const none = (s) => assert.deepEqual(siteCalls(s, registry, PAGE), []);
  none([text(PAGE, '<p>We used https://www.googleapis.com/customsearch/v1 once</p><a href="https://www.googleapis.com/customsearch/v1">x</a>')]);
  none([text(PAGE, '<script type="application/ld+json">{"url":"https://www.googleapis.com/customsearch/v1"}</script>')]);
  none([text(`${PAGE}a.js`, '// https://www.googleapis.com/customsearch/v1\nfetch("https://www.googleapis.com/youtube/v3/search")')]);
  none([text(`${PAGE}a.css`, '@import "https://www.googleapis.com/customsearch/v1"')]);
  none([text(PAGE, '<script>load("https://www.google-analytics.com/analytics.js")</script>')]);
  none([]);
});

test('the website report puts an end within 30 days first, says when, and names what replaces it', () => {
  const calls = siteCalls([text(`${PAGE}a.js`, 'fetch("https://www.googleapis.com/customsearch/v1?q=1")')], registry, PAGE);
  const scan = (day) => ({ scanned_at: `${day}T03:00:00Z`, findings: [{ name: 'jQuery', version: '1.8.3', status: 'ended', evidence: [] }], plugins: [], calls });
  const r = buildReport(scan('2026-12-28'));
  assert.equal(r.todo[0].title, 'Your site calls Google Custom Search JSON API, which ends on 2027-01-01 (in 4 days)');
  assert.equal(harmWord(r.todo[0]), 'Soon');
  assert.equal(r.todo[0].links.length, 1);
  assert.equal(r.sections.find((s) => s.id === 'dying').items.length, 1);
  assert.match(buildReport(scan('2027-01-03')).todo.map((i) => i.title).join('\n'), /which ended on 2027-01-01/);
  const row = (extra) => ({ reviewed: 0, result_json: JSON.stringify({ ...scan('2026-12-28'), domain: 'shoptest.com', url: PAGE, assets_read: 1, ...extra }) });
  const html = renderSite(row({}), 'a@b.co');
  assert.match(html, /<li><b>Your site calls Google Custom Search JSON API, which ends on 2027-01-01 \(in 4 days\)<\/b>/);
  assert.doesNotMatch(renderSite(row({ calls: undefined }), 'a@b.co'), /APIs that ended/);
  assert.equal(buildReport({ findings: [], plugins: [] }).counts.todo, 0, 'a result kept from before this check still draws');
});
