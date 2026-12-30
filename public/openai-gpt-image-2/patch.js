// Row 7310: makes the change for code and settings files that name gpt-image-2 (OpenAI ends it on February 10, 2027). Pure (tested);
// runs in the visitor's browser, nothing is sent. The new name is enough here: same addresses, same fields, same answer (OpenAI's
// guides and reference, read 2026-12-30). So there is no stand-in file. What the name does change is said as a note at its line:
// the quality words cost something else, input_fidelity goes, no Batch mark. Names at another company or at Azure stay.
import { diffOf, lineAt, lineStarts } from '../scan/fix/engine.js';

export const MODELS = { flare: 'gpt-image-2.6-flare', sunburst: 'gpt-image-2.6-sunburst' };
export const WAYS = Object.keys(MODELS);

/** Tokens of one finished image, by the sum in OpenAI's own calculator (guide "Image generation", read 2026-12-30). */
const EDGE = { old: { low: 16, medium: 48, high: 96 }, new: { low: 16, medium: 24, high: 48, xhigh: 64, max: 96 } };
const TIMES = { low: 4.2, medium: 3.3, high: 1, xhigh: 1, max: 1 };
export function tokens(model, quality, width = 1024, height = 1024) {
  const long = Math.max(width, height);
  const other = EDGE[model][quality] / (long / Math.min(width, height));
  const floor = Math.floor(other);
  const side = other - floor === 0.5 ? floor + (floor % 2) : Math.round(other);
  const n = Math.ceil((EDGE[model][quality] * side * (2e6 + width * height)) / 4e6);
  return model === 'new' ? Math.ceil(n * TIMES[quality]) : n;
}

