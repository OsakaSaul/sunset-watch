// Row 7292: makes the change for code that calls Google's Custom Search JSON API. Pure (tested); runs in the visitor's
// browser, nothing is sent. The idea: a stand-in file (recipes/custom-search, copied into helpers.js by the build) takes
// the old call and answers in the old shape, so only the called function changes. It lets every other address through,
// so a call that turns out to be about something else keeps working.
import { HELPERS } from './helpers.js';

export const WAYS = ['agent', 'brave', 'serpapi', 'searxng'];
// run: the stand-in for this language really runs in our tests. Go and C# are written but not compiled by us yet.
export const LANGS = {
  js: { name: 'JavaScript', run: true }, py: { name: 'Python', run: true }, php: { name: 'PHP', run: true },
  go: { name: 'Go', run: false }, cs: { name: 'C#', run: false },
};
const EXT = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', py: 'py', php: 'php', go: 'go', cs: 'cs' };
const BROWSER_FILE = /\.(html?|vue|svelte|astro)$/i;
export const langOf = (path) => EXT[(/\.([a-z]+)$/i.exec(path) || [])[1]?.toLowerCase()] || null;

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
const COMMENT = { js: /^\s*(\/\/|\*|\/\*)/, py: /^\s*#/, php: /^\s*(\/\/|#(?!\[)|\*|\/\*)/, go: /^\s*(\/\/|\*|\/\*)/, cs: /^\s*(\/\/|\*|\/\*)/ };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The text between a bracket at `open` and its partner, strings respected. -> { inner, end } or null
function inside(text, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length && i < open + 6000; i += 1) {
    const c = text[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; else if (c === '\n' && quote !== '`') quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) { depth -= 1; if (depth === 0) return { inner: text.slice(open + 1, i), end: i }; }
  }
  return null;
}

