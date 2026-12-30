// Rows 7292 and 7306: writes a change for code that calls a service which ends. Pure (tested); runs in the visitor's browser, nothing
// is sent. The idea: a stand-in file takes the old call and answers in the old shape, so only the called function changes. What the
// old calls look like comes with the service (first argument of makePatch); this file finds names, writes imports and the diff.
// run: the stand-in for this language really runs in our tests. Go and C# are written but not compiled by us yet.
export const LANGS = {
  js: { name: 'JavaScript', run: true }, py: { name: 'Python', run: true }, php: { name: 'PHP', run: true },
  go: { name: 'Go', run: false }, cs: { name: 'C#', run: false },
};
const EXT = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', py: 'py', php: 'php', go: 'go', cs: 'cs' };
export const BROWSER_FILE = /\.(html?|vue|svelte|astro)$/i;
export const langOf = (path) => EXT[(/\.([a-z]+)$/i.exec(path) || [])[1]?.toLowerCase()] || null;

// Lines that are only a comment.
export const COMMENT = { js: /^\s*(\/\/|\*|\/\*)/, py: /^\s*#/, php: /^\s*(\/\/|#(?!\[)|\*|\/\*)/, go: /^\s*(\/\/|\*|\/\*)/, cs: /^\s*(\/\/|\*|\/\*)/ };
export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The text between a bracket at `open` and its partner, strings respected. -> { inner, end } or null
export function inside(text, open) {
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

/** The function a row stands in, as the row where it starts. */
export function regionsOf(lines, lang) {
  const starts = [0];
  lines.forEach((l, i) => { if (i && !COMMENT[lang].test(l) && STARTS[lang].test(l)) starts.push(i); });
  return (row) => { let a = 0; for (const s of starts) { if (s > row) break; a = s; } return a; };
}

const COMMON_NAME = /^(url|uri|req|request|endpoint|address|link|href|u|apiurl|options|opts|config|ch|curl|baseurl|searchurl|requesturl)$/i;

// Names that hold the address (or a request or handle made with it), followed through the file. A name counts at a line
// when it was given the address in the same function, or when that function never gives it another value.
export function heldNames(lines, lang, address, seeds = []) {
  const held = new Map(seeds.map((n) => [n, new Set([-1])]));
  const given = new Map();   // every row that gives a name a value
  const region = regionsOf(lines, lang);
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
  const has = (s, row = 0, strict = false) => address.test(s) || [...held.keys()].some((n) => new RegExp(`(?<![\\w$])${esc(n)}(?![\\w])`).test(s) && nameAt(n, row, strict));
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

export function lineStarts(text) { const s = [0]; for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) s.push(i + 1); return s; }
export const lineAt = (starts, pos) => { let a = 0; let b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= pos) a = m; else b = m - 1; } return a; };