const EXT = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js', astro: 'js', html: 'js', htm: 'js', py: 'py', ipynb: 'json', php: 'php', rb: 'rb', go: 'go', java: 'java', kt: 'kt', kts: 'kt', cs: 'cs', swift: 'swift', rs: 'rs', scala: 'scala', dart: 'dart', ex: 'ex', exs: 'ex', lua: 'lua', r: 'r', pl: 'pl', sh: 'sh', bash: 'sh', zsh: 'sh', json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', tf: 'tf' };
export const LANG_NAMES = { js: 'JavaScript', py: 'Python', php: 'PHP', rb: 'Ruby', go: 'Go', java: 'Java', kt: 'Kotlin', cs: 'C#', swift: 'Swift', rs: 'Rust', scala: 'Scala', dart: 'Dart', ex: 'Elixir', lua: 'Lua', r: 'R', pl: 'Perl', sh: 'shell' };
const BARE = new Set(['env', 'yaml', 'toml', 'ini', 'docker', 'sh', 'tf']);   // a value can stand there without quotes
const HASH = new Set(['py', 'rb', 'sh', 'yaml', 'toml', 'ini', 'env', 'docker', 'tf', 'ex', 'r', 'pl']);
/** The kind of a file by its name, also .env.example and Dockerfile. */
export function kindOfFile(path) {
  const base = String(path).split('/').pop();
  if (/^\.env(\.|$)|\.env(\.[\w-]+)?$|^env\.(example|sample|template)$/i.test(base)) return 'env';
  if (/^(Dockerfile|Containerfile)(\.|$)|\.dockerfile$/i.test(base)) return 'docker';
  return EXT[(/\.([a-z]+)$/i.exec(base) || [])[1]?.toLowerCase()] || null;
}
/** The kind of pasted text without a file name. */
export function guessLang(text) {
  if (/<\?php|curl_setopt|\$\w+\s*=>?\s/.test(text)) return 'php';
  if (/^\s*[{[]/.test(text) && /^\s*"[\w.-]+"\s*:/m.test(text) && !/=>|\bconst\b/.test(text)) return 'json';
  if (/^\s*package\s+\w+\s*$|:=/m.test(text)) return 'go';
  if (/^\s*curl\s|^#!.*\b(ba|z)?sh\b/m.test(text)) return 'sh';
  if (/^\s*[A-Z][A-Z0-9_]+=\S*\s*$/m.test(text) && !/[({;]/.test(text)) return 'env';
  if (/^\s*(def|import|from)\s+\w|\w\(\s*\w+\s*=\s*["']|^\s*\w+\s*=\s*\w+[.\w]*\(/m.test(text) && !/\b(const|let|var)\s|require\(|=>|from\s+['"]/.test(text)) return 'py';
  if (/^[\w.-]+:(\s|$)/m.test(text) && !/[;{(]/.test(text)) return 'yaml';
  return 'js';
}
export const nameFor = (lang) => ({ js: 'images.js', py: 'images.py', php: 'images.php', go: 'images.go', sh: 'images.sh', json: 'settings.json', yaml: 'settings.yaml', env: '.env.example' })[lang] || 'images.txt';

const NOW = 'gpt-image-2(?:-2026-04-21)?';
const GONE = 'gpt-image-1(?:\\.5|-mini)?(?:-20\\d\\d-\\d\\d-\\d\\d)?|chatgpt-image-latest';
const NAMES = () => new RegExp(`(?<![\\w.])(?<!(?:^|[^:])-)(?:(?<now>${NOW})|(?<gone>${GONE}))(?![\\w-]|\\.\\w)`, 'g');
const CONSTS = {   // names in OpenAI's own Go and Java libraries
  go: [/\bopenai\.ImageModelGPTImage2(?:_2026_04_21)?\b(?!_)/g, (next) => `openai.ImageModel("${next}")`],
  java: [/\bImageModel\.GPT_IMAGE_2(?:_2026_04_21)?\b(?!_)/g, (next) => `ImageModel.of("${next}")`],
};
CONSTS.kt = CONSTS.java;
export const NEAR = /gpt-image-[12]|chatgpt-image-latest|ImageModelGPTImage2|ImageModel\.GPT_IMAGE_2/;

const MODEL_KEY = /model(?:[_-]?(?:id|name))?["'`]?\]?\)?\s*(?::\s*\w+\s*=|\?\?=|\|\|=|:=|=>|=|:|,)\s*(?:[\w.$[\]("']+\s*(?:\|\||\?\?|\?:|\bor\b|,)\s*)?$/i;
const PRICED = /pric|cost|\busd\b|per_?(image|token|million|1[km])/i;
const DAY = (name) => (/^gpt-image-1(-20|$)/.test(name) ? 'October 23, 2026' : 'December 1, 2026');
const WHY = {
  azure: 'Through Azure. Microsoft has its own day for this model, March 1, 2027 in the schedule we read on December 30, 2026. Make a deployment of the new model there and put its name here.',
  gateway: 'The name of another company\'s service, which passes your request on. It has its own names and its own days: look up there what it calls the new model.',
  host: (h) => `This file sends its requests to ${h}, not to OpenAI. That service has its own names and its own days: ask it for the new name before you change this.`,
  both: 'The new name is in this file already. Take this line out once nothing uses the old name.',
  dated: 'A list with both old names. The new model has no name with a date: take this line out, the line without the date gets the new name.',
  list: 'A long list of models. Add the new name to it. The old one fails from February 10 on when somebody chooses it.',
  gone: (n) => `${n} ended on ${DAY(n)}: a call with it fails already. The new name takes its place too.`,
};
const NOTE = {
  low: () => `Quality "low" costs more with the new model: ${tokens('new', 'low').toLocaleString('en-US')} tokens for a 1024x1024 picture instead of ${tokens('old', 'low').toLocaleString('en-US')}, at the same price for a token. Compare it with "medium".`,
  high: () => `Quality "high" is another setting now: ${tokens('new', 'high').toLocaleString('en-US')} tokens for a 1024x1024 picture instead of ${tokens('old', 'high').toLocaleString('en-US')}. As many as before are spent with "max". Compare both on your own pictures.`,
  fidelity: 'Take input_fidelity out for this model. OpenAI says to leave it away for gpt-image-2 and everything after it.',
  batch: 'OpenAI\'s page for the new model does not mark Batch as supported, but its price list has a batch price. Send one small batch before you rely on it.',
  price: 'This looks like a table of costs. A token costs the same with the new model, but a picture takes another number of tokens. Put in new numbers.',
  label: 'The name people read here still says GPT Image 2.',
};

// Where a comment is, line by line; in Python also the texts between three quotes.
function aside(lines, lang) {
  let block = '';
  return lines.map((l) => {
    if (lang === 'py') {
      const q = (l.match(/"""|'''/g) || []);
      const was = block;
      for (const x of q) block = block ? (block === x ? '' : block) : x;
      if (was || (q.length && !/=\s*[rbuf]*("""|''')|\(\s*[rbuf]*("""|''')/i.test(l))) return 'text';
      return /^\s*#/.test(l) ? 'comment' : '';
    }
    if (HASH.has(lang)) return /^\s*#/.test(l) ? 'comment' : '';
    if (lang === 'lua') return /^\s*--/.test(l) ? 'comment' : '';
    return /^\s*(\/\/|\/\*|\*|<!--)/.test(l) || (lang === 'php' && /^\s*#(?!\[)/.test(l)) ? 'comment' : '';
  });
}

function hostOf(lines, side) {
  const text = lines.filter((l, i) => !side[i]).join('\n');
  if (/api\.openai\.com/.test(text)) return '';
  for (const m of text.matchAll(/https?:\/\/([\w.-]+\.[a-z]{2,})(?::\d+)?([\w./-]*)/gi)) {
    if (/(^|\.)(openai\.com|github\.com|githubusercontent\.com|example\.(com|org)|chatgpt\.com|w3\.org|schema\.org|json-schema\.org|npmjs\.com|placehold\.co|microsoft\.com)$/i.test(m[1])) continue;
    const head = text.slice(Math.max(0, m.index - 80), m.index);
    if (/\/images\/(generations|edits)/i.test(m[2]) || /(base_?_?url|api_?base|api_?url|endpoint)\w*["'`]?\]?\s*(\?\?=|:=|=>|[:=,(])[^\n]{0,60}$/i.test(head)) return m[1];
  }
  return '';
}

function patchFile(f, lang, next) {
  const { text } = f;
  const lines = text.split('\n');
  const starts = lineStarts(text);
  const side = aside(lines, lang);
  const out = { f, lang, places: new Map(), edits: [], notes: new Map() };
  const place = (i, state, why = '') => { const p = out.places.get(i); if (!p || (state === 'hand' && p.state !== 'hand')) out.places.set(i, { state, why }); };
  const note = (i, t) => { if (![...out.notes.values()].some((l) => l.includes(t))) out.notes.set(i, [...(out.notes.get(i) || []), t]); };
  const azure = /(^|\/)azure\//i.test(f.path) || /AzureOpenAI|azure_endpoint|\.openai\.azure\.com|services\.ai\.azure\.com|AZURE_OPENAI/i.test(text) && !/api\.openai\.com|(?<!Azure|\w)OpenAI\s*\(/.test(text);
  const host = azure ? '' : hostOf(lines, side);
  const litellm = /litellm/i.test(text) && !/openrouter/i.test(text);
  const found = [];
  for (const m of text.matchAll(NAMES())) {
    const pos = m.index;
    const row = lineAt(starts, pos);
    if (side[row] === 'comment') continue;
    const before = text.slice(Math.max(0, pos - 240), pos);
    const after = text.slice(pos + m[0].length, pos + m[0].length + 160);
    const line = text.slice(starts[row], pos);
    // The whole value is the name, in quotes (also \" inside a text) or bare in a settings file or a command.
    const q = /(\\*["'`])((?:[\w.-]+[/:])*)$/.exec(before);
    const whole = q && (after.startsWith(q[1]) || (q[2] && /^\/[\w/-]+["'`]/.test(after)) || (/^\}/.test(after) && BARE.has(lang)));
    const bare = !whole && (BARE.has(lang) || lang === 'json') && (/(?:[=:]\s*|:-|^\s*-\s+|--?[\w-]*model[\s=]+|^\s*ENV\s+\S+\s+)((?:[\w.-]+\/)*)["']?$/i.exec(line));
    const form = !whole && !bare && /["'\s]model=$/.test(line) && lang === 'sh';
    if (!whole && !form && !(bare && /^\s*(["'}\\,;)]|\s|$|#)/.test(after.split('\n')[0] || ''))) continue;
    if (bare && lang === 'yaml' && !/^\s*(["'},]|$|#|\r|:)/.test(after.split('\n')[0])) continue;   // a sentence
    if (bare && ['sh', 'docker'].includes(lang) && /[=:]\s+["']?$/.test(line)) continue;   // "usage: gpt-image-2 ..."
    const lead = whole ? q[2] : bare ? bare[1] || '' : '';
    if (whole && /`/.test(q[1]) && (!['js', 'sh', 'go'].includes(lang) || /[\w.,]\s$/.test(before.slice(0, q.index)))) continue;   // `gpt-image-2` in a sentence
    if (whole && /[A-Za-z]{2,}[ ]$/.test(before.slice(0, q.index)) && !/\b(in|is|or|and|not|if|else|elif|case|when|then|return|yield|default|echo|print|set|export|const|of)[ ]$/i.test(before.slice(0, q.index)) && lang !== 'sh' && !(q[1].length === 1 && /:[ ]$/.test(before.slice(0, q.index)))) continue;   // a name quoted in a sentence
    const put = whole ? before.slice(0, q.index) : before.slice(0, before.length - lead.length);
    if (/\/\s*$|\b(join|Path|resolve|mkdir|opendir)\s*\([^()\n]*$/.test(put) || /^["'`][ \t]*\/(?!\/)/.test(after)) continue;   // a folder of that name
    const use = MODEL_KEY.test(put) || Boolean(form) || (Boolean(bare) && /model/i.test(line));
    if (side[row] === 'text' && !use) continue;
    if (/\b(startsWith|starts_with|startswith|HasPrefix|str_starts_with|hasPrefix|str_contains|strpos|stripos|Contains|contains|includes?\??|indexOf)\s*\([^()[\]]*$/.test(put)) continue;   // true for the new name as well
    const key = /^["'`]?\s*(:(?!:)|=>)/.test(after) && !/\?\s*$/.test(put) && !use;
    const item = !use && !key && ((/(^|[^\w)\]]\s*)[[{,(|]\s*$/.test(put) || /^\s*-\s*["']?$/.test(line)) && /^["'`]?\s*([\],})|]|\r?\n|$)/.test(after));
    const entry = key || item || /\bcase\s*(["'\w.-]+\s*,\s*)*$/.test(put) || (!use && /gpt_?image_?2\w*["'`]?\s*(:\s*[\w.]+\s*)?=\s*[^=]*$/i.test(line)) || /\b(id|value|slug|key|name)["']?\s*:\s*$/.test(put);
    found.push({ m, pos, row, lead, use, entry, key, gone: Boolean(m.groups.gone), name: m[0] });
  }
  const consts = CONSTS[lang];
  if (consts) for (const m of text.matchAll(consts[0])) { const row = lineAt(starts, m.index); if (side[row] !== 'comment') found.push({ m, pos: m.index, row, lead: '', constant: true, entry: /\bcase\b|,\s*$|\{\s*$|ID:\s*$/.test(text.slice(starts[row], m.index)), name: m[0] }); }

  const names = new Set([...text.matchAll(/(?<![\w./-])(?:gpt-image-[\w.-]*\w|chatgpt-image-latest|dall-e-\d)/g)].map((m) => m[0]));
  const models = new Set([...text.matchAll(/(?<![\w/-])(?:gpt|claude|gemini|dall-e|imagen|llama|mistral|qwen|deepseek|grok|flux|sora|tts|whisper|text-embedding|o\d)-[\w.-]*\w/g)].map((m) => m[0]));
  const hasNew = /(?<![\w./-])gpt-image-2\.6-(flare|sunburst)(?![\w-])|ImageModelGPTImage2_6|GPT_IMAGE_2_6/.test(text);
  const bothOld = found.some((x) => x.entry && x.name === 'gpt-image-2') && found.some((x) => x.entry && /2026-04-21/.test(x.name));
  for (const x of found) {
    if (x.gone && !x.use) continue;   // an ended name in a list or a check breaks nothing
    if (x.lead && !(litellm && x.lead === 'openai/') && x.lead !== 'openai:') { place(x.row, 'hand', /^azure[/:]/.test(x.lead) ? WHY.azure : WHY.gateway); continue; }
    if (azure) { place(x.row, 'hand', WHY.azure); continue; }
    if (host) { place(x.row, 'hand', WHY.host(host)); continue; }
    if (x.gone && names.size > 1) { place(x.row, 'hand', WHY.gone(x.name)); continue; }
    if (x.entry && hasNew) { place(x.row, 'hand', WHY.both); continue; }
    if (x.entry && bothOld && /2026.04.21/.test(x.name)) { place(x.row, 'hand', WHY.dated); continue; }
    if (x.entry && models.size > 14) { place(x.row, 'hand', WHY.list); continue; }
    out.edits.push({ at: x.pos, end: x.pos + x.m[0].length, put: x.constant ? consts[1](next) : next });
    place(x.row, 'patched');
    const near = lines.slice(x.row, x.row + 3).join('\n');
    if (x.key && (PRICED.test(near) || PRICED.test(lines.slice(Math.max(0, x.row - 6), x.row).join('\n')))) note(x.row, NOTE.price);
    if (/GPT[ -]Image[ -]2(?![.\d])/i.test(lines[x.row].replace(/gpt-image-2/g, ''))) note(x.row, NOTE.label);
  }
  if (out.edits.length) {
    lines.forEach((l, i) => {
      if (side[i]) return;
      const quality = /\bquality["'`]?\]?\s*(?::=|=>|[:=])\s*["'`](low|high)["'`]/i.exec(l)?.[1]?.toLowerCase();
      if (quality) note(i, NOTE[quality]());
      if (/\binput_?fidelity["'`]?\s*(?::=|=>|[:=])/i.test(l)) note(i, NOTE.fidelity);
      if (/\/v1\/batches|\bbatches\.create\s*\(/.test(l)) note(i, NOTE.batch);
    });
    out.edits.sort((a, b) => a.at - b.at);
  }
  return out;
}

/** files: [{ path, text }], way: one of WAYS. The answer has the shape of public/scan/fix/engine.js makePatch. */
export function makePatch(files, way = 'flare', { also = () => [], only } = {}) {
  if (!MODELS[way]) throw new Error('unknown way');
  const out = { places: [], changed: [], added: [], notes: [], diff: '', draftDiff: '', langs: [], edits: false };
  for (const f of files) {
    const lang = kindOfFile(f.path);
    if (!lang || !NEAR.test(f.text) || /\.d\.ts$|-lock\.json$|(^|\/)(package|composer)\.json$/.test(f.path)) continue;
    const r = patchFile(f, lang, MODELS[way]);
    if (!r.places.size && !r.edits.length) continue;
    const lines = f.text.split('\n');
    for (const [i, p] of [...r.places].sort((a, b) => a[0] - b[0])) out.places.push({ path: f.path, line: i + 1, text: (lines[i] || '').trim().slice(0, 220), state: p.state, why: p.why });
    if (/images\s*[.(]\s*\)?\s*\.?\s*edit|images\/edits/.test(f.text)) out.edits = true;
    if (!r.edits.length || (only && only !== f.path)) continue;
    let next = '';
    let from = 0;
    for (const e of r.edits) { next += f.text.slice(from, e.at) + e.put; from = e.end; }
    next += f.text.slice(from);
    const after = next.split('\n');
    const rows = new Map();
    lines.forEach((l, i) => { if (after[i] !== l) rows.set(i, after[i]); });
    const name = LANG_NAMES[lang] || 'settings';
    out.changed.push({ path: f.path, lang, name, imported: '', rows: [...rows].map(([i, t]) => ({ line: i + 1, before: lines[i].trim(), after: t.trim() })) });
    if (!out.langs.includes(lang)) out.langs.push(lang);
    out.diff += diffOf(f.path, f.text, rows, []);
    for (const [i, list] of [...r.notes].sort((a, b) => a[0] - b[0])) for (const t of list) out.notes.push({ path: f.path, line: i + 1, note: t });
  }
  return out;
}