const STARTS = {
  js: /\bfunction\b|=>\s*\{?\s*$|^\s*(?:(?:public|private|protected|static|async|get)\s+)*[\w$]+\s*\([^;=]*\)\s*(?::[^;=]+)?\{\s*$/,
  py: /^\s*(async\s+)?def\s/, php: /\bfunction\b/, go: /^func\b/,
  cs: /^\s*(?:\[.*\]\s*)?(?:(?:public|private|protected|internal|static|async|override|virtual|sealed)\s+)+[^=;]*\(/,
};
const COMMON_NAME = /^(url|uri|req|request|endpoint|address|link|href|u|apiurl|options|opts|config|ch|curl|baseurl|searchurl|requesturl)$/i;

// Names that hold the address (or a request or handle made with it), followed through the file. A name counts at a line
// when it was given the address in the same function, or when that function never gives it another value.
function heldNames(lines, lang, seeds = []) {
  const held = new Map(seeds.map((n) => [n, new Set([-1])]));
  const given = new Map();   // every row that gives a name a value
  const starts = [0];
  lines.forEach((l, i) => { if (i && !COMMENT[lang].test(l) && STARTS[lang].test(l)) starts.push(i); });
  const region = (row) => { let a = 0; for (const s of starts) { if (s > row) break; a = s; } return a; };
  const rowsOf = (n) => {
    if (!given.has(n)) {
      const re = new RegExp(`(?<![\\w$(,]\\s?)${esc(n)}\\s*(?::\\s*[\\w<>[\\]. |?]+)?\\s*(?::=|=(?![=>]))`);
      given.set(n, lines.map((l, i) => (re.test(l) ? i : -1)).filter((x) => x !== -1));
    }
    return given.get(n);
  };
  const nameAt = (n, row, strict) => {
    const from = region(row);
    const here = (x) => x >= from && x <= row;
    const mine = held.get(n);
    if ([...mine].some(here)) return true;
    if (rowsOf(n).some(here)) return false;
    return !strict || !COMMON_NAME.test(n);
  };
  const has = (s, row = 0, strict = false) => ADDRESS.test(s) || [...held.keys()].some((n) => new RegExp(`(?<![\\w$])${esc(n)}(?![\\w])`).test(s) && nameAt(n, row, strict));
  let grew = true;
  const add = (n, row) => { if (!held.has(n)) held.set(n, new Set()); if (!held.get(n).has(row)) { held.get(n).add(row); grew = true; } };
  const take = (left, row) => {
    for (const part of left.split(',')) {
      const id = /([A-Za-z_$][\w$]*)\s*(?::\s*[\w<>[\]. |?]+)?\s*$/.exec(part.trim());
      if (id && !['err', '_', 'error', 'data', 'result', 'results', 'response', 'res', 'resp', 'json', 'body', 'items'].includes(id[1])) add(id[1], row);
    }
  };
  for (let round = 0; round < 6 && grew; round += 1) {
    grew = false;
    for (let i = 0; i < lines.length; i += 1) {
      if (COMMENT[lang].test(lines[i])) continue;
      const line = lines[i];
      const h = lang === 'php' && /curl_setopt(_array)?\s*\(\s*\$(\w+)/.exec(line);
      if (h) { const part = h[1] ? lines.slice(i, i + 12).join('\n') : line; if (/CURLOPT_URL/.test(part) && has(part, i, true)) add(h[2], i); }
      if (!has(line, i, true)) continue;
      const own = /^(.*?[\w$\])>])\s*(?::=|\+=|\.=|\?\?=|(?<![=!<>])=(?![=>]))\s*(.*)$/.exec(line);
      const key = /^\s*['"]?([A-Za-z_$][\w$]*)['"]?\s*(?::|=>)\s*(.*)$/.exec(line);
      if (own && has(own[2], i, true)) take(own[1], i);
      else if (key && has(key[2], i, true) && !/^(url|uri|q|key|cx|params)$/.test(key[1])) add(key[1], i);
      else if (!own) {
        // an assignment that began up to four lines above
        for (let k = i - 1; k >= 0 && k >= i - 4; k -= 1) {
          const up = /^(.*?[\w$\])>])\s*(?::=|\.=|(?<![=!<>])=(?![=>]))\s*([^;]*)$/.exec(lines[k]);
          if (up) { if (/[=([{,.+\\]\s*$/.test(lines[k]) || up[2].trim() === '') take(up[1], k); break; }
          if (/;\s*$/.test(lines[k])) break;
        }
      }
    }
  }
  return { has, region, any: held.size > 0 };
}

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

function lineStarts(text) { const s = [0]; for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) s.push(i + 1); return s; }
const lineAt = (starts, pos) => { let a = 0; let b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= pos) a = m; else b = m - 1; } return a; };

// One file: the edits (positions in the text) and what stays for a person.
function patchFile(file, lang, seeds) {
  const { text } = file;
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const edits = [];
  const needs = new Set();
  const places = [];
  lines.forEach((l, i) => { if (!COMMENT[lang].test(l) && (ADDRESS.test(l) || LIBRARY[lang].test(l))) places.push(i); });
  const { has, region, any } = heldNames(lines, lang, seeds);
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

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const join = (d, f) => (d ? `${d}/${f}` : f);
function relative(fromDir, to) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  return `${a.length ? '../'.repeat(a.length) : './'}${b.join('/')}`;
}
const commonDir = (dirs) => dirs.map((d) => (d ? d.split('/') : [])).reduce((a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i += 1; return a.slice(0, i); }).join('/');
const isTs = (p) => /\.[mc]?tsx?$/i.test(p);
const isCjs = (f) => /\.c[jt]s$/i.test(f.path) || (!/\.m[jt]s$/i.test(f.path) && /\brequire\s*\(|module\.exports/.test(f.text) && !/^\s*(import\s[\s\S]*?from\s|import\s*['"]|export\s)/m.test(f.text));

/** The stand-in file for one language, with the chosen service as its default. */
/** The name of the stand-in file for a language. */
export const fileFor = (lang) => ({ js: 'custom-search-adapter.mjs', py: 'custom_search_adapter.py', php: 'custom_search_adapter.php', go: 'custom_search_adapter.go', cs: 'CustomSearchAdapter.cs' })[lang];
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

// Where the import goes: the line before which it is inserted.
function importRow(lines, lang) {
  if (lang === 'php') {
    let at = lines.findIndex((l) => /<\?php/.test(l)) + 1;
    if (!at) return -1;
    for (let i = at; i < Math.min(lines.length, at + 60); i += 1) if (/^\s*(declare\s*\(|namespace\s+[\w\\]+\s*;)/.test(lines[i])) at = i + 1;
    return at;
  }
  const first = lang === 'py'
    ? lines.findIndex((l) => /^(import [\w.]+|from (?!__future__)[\w.]+ import )/.test(l))
    : lines.findIndex((l) => /^(import\b(?!\s*\()|(const|let|var)\s.*\brequire\s*\()/.test(l));
  if (first !== -1) return first;
  let at = 0;
  while (at < lines.length && (/^#!/.test(lines[at]) || /^\s*['"]use \w+['"];?\s*$/.test(lines[at]) || COMMENT[lang].test(lines[at]) || (lang === 'py' && /^from __future__/.test(lines[at])))) at += 1;
  return at;
}

// A unified diff that "git apply" takes. rows: Map(line -> new text), added: [{ before, text }]
function diffOf(path, text, rows, added) {
  const old = text.split('\n');
  const open = old[old.length - 1] !== '';   // no line break at the end of the file
  if (!open) old.pop();
  const ops = [];
  for (let i = 0; i <= old.length; i += 1) {
    for (const a of added) if (a.before === i) ops.push(['+', a.text]);
    if (i === old.length) break;
    if (rows.has(i)) ops.push(['-', old[i], i], ['+', rows.get(i), i]); else ops.push([' ', old[i], i]);
  }
  const hunks = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i][0] === ' ') continue;
    const last = hunks[hunks.length - 1];
    if (last && i - last.to <= 6) last.to = i; else hunks.push({ from: i, to: i });
  }
  let out = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`;
  for (const h of hunks) {
    const a = Math.max(0, h.from - 3);
    const b = Math.min(ops.length - 1, h.to + 3);
    const count = (from, to, skip) => { let n = 0; for (let i = from; i < to; i += 1) if (ops[i][0] !== skip) n += 1; return n; };
    const part = [count(0, a, '+'), count(a, b + 1, '+'), count(0, a, '-'), count(a, b + 1, '-')];
    out += `@@ -${part[1] ? part[0] + 1 : part[0]},${part[1]} +${part[3] ? part[2] + 1 : part[2]},${part[3]} @@\n`;
    for (let i = a; i <= b; i += 1) out += `${ops[i][0]}${ops[i][1]}\n${open && ops[i][2] === old.length - 1 ? '\\ No newline at end of file\n' : ''}`;
  }
  return out;
}
const newFileDiff = (path, text) => { const l = text.replace(/\n$/, '').split('\n'); return `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${l.length} @@\n${l.map((x) => `+${x}\n`).join('')}`; };

/**
 * files: [{ path, text }], way: one of WAYS, also: (path, text) => line numbers (from 0) another detector found.
 * only: write the change for this one file (the places of all files are still listed).
 * -> { places: [{ path, line, text, state: 'patched'|'draft'|'hand', why }], changed: [{ path, lang, rows: [{ line, before, after }], imported }],
 *      added: [{ path, text }], notes: [{ path, line, note }], diff, draftDiff, langs }
 * diff holds the languages whose stand-in runs in our tests, draftDiff the others.
 */
export function makePatch(files, way = 'brave', { also = () => [], only } = {}) {
  if (!WAYS.includes(way)) throw new Error('unknown way');
  const all = [];
  const paths = new Set(files.map((f) => f.path));
  for (const f of files) {
    const lang = langOf(f.path);
    const mark = also(f.path, f.text) || [];
    if (!lang && !BROWSER_FILE.test(f.path) && !mark.length) continue;
    if (!lang) { const lines = f.text.split('\n'); const at = new Set(mark); lines.forEach((l, i) => { if (ADDRESS.test(l) && !/^\s*(\/\/|#|\*|--)/.test(l)) at.add(i); }); if (at.size) all.push({ f, lang: null, places: [...at].sort((a, b) => a - b), edits: [], needs: new Set(), names: [], hand: BROWSER_FILE.test(f.path) ? 'browser' : 'language' }); continue; }
    if (!mark.length && !ADDRESS.test(f.text) && !LIBRARY[lang].test(f.text)) continue;
    all.push({ f, lang, ...patchFile(f, lang, []) });
  }
  // A name that holds the address in one file and is used in another one.
  const shared = [...new Set(all.filter((x) => x.hand === 'elsewhere').flatMap((x) => x.names))];
  const used = new Set();
  if (shared.length) {
    for (const f of files) {
      const lang = langOf(f.path);
      if (!lang || all.some((x) => x.f === f && x.hand !== 'elsewhere')) continue;
      const here = shared.filter((n) => new RegExp(`(?<![\\w])${esc(n)}(?![\\w])`).test(f.text) && !all.some((x) => x.f === f && x.names.includes(n)));
      if (!here.length) continue;
      const r = patchFile(f, lang, here);
      if (r.edits.length) { here.forEach((n) => used.add(n)); all.push({ f, lang, ...r }); }
    }
  }
  const out = { places: [], changed: [], added: [], notes: [], diff: '', draftDiff: '', langs: [] };
  const patched = all.filter((x) => x.edits.length && (!only || x.f.path === only));
  out.langs = [...new Set(patched.map((x) => x.lang))];

  // The stand-in files, and how each changed file names its own.
  const importFor = new Map();
  const add = (path, text, lang) => { if (!out.added.some((a) => a.path === path)) out.added.push({ path, text, lang }); };
  const of = (lang) => patched.filter((x) => x.lang === lang);
  for (const [kind, test] of [['ts', (x) => isTs(x.f.path)], ['cjs', (x) => !isTs(x.f.path) && isCjs(x.f)], ['js', (x) => !isTs(x.f.path) && !isCjs(x.f)]]) {
    const some = of('js').filter(test);
    if (!some.length) continue;
    const path = join(commonDir(some.map((x) => dirOf(x.f.path))), `custom-search-adapter.${{ ts: 'ts', cjs: 'cjs', js: 'mjs' }[kind]}`);
    add(path, helperText(kind, way), 'js');
    for (const x of some) {
      const list = [...x.needs].sort().join(', ');
      const from = relative(dirOf(x.f.path), kind === 'ts' ? path.replace(/\.ts$/, '') : path);
      importFor.set(x, kind === 'cjs' ? `const { ${list} } = require('${from}');` : `import { ${list} } from '${from}';`);
    }
  }
  for (const x of of('py')) {
    const dir = dirOf(x.f.path);
    add(join(dir, 'custom_search_adapter.py'), helperText('py', way), 'py');
    const own = [...x.needs].sort().map((n) => {
      if (!new RegExp(`(?<![\\w.])${n}(?!\\w)`).test(x.f.text)) return n;
      for (const e of x.edits) if (e.put.startsWith(`${n}(`) || e.put === n) e.put = `adapted_${e.put}`;
      return `${n} as adapted_${n}`;
    });
    importFor.set(x, `from ${paths.has(join(dir, '__init__.py')) ? '.' : ''}custom_search_adapter import ${own.join(', ')}`);
  }
  if (of('php').length) {
    const path = join(commonDir(of('php').map((x) => dirOf(x.f.path))), 'custom_search_adapter.php');
    add(path, helperText('php', way), 'php');
    for (const x of of('php')) importFor.set(x, `require_once __DIR__ . '/${relative(dirOf(x.f.path), path).replace(/^\.\//, '')}';`);
  }
  for (const x of of('go')) add(join(dirOf(x.f.path), 'custom_search_adapter.go'), helperText('go', way, { pkg: (/^package\s+(\w+)/m.exec(x.f.text) || [])[1]?.replace(/_test$/, '') || 'main' }), 'go');
  if (of('cs').length) {
    const dir = commonDir(of('cs').map((x) => dirOf(x.f.path)));
    add(join(dir, 'CustomSearchAdapter.cs'), helperText('cs', way), 'cs');
    if (of('cs').some((x) => x.needs.has('factory'))) add(join(dir, 'CustomSearchClientFactory.cs'), helperText('csFactory', way), 'cs');
  }

  const diffs = { true: '', false: '' };
  for (const x of all) {
    const lines = x.f.text.split('\n');
    const show = (i) => (lines[i] || '').trim().slice(0, 220);
    if (x.edits.length) {
      const state = LANGS[x.lang].run ? 'patched' : 'draft';
      const starts = lineStarts(x.f.text);
      const spots = x.places.length ? x.places : [lineAt(starts, x.edits[0].at)];
      for (const i of spots) out.places.push({ path: x.f.path, line: i + 1, text: show(i), state, why: '' });
      if (!patched.includes(x)) continue;
      let next = '';
      let from = 0;
      for (const e of x.edits) { if (e.at < from) continue; next += x.f.text.slice(from, e.at) + e.put; from = e.end; }
      next += x.f.text.slice(from);
      const after = next.split('\n');   // no edit adds or removes a line break of its own
      const rows = new Map();
      lines.forEach((l, i) => { if (after[i] !== l) rows.set(i, after[i]); });
      const add1 = [];
      const imp = importFor.get(x);
      if (imp) {
        const cr = lines[0].endsWith('\r') ? '\r' : '';
        const at = importRow(lines, x.lang);
        add1.push(at === -1 ? { before: 0, text: `<?php ${imp} ?>${cr}` } : { before: at, text: imp + cr });
      }
      out.changed.push({ path: x.f.path, lang: x.lang, imported: imp || '', rows: [...rows].map(([i, t]) => ({ line: i + 1, before: lines[i].trim(), after: t.trim() })) });
      diffs[LANGS[x.lang].run] += diffOf(x.f.path, x.f.text, rows, add1);
      lines.forEach((l, i) => {
        if (/\bpagemap\b/i.test(l)) out.notes.push({ path: x.f.path, line: i + 1, note: 'This line reads "pagemap", which only Google sent (pictures and page details). The new answer has none, so give this line something to fall back on.' });
        if (/searchType/.test(l) && !COMMENT[x.lang].test(l)) out.notes.push({ path: x.f.path, line: i + 1, note: 'This line asks for image search, which the stand-in refuses with a clear error. Image search needs its own service.' });
      });
    } else {
      const solved = x.hand === 'elsewhere' && x.names.some((n) => used.has(n));
      for (const i of x.places) out.places.push({ path: x.f.path, line: i + 1, text: show(i), state: solved ? 'patched' : 'hand', why: solved ? '' : x.use ? `The address goes into line ${x.use.line}, a function of your own or of a library we do not know: ${x.use.text} Change that call by hand: hand its q, num and start to the stand-in.` : BY_HAND[x.hand || 'elsewhere'] });
    }
  }
  for (const a of out.added) diffs[LANGS[a.lang].run] += newFileDiff(a.path, a.text);
  out.diff = diffs.true;
  out.draftDiff = diffs.false;
  return out;
}