export const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const join = (d, f) => (d ? `${d}/${f}` : f);
export function relative(fromDir, to) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  return `${a.length ? '../'.repeat(a.length) : './'}${b.join('/')}`;
}
export const commonDir = (dirs) => dirs.map((d) => (d ? d.split('/') : [])).reduce((a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i += 1; return a.slice(0, i); }).join('/');
export const isTs = (p) => /\.[mc]?tsx?$/i.test(p);
export const isCjs = (f) => /\.c[jt]s$/i.test(f.path) || (!/\.m[jt]s$/i.test(f.path) && /\brequire\s*\(|module\.exports/.test(f.text) && !/^\s*(import\s[\s\S]*?from\s|import\s*['"]|export\s)/m.test(f.text));

// Where the import goes: the line before which it is inserted.
export function importRow(lines, lang) {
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
export function diffOf(path, text, rows, added) {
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
export const newFileDiff = (path, text) => { const l = text.replace(/\n$/, '').split('\n'); return `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${l.length} @@\n${l.map((x) => `+${x}\n`).join('')}`; };

/**
 * service: what this patch is about (public/google-custom-search/patch.js, public/openai-tts-whisper/patch.js):
 *   ways, files (names of the stand-in files), mark(text, lang), file(file, lang, seeds, way), helper(kind, way, { pkg }), notes(line, ...), byHand
 * files: [{ path, text }], way: one of service.ways, also: (path, text) => line numbers (from 0) another detector found.
 * only: write the change for this one file (the places of all files are still listed).
 * -> { places: [{ path, line, text, state: 'patched'|'draft'|'hand', why }], changed: [{ path, lang, rows: [{ line, before, after }], imported }],
 *      added: [{ path, text }], notes: [{ path, line, note }], diff, draftDiff, langs }
 * diff holds the languages whose stand-in runs in our tests, draftDiff the others.
 */
export function makePatch(service, files, way, { also = () => [], only } = {}) {
  if (!service.ways.includes(way)) throw new Error('unknown way');
  const { mark: marked, file: patchFile, helper: helperText } = service;
  const all = [];
  const paths = new Set(files.map((f) => f.path));
  for (const f of files) {
    const lang = langOf(f.path);
    const mark = also(f.path, f.text) || [];
    if (!lang && !BROWSER_FILE.test(f.path) && !mark.length) continue;
    if (!lang) { const lines = f.text.split('\n'); const at = new Set(mark); lines.forEach((l, i) => { if (marked(l, null) && !/^\s*(\/\/|#|\*|--)/.test(l)) at.add(i); }); if (at.size) all.push({ f, lang: null, places: [...at].sort((a, b) => a - b), edits: [], needs: new Set(), names: [], hand: BROWSER_FILE.test(f.path) ? 'browser' : 'language' }); continue; }
    if (!mark.length && !marked(f.text, lang)) continue;
    all.push({ f, lang, ...patchFile(f, lang, [], way) });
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
      const r = patchFile(f, lang, here, way);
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
    const some = of('js').filter((x) => x.needs.size && test(x));
    if (!some.length) continue;
    const path = join(commonDir(some.map((x) => dirOf(x.f.path))), service.files.js.replace(/mjs$/, { ts: 'ts', cjs: 'cjs', js: 'mjs' }[kind]));
    add(path, helperText(kind, way), 'js');
    for (const x of some) {
      const list = [...x.needs].sort().join(', ');
      const from = relative(dirOf(x.f.path), kind === 'ts' ? path.replace(/\.ts$/, '') : path);
      importFor.set(x, kind === 'cjs' ? `const { ${list} } = require('${from}');` : `import { ${list} } from '${from}';`);
    }
  }
  for (const x of of('py').filter((y) => y.needs.size)) {
    const dir = dirOf(x.f.path);
    add(join(dir, service.files.py), helperText('py', way), 'py');
    const own = [...x.needs].sort().map((n) => {
      if (!new RegExp(`(?<![\\w.])${n}(?!\\w)`).test(x.f.text)) return n;
      for (const e of x.edits) if (e.put.startsWith(`${n}(`) || e.put === n) e.put = `adapted_${e.put}`;
      return `${n} as adapted_${n}`;
    });
    importFor.set(x, `from ${paths.has(join(dir, '__init__.py')) ? '.' : ''}${service.files.py.replace(/\.py$/, '')} import ${own.join(', ')}`);
  }
  const php = of('php').filter((x) => x.needs.size || service.always);
  if (php.length) {
    const path = join(commonDir(php.map((x) => dirOf(x.f.path))), service.files.php);
    add(path, helperText('php', way), 'php');
    for (const x of php) importFor.set(x, `require_once __DIR__ . '/${relative(dirOf(x.f.path), path).replace(/^\.\//, '')}';`);
  }
  if (service.files.go) for (const x of of('go')) add(join(dirOf(x.f.path), service.files.go), helperText('go', way, { pkg: (/^package\s+(\w+)/m.exec(x.f.text) || [])[1]?.replace(/_test$/, '') || 'main' }), 'go');
  if (service.files.cs && of('cs').length) {
    const dir = commonDir(of('cs').map((x) => dirOf(x.f.path)));
    add(join(dir, service.files.cs), helperText('cs', way), 'cs');
    if (of('cs').some((x) => x.needs.has('factory'))) add(join(dir, service.files.csFactory), helperText('csFactory', way), 'cs');
  }

  const diffs = { true: '', false: '' };
  for (const x of all) {
    const lines = x.f.text.split('\n');
    const show = (i) => (lines[i] || '').trim().slice(0, 220);
    if (x.edits.length) {
      const state = LANGS[x.lang].run ? 'patched' : 'draft';
      const starts = lineStarts(x.f.text);
      const spots = x.places.length ? x.places : [lineAt(starts, x.edits[0].at)];
      for (const i of spots) { const why = x.hands?.get(i) || ''; out.places.push({ path: x.f.path, line: i + 1, text: show(i), state: why ? 'hand' : state, why, kind: x.kinds?.get(i) }); }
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
        for (const note of service.notes(l, x.lang, way, x, i)) out.notes.push({ path: x.f.path, line: i + 1, note });
      });
    } else {
      const solved = x.hand === 'elsewhere' && x.names.some((n) => used.has(n));
      for (const i of x.places) out.places.push({ path: x.f.path, line: i + 1, text: show(i), state: solved ? 'patched' : 'hand', kind: x.kinds?.get(i), why: solved ? '' : x.hands?.get(i) ? x.hands.get(i) : x.use ? `The address goes into line ${x.use.line}, a function of your own or of a library we do not know: ${x.use.text} Change that call by hand: hand its q, num and start to the stand-in.` : service.byHand[x.hand || 'elsewhere'] });
    }
  }
  for (const a of out.added) diffs[LANGS[a.lang].run] += newFileDiff(a.path, a.text);
  if (service.finish) service.finish(out, all, way);
  out.diff = diffs.true;
  out.draftDiff = diffs.false;
  return out;
}
