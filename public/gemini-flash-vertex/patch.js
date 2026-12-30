// Row 7309: gemini-3.6-flash and gemini-3.7-flash end on Google Cloud (Vertex AI) on January 28, 2027. With an API key (the Gemini API)
// the same names go on, so this first sorts out which service a line asks. Then the name changes, and with it the settings the
// successor refuses. No file is added. Pure (tested); runs in the visitor's browser, nothing is sent.
import { COMMENT, diffOf, importRow, isCjs, langOf, lineAt, lineStarts } from '../scan/fix/engine.js';

// ".sure": the person said that the lines we cannot place use an API key, so only the certain ones change.
export const WAYS = ['hydrogen', 'flash38', 'hydrogen.sure', 'flash38.sure'];
export const TARGET = { hydrogen: 'gemini-4-hydrogen', flash38: 'gemini-3.8-flash' };
export const modelOf = (way) => way.split('.')[0];

const ID = /(?<![\w.]|(?<!:)-)gemini-3\.[67]-flash(?![\w-]|\.\w)/g;
const HAS = /gemini-3\.[67]-flash/;
const OFF = /GENAI_USE_(VERTEXAI|ENTERPRISE)\W{1,8}(false|0)\b|\bvertexai['"]?\s*[:=]\s*(False|false)\b/g;
const CLOUD = /\bvertexai['"]?\s*[:=]\s*(True|true)\b|\benterprise\s*[:=]\s*(True|true)\b|GENAI_USE_(VERTEXAI|ENTERPRISE)\b|aiplatform|(?:import|from)\s+vertexai\b|vertexai\.init|@google-cloud\/vertexai|ai-sdk\/google-vertex|langchain[-_]google[-_]vertexai|\bChatVertexAI\b|\bVertexAI\s*\(|Backend(VertexAI|Enterprise)\b|\.(vertexAI|enterprise)\(\s*true|publishers\/google\/models|\bVertexAIBackend\b|\bgetVertexAI\b|vertex_ai\/|vertexai\/|\bgoogle-vertex\b/;
const KEY = /generativelanguage\.googleapis|\b(GEMINI|GOOGLE)(_AI)?_API_KEY\b|@ai-sdk\/google['"]|google\.generativeai|@google\/generative-ai|\bGoogleAIBackend\b|createGoogleGenerativeAI|\bgenai\.Client\(\s*api_key|GoogleGenAI\(\s*\{\s*apiKey/;
const MIDDLE = /openrouter|ai-gateway|\baiGateway\b/i;

const signs = (text) => { const t = text.replace(OFF, ''); return { cloud: CLOUD.test(t), key: KEY.test(t) || /BackendGeminiAPI|vertexai['"]?\s*[:=]\s*(False|false)\b/.test(text), middle: MIDDLE.test(t) }; };
/** Which service a name in this place asks: 'cloud' | 'key' | 'other' | 'unsure' */
function serviceOf(before, file, project) {
  const prefix = /([\w.-]+)\/$/.exec(before)?.[1] || '';
  if (/^(vertex_ai|vertexai|vertex|google-vertex)$/.test(prefix) || /publishers\/google\/models\/$/.test(before)) return 'cloud';
  if (/^(gemini|googleai|google-genai|google_genai)$/.test(prefix) || /v1(beta|alpha)?\/models\/$/.test(before)) return 'key';
  if (prefix === 'google' && !file.cloud) return file.middle || !file.key ? 'other' : 'unsure';
  if (prefix && !/^(google|models)$/.test(prefix)) return 'other';
  for (const s of [file, project]) { if (s.cloud && s.key) return 'unsure'; if (s.cloud) return 'cloud'; if (s.key) return 'key'; }
  return 'unsure';
}

/** The language of pasted code without a file name. */
export function guessLang(text) {
  if (/<\?php|\$\w+\s*=/.test(text)) return 'php';
  if (/^\s*package\s+[\w.]+;|\bpublic\s+(static\s+)?(class|void)\b/m.test(text)) return 'java';
  if (/^\s*package\s+\w+\s*$|:=|\bfunc\s+\w*\s*\(/m.test(text)) return 'go';
  if (/^\s*curl\s/m.test(text)) return 'sh';
  if (/^\s*[{[]/.test(text) && /"\s*:/.test(text)) return 'json';
  if (/^\s*[A-Z][A-Z0-9_]+=\S/m.test(text) && !/\(/.test(text)) return 'env';
  if (!/\b(const|let|var)\s|require\(|=>|from\s+['"]/.test(text) && /^\s*(def|import|from|with|async\s+def)\s+\w|\w+\s*=\s*[\w.]+\(|\b(True|None)\b/m.test(text)) return 'py';
  return 'js';
}
export const nameFor = (lang) => ({ js: 'gemini.js', py: 'gemini_example.py', php: 'gemini.php', go: 'gemini.go', java: 'Gemini.java', sh: 'gemini.sh', json: 'gemini.json', env: 'settings.env' })[lang];
const NAMES = { js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', py: 'Python', php: 'PHP', go: 'Go', java: 'Java', kt: 'Kotlin', cs: 'C#', rb: 'Ruby', rs: 'Rust', swift: 'Swift', dart: 'Dart', scala: 'Scala', sh: 'shell', tf: 'Terraform', yml: 'YAML', yaml: 'YAML', json: 'JSON', ipynb: 'notebook' };
const extOf = (path) => (/\.([a-z]+)$/i.exec(path) || [])[1]?.toLowerCase() || '';
const SKIP = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|uv\.lock|go\.sum|Cargo\.lock)$|\.(mdx?|rst|csv|lock|map)$|\.min\.js$/i;
const NOTE = /^\s*(#(?!\[)|\/\/|\*|\/\*|--(?!\w)|;)/;

export const WHY = {
  list: 'This is an entry in a list of models, with its own limits or prices. Add one for the new name instead of renaming it.',
  there: 'The new name already stands in this file. Take the old one out where both are offered.',
  apart: 'We cannot see which model this setting goes to: other Gemini models stand in this file too. If it goes to the new one, set the thinking level to LOW, MEDIUM or HIGH.',
  both: 'thinking_level stands beside it. The two together are refused: take the number out.',
  budget: 'The new model refuses a thinking budget (HTTP 400). Set the thinking level instead: LOW, MEDIUM or HIGH.',
  penalty: 'Gemini 4 refuses this setting (HTTP 400). Take it out.',
  candidates: 'Gemini 4 gives one answer to a request (HTTP 400 for more). Send the request again for each further answer.',
  cache: 'Gemini 4 has no cache of your own making. Take this out and put the fixed text at the start of the prompt: from 4,096 tokens on Google caches it by itself. Or choose gemini-3.8-flash above.',
};
/** A thinking budget as a level. The numbers are ours; Google names no table for them. */
export const levelFor = (n) => (n < 0 ? 'MEDIUM' : n <= 4096 ? 'LOW' : n <= 16384 ? 'MEDIUM' : 'HIGH');
const sameCase = (old, word) => (old === old.toUpperCase() ? word.toUpperCase() : old === old.toLowerCase() ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase());

function readFile(f, project, way) {
  const { text, path } = f;
  const own = signs(text);
  const lang = langOf(path);
  const ext = extOf(path);
  const model = modelOf(way);
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const x = { f, lang, rows: new Map(), edits: [], keyed: 0, other: 0, unsure: 0, needs: false, settings: false, old: 0, notes: [] };
  const comment = (row) => (lang ? COMMENT[lang] : NOTE).test(lines[row]);
  const put = (row, why = '') => { if (!x.rows.get(row)) x.rows.set(row, why); };
  const newName = new RegExp(`(?<![\\w.-])${TARGET[model].replace(/\./g, '\\.')}(?![\\w-])`);
  const named = lines.some((l, i) => newName.test(l) && !comment(i));
  for (const m of text.matchAll(ID)) {
    const row = lineAt(starts, m.index);
    if (comment(row)) continue;
    const where = serviceOf(text.slice(starts[row], m.index), own, project);
    if (where === 'key') { x.keyed += 1; continue; }
    if (where === 'other') { x.other += 1; continue; }
    if (where === 'unsure') { x.unsure += 1; if (way.endsWith('.sure')) continue; }
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/^\\?['"`]?\]?\s*(:(?![\w/-])|=>)/.test(after) && !/^:\w/.test(after)) { put(row, WHY.list); continue; }
    if (named) { put(row, WHY.there); continue; }
    x.edits.push({ at: m.index, end: m.index + m[0].length, put: TARGET[model] });
    put(row);
  }
  // Settings: in a file with a line that changes, or in one that asks Google Cloud and names no model itself.
  if (!x.edits.length && !(own.cloud && !own.key && !/gemini-\d/.test(text))) return x;
  // Whose setting is it? The nearest model name decides: ours (true), another model's (false), not to be seen (null).
  const mine = new Set(x.edits.map((e) => lineAt(starts, e.at)));
  const models = lines.map((l, i) => (/gemini-\d/.test(l) && !comment(i) ? i : -1)).filter((i) => i !== -1);
  const others = models.some((i) => !mine.has(i));
  const ours = (row) => {
    let best = null;
    for (const i of models) if (Math.abs(i - row) <= 8 && (best === null || Math.abs(i - row) < Math.abs(best - row) || (Math.abs(i - row) === Math.abs(best - row) && mine.has(i)))) best = i;
    return best !== null ? mine.has(best) : others ? null : true;
  };
  const each = (re, fn) => { for (const m of text.matchAll(re)) { const row = lineAt(starts, m.index); if (!comment(row) && ours(row) !== false) fn(m, row, ours(row)); } };
  each(/(?<![\w$])(['"]?)(thinking_budget|thinkingBudget)\1(\s*[:=]\s*)(-?\d+)(?![\w.])/g, (m, row, sure) => {
    x.settings = true;
    if (!sure) { put(row, WHY.apart); return; }
    if (/thinking_?level['"]?\s*[:=]/i.test(lines.slice(Math.max(0, row - 3), row + 4).join('\n'))) { put(row, WHY.both); return; }
    if ((lang && lang !== 'py' && lang !== 'js') || ext === 'ipynb' || ext === 'java') { put(row, WHY.budget); return; }
    const level = levelFor(Number(m[4]));
    const key = m[2] === 'thinking_budget' ? 'thinking_level' : 'thinkingLevel';
    const low = /langchain|ChatVertexAI|ai-sdk|providerOptions/.test(text);
    let value = /^(ya?ml)$/.test(ext) && !m[1] ? level : `"${low ? level.toLowerCase() : level}"`;
    if (lang === 'js') { if (/@google\/genai/.test(text) && !low) { value = `ThinkingLevel.${level}`; x.needs = true; } else if (!m[1]) value = value.replace(/"/g, "'"); }
    x.edits.push({ at: m.index, end: m.index + m[0].length, put: `${m[1]}${key}${m[1]}${m[3]}${value}` });
    put(row);
  });
  each(/(?<![\w$])(?:\.)?thinking_?budget\s*[:(]\s*(?:[\w.]+(?:\[\w+\])?\()?\s*(-?\d+)/gi, (m, row, sure) => { if (!x.rows.get(row) && !x.edits.some((e) => lineAt(starts, e.at) === row && /thinking/i.test(e.put))) { x.settings = true; put(row, sure ? WHY.budget : WHY.apart); } });
  each(/thinking_?level['"]?\s*[:=(]\s*(?:[\w.]*?|['"`])(minimal)(?!\w)/gi, (m, row, sure) => {
    x.settings = true;
    if (!sure) { put(row, WHY.apart); return; }
    const at = m.index + m[0].length - m[1].length;
    x.edits.push({ at, end: at + m[1].length, put: sameCase(m[1], 'low') });
    put(row);
  });
  if (/thinking_?level['"]?\s*[:=(]/i.test(text)) x.settings = true;
  if (model === 'hydrogen') {
    each(/(?<![\w$])(?:frequency|presence)_?penalty['"]?\s*[:=(]\s*-?[\d.]+/gi, (m, row, sure) => { if (sure) put(row, WHY.penalty); });
    each(/(?<![\w$])candidate_?count['"]?\s*[:=(]\s*([2-9]|\d\d)\b/gi, (m, row, sure) => { if (sure) put(row, WHY.candidates); });
    each(/(?<![\w$])cached_?content['"]?\s*(?:=(?!=)|:)\s*(?!None|null|undefined|str\b|string\b|Optional)[\w'"`$]|\bcaches\.create\s*\(|(?<![\w$])CachedContent\.create\s*\(/gi, (m, row, sure) => { if (sure) put(row, WHY.cache); });
  }
  each(/vertexai\.(?:preview\.)?generative_models|@google-cloud\/vertexai['"]/g, (m, row) => { x.old ||= row + 1; });
  const was = new Set(x.edits.map((e) => text.slice(e.at, e.end)).filter((s) => HAS.test(s)));
  if (was.size > 1) x.notes.push([Math.min(...mine), `gemini-3.6-flash and gemini-3.7-flash both become ${TARGET[model]} in this file. Where they stood side by side, take the double out.`]);
  for (const i of mine) if (/Gemini 3\.[67] Flash/i.test(lines[i].replace(ID, ''))) x.notes.push([i, 'The label people see still has the old name.']);
  return x;
}

/** files: [{ path, text }] -> the same shape as makePatch of public/scan/fix/engine.js, with keyed, other and unsure: the names that do not (or may not) end. */
export function makePatch(files, way = 'hydrogen', { only } = {}) {
  if (!WAYS.includes(way)) throw new Error('unknown way');
  const out = { places: [], changed: [], added: [], notes: [], diff: '', draftDiff: '', langs: [], keyed: 0, other: 0, unsure: 0, settings: false };
  const read = files.filter((f) => !SKIP.test(f.path));
  const each = read.map((f) => signs(f.text));
  const project = { cloud: each.some((s) => s.cloud), key: each.some((s) => s.key) };
  const all = read.filter((f, i) => HAS.test(f.text) || each[i].cloud).map((f) => readFile(f, project, way));
  for (const k of ['keyed', 'other', 'unsure']) out[k] = all.reduce((n, x) => n + x[k], 0);
  out.open = way.endsWith('.sure') ? 0 : out.unsure;   // lines in the list of which we do not know the service
  // A file with settings only counts when the name stands somewhere else in the project.
  const hit = all.some((x) => x.edits.some((e) => e.put === TARGET[modelOf(way)]) || [...x.rows.values()].some((w) => w === WHY.list || w === WHY.there));
  if (!hit) return out;
  for (const x of all) {
    const lines = x.f.text.split('\n');
    for (const [i, why] of [...x.rows].sort((a, b) => a[0] - b[0])) out.places.push({ path: x.f.path, line: i + 1, text: lines[i].trim().slice(0, 220), state: why ? 'hand' : 'patched', why });
    if (x.settings) out.settings = true;
    if (x.old) out.notes.push({ path: x.f.path, line: x.old, note: 'Google has stopped this library: versions after June 24, 2026 come without it. The new name can work with an old version, but move to the Google Gen AI library (google-genai, @google/genai) with this change.' });
    for (const [i, note] of x.notes) out.notes.push({ path: x.f.path, line: i + 1, note });
    if (!x.edits.length || (only && x.f.path !== only)) continue;
    let next = '';
    let from = 0;
    for (const e of x.edits.sort((a, b) => a.at - b.at)) { if (e.at < from) continue; next += x.f.text.slice(from, e.at) + e.put; from = e.end; }
    const after = (next + x.f.text.slice(from)).split('\n');   // no edit adds or removes a line
    const rows = new Map();
    lines.forEach((l, i) => { if (after[i] !== l) rows.set(i, after[i]); });
    const more = [];
    let imported = '';
    if (x.needs && !/\bThinkingLevel\b/.test(x.f.text)) {
      imported = isCjs(x.f) ? "const { ThinkingLevel } = require('@google/genai');" : "import { ThinkingLevel } from '@google/genai';";
      more.push({ before: importRow(lines, 'js'), text: imported + (lines[0].endsWith('\r') ? '\r' : '') });
    }
    out.changed.push({ path: x.f.path, lang: x.lang || 'text', name: NAMES[extOf(x.f.path)] || 'settings', imported, rows: [...rows].map(([i, t]) => ({ line: i + 1, before: lines[i].trim(), after: t.trim() })) });
    out.diff += diffOf(x.f.path, x.f.text, rows, more);
  }
  out.langs = [...new Set(out.changed.map((c) => c.lang))];
  return out;
}
