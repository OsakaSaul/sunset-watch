// Row 7292: makes the change for code that calls Google's Custom Search JSON API. Pure (tested); runs in the visitor's
// browser, nothing is sent. The idea: a stand-in file (recipes/custom-search, copied into helpers.js by the build) takes
// the old call and answers in the old shape, so only the called function changes. It lets every other address through,
// so a call that turns out to be about something else keeps working.
import { HELPERS } from './helpers.js';
import { BROWSER_FILE, COMMENT, LANGS, esc, heldNames, inside, langOf, lineAt, lineStarts, makePatch as write } from '../scan/fix/engine.js';

export { LANGS, langOf };

export const WAYS = ['agent', 'brave', 'serpapi', 'searxng'];
/** The language of pasted code without a file name. */
export function guessLang(text) {
  if (/<\?php|\$\w+\s*=|curl_setopt/.test(text)) return 'php';
  if (/^\s*package\s+\w+\s*$|:=|\bfunc\s+\w*\s*\(/m.test(text)) return 'go';
  if (/^\s*using\s+[\w.]+;|\bnew\s+HttpClient\b|\bstring\s+\w+\s*=|\bvar\s+\w+\s*=\s*await\s+\w+\.\w+Async/m.test(text)) return 'cs';
  if (/^\s*(def|import|from)\s+\w|requests\.get|urlopen|developerKey\s*=/m.test(text) && !/\b(const|let|var)\s|require\(|=>|from\s+['"]/.test(text)) return 'py';
  return 'js';
}
export const nameFor = (lang) => ({ js: 'search.js', py: 'search.py', php: 'search.php', go: 'search.go', cs: 'Search.cs' })[lang] || 'search.txt';

const ADDRESS = /customsearch\.googleapis\.com|googleapis\.com\/customsearch|\/customsearch\/v1\b/i;
const LIBRARY = {
  js: /\bgoogle\.customsearch\s*\(|@googleapis\/customsearch/,
  py: /['"]customsearch['"]\s*,\s*['"]v1['"]/,
  php: /Google_Service_Customsearch|Google\\{1,2}Service\\{1,2}Customsearch/i,
  go: /google\.golang\.org\/api\/customsearch\/v1/,
  cs: /Google\.Apis\.Custom_?search/i,
};
// The calls each language makes, and what the called function becomes.
const CALLS = {
  js: (text) => {
    const made = [...text.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*axios\.create\s*\(/g)].map((m) => m[1]);
    const axios = ['axios', ...made].map(esc).join('|');
    return [
      { re: /(?<![\w$.])((?:window\.|globalThis\.)?fetch)(\s*\()/g, to: () => 'customSearchFetch', need: 'customSearchFetch' },
      { re: new RegExp(`(?<![\\w$.])((?:this\\.)?(?:${axios})(?:\\s*\\.(?:get|request))?)(?:<[^()]*?>)?(\\s*\\()`, 'g'), to: (m) => `customSearchAxios(${m[1]})`, need: 'customSearchAxios' },
      { re: /(?<![\w$.])((?:[\w$]+\.)?google\.customsearch)(\s*\()/g, to: () => 'customSearchService', need: 'customSearchService', always: true },
      ...(/@googleapis\/customsearch/.test(text) ? [{ re: /(?<![\w$.'"/{,]\s?)(customsearch)(\s*\()/g, to: () => 'customSearchService', need: 'customSearchService', always: true }] : []),
    ];
  },
  py: () => [
    { re: /(?<![\w.])((?:self\.)?(?:requests|httpx|[\w.]*?(?:session|client|http)\w*)\.get)(\s*\()/gi, to: (m) => `custom_search(${m[1]})`, need: 'custom_search', async: true },
    { re: /(?<![\w.])((?:self\.)?(?:requests|httpx|[\w.]*?(?:session|client|http)\w*))\.request(\s*\(\s*)(['"])GET\3\s*,\s*/gi, full: (m) => `custom_search(${m[1]}.get)(`, need: 'custom_search' },
    { re: /(?<![\w.])((?:urllib\.request\.|urllib2\.|request\.)?urlopen)(\s*\()/g, to: (m) => `custom_search(${m[1]})`, need: 'custom_search' },
    { re: /(?<![\w.])((?:[\w.]+\.)?build)(\s*\()(?=\s*['"]customsearch['"])/g, to: () => 'custom_search_service', need: 'custom_search_service', always: true },
  ],
  php: () => [
    { re: /(?<![\w$>:])(\\?file_get_contents)(\s*\()/g, to: () => 'custom_search_get_contents' },
    { re: /(?<![\w$>:])(\\?curl_exec)(\s*\()/g, to: () => 'custom_search_curl_exec' },
    { re: /(?<=\bnew\s+)(\\?Google_Service_Custom[sS]earch(?:API)?|\\?Google\\Service\\Custom[sS]earch(?:API)?|Custom[sS]earch(?:API)?)(\s*\()/g, to: () => '\\CustomSearchService', always: true },
  ],
  go: () => [
    { re: /(?<![\w.])((?:\w+\.)*\w*(?:http|[cC]lient|HTTP)\w*)\.((?:Get|Do)\s*\()/g, to: (m) => `customSearchWrap(${m[1] === 'http' ? 'http.DefaultClient' : m[1]}).`, dot: true },
    { re: /(?<![\w.])customsearch\.NewService(\s*\()/g, last: ', option.WithHTTPClient(customSearchWrap(nil))', always: true },
    { re: /(?<![\w.])customsearch\.New(\s*\()/g, around: 'customSearchWrap', always: true },
  ],
  cs: (text) => [
    { re: /(?<![\w.])((?:this\.)?\w+)\.((?:GetAsync|GetStringAsync|GetStreamAsync|GetByteArrayAsync|GetFromJsonAsync(?:<[^()]*?>)?|SendAsync)\s*\()/g, to: (m) => `CustomSearchAdapter.Wrap(${m[1]}).`, dot: true },
    ...(LIBRARY.cs.test(text) || /Custom_?[sS]earch(API)?Service\s*\(/.test(text) ? [{ re: /new\s+(?:[\w.]+\.)?BaseClientService\.Initializer\s*(?:\(\s*\))?\s*\{/g, after: ' HttpClientFactory = new CustomSearchClientFactory(),', always: true, need: 'factory' }] : []),
  ],
};
const BY_HAND = {
  browser: 'This runs in the visitor\'s browser, where a search key would be readable by everyone. Use the search box on the page, or move the call to your server and patch it there.',
  base: 'The address is the base of a client that is built once. Change the call that uses it by hand: ask the stand-in with q, num and start.',
  elsewhere: 'The address stands here, the call that uses it was not found. Under "Lines that need you" is the stand-in file: its first lines show how to wrap that call.',
  language: 'No stand-in for this language yet. Under "Lines that need you" stands the new request and where each old field comes from.',
};

// One file: the edits (positions in the text) and what stays for a person.
function patchFile(file, lang, seeds) {
  const { text } = file;
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const edits = [];
  const needs = new Set();
  const places = [];
  lines.forEach((l, i) => { if (!COMMENT[lang].test(l) && (ADDRESS.test(l) || LIBRARY[lang].test(l))) places.push(i); });
  const { has, region, any } = heldNames(lines, lang, ADDRESS, seeds);
  const done = { places, edits, needs, names: directNames(lines, lang), hand: null };
  if (!places.length && !any) return done;
  if (lang === 'js' && (/^\s*['"]use client['"]/m.test(text) || (/\b(document|window)\.(getElementById|querySelector|createElement|addEventListener|location)\b|\$\.(ajax|get|getJSON)\s*\(|\bXMLHttpRequest\b|\bchrome\.runtime\b/.test(text) && !/\brequire\(|process\.env/.test(text)))) { done.hand = 'browser'; return done; }
  // way: 0 the address or a name given it in this function, 1 also a name that came from outside, 2 any computed address nearby
  const near = (row) => places.some((p) => region(p) === region(row) || Math.abs(p - row) <= 40);
  const collect = (way) => {
    for (const c of CALLS[lang](text)) {
      for (const m of text.matchAll(c.re)) {
        const row = lineAt(starts, m.index);
        if (COMMENT[lang].test(lines[row]) || /customSearch(Fetch|Axios|Service|Wrap)\(|custom_search\w*\(|CustomSearchAdapter\.Wrap\(/.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
        const head = text.slice(starts[row], m.index);
        if (/\b(function|def|func)\s+$|^\s*(async\s+)?$/.test(head) && /^\s*(async\s+)?(function|def)\b/.test(lines[row])) continue;
        const open = c.full ? m.index + m[1].length + '.request'.length + m[2].indexOf('(') : c.after ? m.index + m[0].lastIndexOf('{') : m.index + m[0].length - 1;
        const args = inside(text, open);
        if (!args) continue;
        const first = args.inner.trim();
        const other = !ADDRESS.test(first) && (/^(['"`])(?!.*\$\{?)[^'"`]*\1\s*(,|$)/.test(first) || /^[fF$@]*['"`]+https?:\/\/[\w.-]/.test(first));
        if (!c.always && !(way === 2 ? first && !other && near(row) : has(args.inner, row, way === 0))) continue;
        if (c.async && /\b(await|async\s+with)\s+$/.test(head)) { edits.push({ at: m.index, end: m.index + m[0].length - m[2].length, put: `custom_search_async(${m[1]})` }); needs.add('custom_search_async'); continue; }
        if (c.full) { edits.push({ at: m.index, end: m.index + m[0].length, put: c.full(m) }); needs.add(c.need); continue; }
        if (c.last) { const none = !args.inner.trim(); edits.push({ at: args.end, end: args.end, put: none ? c.last.slice(2) : args.inner.trimEnd().endsWith(',') ? c.last.slice(1) : c.last }); }
        else if (c.around) edits.push({ at: open + 1, end: args.end, put: `${c.around}(${args.inner})` });
        else if (c.after) edits.push({ at: open + 1, end: open + 1, put: c.after });
        else if (c.dot) edits.push({ at: m.index, end: m.index + m[1].length + 1, put: c.to(m) });
        else edits.push({ at: m.index, end: m.index + m[0].length - m[2].length, put: c.to(m) });
        if (c.need) needs.add(c.need);
      }
    }
  };
  const base = lines.some((l, i) => ADDRESS.test(l) && (/\bBaseAddress\b/.test(l) || (/\bbase_?url\b/i.test(l) && /axios\.create|\bnew\s+(Client|GuzzleHttp)|\bbase_uri\b/.test(lines.slice(Math.max(0, i - 4), i + 1).join('\n')))) || (/\bbase_uri\b/.test(l) && ADDRESS.test(l)));
  collect(0);
  if (!edits.length) collect(1);
  // The address is here but its way to the call was not seen: calls close by with a computed address are wrapped.
  if (!edits.length && places.length && !base) collect(2);
  edits.sort((a, b) => a.at - b.at);
  if (!edits.length && places.length) {
    done.hand = base ? 'base' : 'elsewhere';
    if (!base) { const use = lines.findIndex((l, i) => !places.includes(i) && !COMMENT[lang].test(l) && !/^\s*(print|console\.|log|echo)/.test(l) && /\w\s*\(/.test(l) && has(l, i, true)); if (use > -1) done.use = { line: use + 1, text: lines[use].trim().slice(0, 160) }; }
  }
  return done;
}
// Names given the address itself, for files that import them: only telling ones, so "url" is not followed everywhere.
function directNames(lines, lang) {
  const out = [];
  for (const l of lines) {
    if (COMMENT[lang].test(l) || !ADDRESS.test(l)) continue;
    const m = /([A-Za-z_][\w]*)\s*(?::\s*[\w<>[\]. |?]+)?\s*(?::=|=>|=|:)\s*[^=].*(customsearch)/i.exec(l);
    if (m && m[1].length >= 6 && (/^[A-Z][A-Z0-9_]+$/.test(m[1]) || /search|google|cse/i.test(m[1]))) out.push(m[1]);
  }
  return out;
}

/** The stand-in file for one language, with the chosen service as its default. */
/** The name of the stand-in file for a language. */
const FILES = { js: 'custom-search-adapter.mjs', py: 'custom_search_adapter.py', php: 'custom_search_adapter.php', go: 'custom_search_adapter.go', cs: 'CustomSearchAdapter.cs', csFactory: 'CustomSearchClientFactory.cs' };
export const fileFor = (lang) => FILES[lang];
export function helperText(key, way, { pkg = 'main' } = {}) {
  let t = (HELPERS[key] || HELPERS.js).replaceAll('__WAY__', way);
  if (key === 'go') t = t.replace(/^package main$/m, `package ${pkg}`);
  if (key === 'cjs' || key === 'ts') {
    t = HELPERS.js.replaceAll('__WAY__', way);
    if (key === 'cjs') t = `${t.replace(/^export /gm, '')}\nmodule.exports = { customSearch, customSearchFetch, customSearchAxios, customSearchService };\n`;
    else t = `// @ts-nocheck\n${t}`;
  }
  return t;
}

/** What the engine needs to know about this service. */
export const SERVICE = {
  ways: WAYS, files: FILES, helper: helperText, byHand: BY_HAND, file: patchFile, always: true,
  mark: (text, lang) => ADDRESS.test(text) || Boolean(lang && LIBRARY[lang].test(text)),
  notes: (l, lang) => [
    ...(/\bpagemap\b/i.test(l) ? ['This line reads "pagemap", which only Google sent (pictures and page details). The new answer has none, so give this line something to fall back on.'] : []),
    ...(/searchType/.test(l) && !COMMENT[lang].test(l) ? ['This line asks for image search, which the stand-in refuses with a clear error. Image search needs its own service.'] : []),
  ],
};
export const makePatch = (files, way = 'brave', options) => write(SERVICE, files, way, options);
