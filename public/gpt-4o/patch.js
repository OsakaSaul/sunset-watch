// Row 7307: makes the change for code and settings files that name an OpenAI model ending on January 14, 2027 (gpt-4o, gpt-4o-mini,
// gpt-4.1, gpt-4.1-mini and their dated names). Pure (tested); runs in the visitor's browser, nothing is sent.
// The idea: the new name alone is not enough. The new models think by default and then refuse temperature, top_p, logprobs and
// (in Chat Completions) function calls, and they refuse max_tokens. So the change also switches the thinking off, the way the
// old models answered, and renames max_tokens. A place that only lists a name (a comment, a test, a price table) is not a break.
import { diffOf, lineAt, lineStarts } from '../scan/fix/engine.js';

// Both take reasoning effort "none" and, with it, the old settings (vendor's model pages and migration guide, read 2026-12-29).
export const MODELS = { luna: 'gpt-6-luna', sol: 'gpt-6-sol' };
export const WAYS = Object.keys(MODELS);

const NAME = 'gpt-4o(?:-mini)?(?:-2024-(?:08-06|11-20|07-18))?|gpt-4\\.1(?:-mini)?(?:-2025-04-14)?';
const VOICE = 'gpt-realtime-mini-2025-12-15|gpt-realtime-2025-08-28|gpt-realtime-mini|gpt-realtime|gpt-audio-mini-2025-12-15|gpt-audio-2025-08-28|gpt-audio-mini|gpt-audio|gpt-4o-mini-realtime|gpt-4o-realtime|gpt-4o-mini-audio|gpt-4o-audio|gpt-4o-mini-transcribe-2025-03-20';
const GONE = 'gpt-4o-2024-05-13|gpt-4\\.1-nano(?:-2025-04-14)?|chatgpt-4o-latest|gpt-4o(?:-mini)?-(?:realtime|audio)-preview(?:-\\d{4}-\\d\\d-\\d\\d)?|gpt-4o(?:-mini)?-search-preview(?:-\\d{4}-\\d\\d-\\d\\d)?';
const EDGE = ['(?<![\\w.])(?<!(?:^|[^:])-)(?:', ')(?![\\w-]|\\.\\w)'];
const ANY = () => new RegExp(`${EDGE[0]}(?<now>${NAME})|(?<voice>${VOICE})|(?<gone>${GONE})${EDGE[1]}`, 'g');
export const MENTIONS = /gpt-4o|gpt-4\.1|gpt-realtime|gpt-audio|GPT_?4(?:o|O|_1|Dot1)/;

/** The vendor's named replacement for the voice names of January 20. */
export function voiceNext(name) {
  if (/transcribe/.test(name)) return 'gpt-4o-mini-transcribe-2025-12-15';
  if (/audio/.test(name)) return 'gpt-audio-1.5';
  return /mini/.test(name) ? 'gpt-realtime-2.1-mini' : 'gpt-realtime-2.1';
}
function goneOn(name) {
  if (/realtime-preview/.test(name)) return ['May 7, 2026', /mini/.test(name) ? 'gpt-realtime-2.1-mini' : 'gpt-realtime-2.1'];
  if (/audio-preview/.test(name)) return ['May 7, 2026', 'gpt-audio-1.5'];
  if (/search-preview/.test(name)) return ['July 23, 2026', 'gpt-5.6-terra'];
  if (/chatgpt/.test(name)) return ['February 17, 2026', 'gpt-6-luna'];
  return ['October 23, 2026', /nano/.test(name) ? 'gpt-5.6-luna' : 'gpt-5.6-sol'];
}

const EXT = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js', astro: 'js', html: 'js', htm: 'js', py: 'py', php: 'php', rb: 'rb', go: 'go', java: 'java', kt: 'kt', kts: 'kt', cs: 'cs', swift: 'swift', rs: 'rs', scala: 'scala', dart: 'dart', ex: 'ex', exs: 'ex', lua: 'lua', r: 'r', pl: 'pl', sh: 'sh', bash: 'sh', zsh: 'sh', json: 'json', jsonc: 'json', ipynb: 'ipynb', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', tf: 'tf', env: 'env', md: 'text', mdx: 'text', txt: 'text', rst: 'text', prisma: 'js' };
export const LANG_NAMES = { js: 'JavaScript', py: 'Python', php: 'PHP', rb: 'Ruby', go: 'Go', java: 'Java', kt: 'Kotlin', cs: 'C#', swift: 'Swift', rs: 'Rust', scala: 'Scala', dart: 'Dart', ex: 'Elixir', lua: 'Lua', r: 'R', pl: 'Perl', sh: 'shell', json: 'settings', ipynb: 'notebook', yaml: 'settings', toml: 'settings', ini: 'settings', tf: 'settings', env: 'settings', docker: 'settings' };
/** A settings file by name: .env.example and the like, a Dockerfile. */
export function langOf(path) {
  const base = String(path).split('/').pop();
  if (/^\.env(\.|$)|\.env(\.[\w-]+)?$|^env\.(example|sample|template)$/i.test(base)) return 'env';
  if (/^(Dockerfile|Containerfile)(\.|$)|\.dockerfile$/i.test(base)) return 'docker';
  return EXT[(/\.([a-z]+)$/i.exec(base) || [])[1]?.toLowerCase()] || null;
}
/** The language of pasted text without a file name. */
export function guessLang(text) {
  if (/<\?php|curl_setopt|\$\w+\s*=>?\s/.test(text)) return 'php';
  if (/^\s*[{[]/.test(text) && /^\s*"[\w.-]+"\s*:/m.test(text) && !/=>|\bconst\b/.test(text)) return 'json';
  if (/^\s*package\s+\w+\s*$|:=|\bopenai\.(ChatModel)?GPT4/m.test(text)) return 'go';
  if (/^\s*curl\s|^#!.*\b(ba|z)?sh\b/m.test(text)) return 'sh';
  if (/^\s*[A-Z][A-Z0-9_]+=\S*\s*$/m.test(text) && !/[({;]/.test(text)) return 'env';
  if (/^\s*(def|import|from)\s+\w|\bopenai\.\w+(\.\w+)*\(\s*$|\w\(\s*\w+\s*=\s*["']|^\s*\w+\s*=\s*\w+\(/m.test(text) && !/\b(const|let|var)\s|require\(|=>|from\s+['"]/.test(text)) return 'py';
  if (/^[\w.-]+:(\s|$)/m.test(text) && !/[;{(]/.test(text)) return 'yaml';
  return 'js';
}
export const nameFor = (lang) => ({ js: 'chat.js', py: 'chat.py', php: 'chat.php', go: 'chat.go', sh: 'chat.sh', json: 'settings.json', yaml: 'settings.yaml', env: '.env.example' })[lang] || 'chat.txt';

const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|__mocks__|mocks?|__snapshots__|fixtures?|testdata|cassettes|e2e)(\/)|[._-](test|spec)\.[a-z]+$|(^|\/)(test_[^/]+|conftest)\.py$|_test\.(py|go|rb)$|Tests?\.(cs|java|kt|php|swift)$/i;
const DOC_PATH = /(^|\/)(docs?|changelogs?|locales?|i18n|translations?)\//i;

// ---- Reading a file: its strings and comments, its brackets ----
const LINE_COMMENT = { js: ['//'], php: ['//', '#'], go: ['//'], java: ['//'], kt: ['//'], cs: ['//'], swift: ['//'], rs: ['//'], scala: ['//'], dart: ['//'], json: ['//'], lua: ['--'], tf: ['#', '//'], ini: ['#', ';'] };
const BLOCK = new Set(['js', 'php', 'go', 'java', 'kt', 'cs', 'swift', 'rs', 'scala', 'dart', 'json', 'tf']);
function scan(text, lang) {
  const out = [];
  const marks = LINE_COMMENT[lang] || ['#'];
  const quotes = lang === 'json' || lang === 'ipynb' ? '"' : lang === 'js' || lang === 'go' || lang === 'sh' ? '"\'`' : '"\'';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const mark = marks.find((m) => text.startsWith(m, i));
    if (mark && !(mark === '#' && ((i > 0 && !/\s/.test(text[i - 1])) || (lang === 'php' && text[i + 1] === '[')))) {
      let e = text.indexOf('\n', i);
      if (e === -1) e = text.length;
      out.push({ type: 'comment', from: i, to: e });
      i = e;
      continue;
    }
    if (c === '/' && text[i + 1] === '*' && BLOCK.has(lang)) {
      const e = text.indexOf('*/', i + 2);
      out.push({ type: 'comment', from: i, to: e === -1 ? text.length : e + 2 });
      i = e === -1 ? text.length : e + 2;
      continue;
    }
    if (quotes.includes(c)) {
      const three = lang === 'py' && text.startsWith(c.repeat(3), i);
      const q = three ? c.repeat(3) : c;
      const long = three || c === '`' || lang === 'sh' || (lang === 'php' && !three) || lang === 'rb';
      let e = i + q.length;
      while (e < text.length && !text.startsWith(q, e)) {
        if (text[e] === '\\' && !(lang === 'sh' && c === "'")) e += 1;
        else if (text[e] === '\n' && !long) break;
        e += 1;
      }
      if (text.startsWith(q, e)) { out.push({ type: 'string', from: i, to: e + q.length, q, inner: text.slice(i + q.length, e) }); i = e + q.length; continue; }
      i += q.length;   // an apostrophe in prose, a quote inside a pattern
      continue;
    }
    i += 1;
  }
  return out;
}
const tokenAt = (tokens, pos) => {
  let a = 0; let b = tokens.length - 1;
  while (a <= b) { const m = (a + b) >> 1; if (tokens[m].to <= pos) a = m + 1; else if (tokens[m].from > pos) b = m - 1; else return tokens[m]; }
  return null;
};
// Every bracket pair outside strings and comments: { open, close, ch, parent }
function groupsOf(text, tokens) {
  const all = [];
  const stack = [];
  let t = 0;
  for (let i = 0; i < text.length; i += 1) {
    while (t < tokens.length && tokens[t].to <= i) t += 1;
    if (t < tokens.length && tokens[t].from <= i) { i = tokens[t].to - 1; continue; }
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') { const g = { open: i, close: -1, ch: c, parent: stack[stack.length - 1] || null }; stack.push(g); all.push(g); } else if (c === ')' || c === ']' || c === '}') {
      const want = c === ')' ? '(' : c === ']' ? '[' : '{';
      let k = stack.length - 1;
      while (k >= 0 && stack[k].ch !== want) k -= 1;
      if (k >= 0) { stack[k].close = i; stack.length = k; }
    }
  }
  return all.filter((g) => g.close !== -1);
}
const around = (groups, pos) => { let best = null; for (const g of groups) { if (g.open > pos) break; if (g.close > pos) best = g; } return best; };
const outer = (groups, g) => { let p = g.parent; while (p && !groups.includes(p)) p = p.parent; return p; };
// The entries of a bracket pair: [{ key, quote, sep, keyFrom, keyTo, valFrom, valTo, bare }]
function entries(text, tokens, groups, g) {
  if (g.parts) return g.parts;
  const cuts = [g.open];
  let i = g.open + 1;
  const kids = groups.filter((x) => x.parent === g);
  while (i < g.close) {
    const tok = tokenAt(tokens, i);
    if (tok) { i = tok.to; continue; }
    const kid = kids.find((x) => x.open === i);
    if (kid) { i = kid.close + 1; continue; }
    if (text[i] === ',') cuts.push(i);
    i += 1;
  }
  cuts.push(g.close);
  g.parts = [];
  for (let n = 0; n + 1 < cuts.length; n += 1) {
    let a = cuts[n] + 1;
    let b = cuts[n + 1];
    for (;;) { while (a < b && /\s/.test(text[a])) a += 1; const tok = a < b && tokenAt(tokens, a); if (tok && tok.type === 'comment') a = tok.to; else break; }
    for (;;) { while (b > a && /\s/.test(text[b - 1])) b -= 1; const tok = b > a && tokenAt(tokens, b - 1); if (tok && tok.type === 'comment') b = tok.from; else break; }
    if (a >= b) continue;
    const part = text.slice(a, b);
    const m = /^(?:(['"])([\w.$-]+)\1|([A-Za-z_$][\w$]*))(\s*(?:=>|:=|:|=(?!=))\s*)/.exec(part);
    if (m) g.parts.push({ key: m[2] || m[3], quote: m[1] || '', sep: m[4], keyFrom: a, keyTo: a + m[0].length - m[4].length, valFrom: a + m[0].length, valTo: b });
    else g.parts.push({ key: /^[A-Za-z_$][\w$]*$/.test(part) ? part : '', bare: true, quote: '', sep: '', keyFrom: a, keyTo: b, valFrom: a, valTo: b });
  }
  return g.parts;
}
const flat = (s) => String(s || '').replace(/[_\s$-]/g, '').toLowerCase();
const calleeOf = (text, g) => (g && g.ch === '(' ? (/((?:[\w$]+(?:\([^()]*\))?(?:\.|->|::|\?\.))*[\w$!]+)\s*(?:<[^()]*>)?\s*$/.exec(text.slice(Math.max(0, g.open - 200), g.open)) || [])[1] || '' : '');

// ---- What a request needs besides the name ----
const CHAT_CALL = /(completions(\.|->)(create|parse|stream|runTools|run_tools|acreate)|ChatCompletion\.a?create|(^|\.)a?completion|createChatCompletion(Stream)?|chat\(\)->create(Streamed)?|\.chat)$/i;
const SEND_CALL = /(stringify|dumps|json_encode|to_json|generate|post|fetch|request|axios|send|encode|Marshal|dict|merge|assign|create|jsonify|http_build_query)$/i;
const KNOWN_LANG = new Set(['js', 'py', 'php', 'rb', 'go', 'sh', 'json']);
/** chat | responses | wrapper-py | wrapper-js | ai | assistants | tuning | other | '' (no request here) */
function kindOf(text, tokens, groups, g, lang, modelPart) {
  const parts = entries(text, tokens, groups, g);
  const keys = new Set(parts.map((p) => flat(p.key)));
  const up = outer(groups, g);
  const call = g.ch === '(' ? calleeOf(text, g) : calleeOf(text, up);
  if (/\b(assistants|threads|runs)(\.|->)\w+$/i.test(call)) return 'assistants';
  if (/fine_?tun(ing|es)/i.test(call)) return 'tuning';
  if (/(^|\.)(ChatOpenAI|init_chat_model|initChatModel)$/.test(call)) return lang === 'py' ? 'wrapper-py' : 'wrapper-js';
  if (modelPart && /^\s*[\w.]*(anthropic|google|vertex|mistral|groq|xai|bedrock|cohere|deepseek|perplexity|togetherai|fireworks|ollama)\w*\s*\(/i.test(text.slice(modelPart.valFrom, modelPart.valTo))) return '';   // another vendor's model
  if (lang === 'js' && /(^|\.)(generateText|streamText|generateObject|streamObject)$/.test(call)) return 'ai';
  if (modelPart && /^\s*[\w.]*(openai|provider)\w*(\.\w+)?\s*\(/i.test(text.slice(modelPart.valFrom, modelPart.valTo)) && ['prompt', 'messages', 'system', 'schema', 'output', 'tools', 'instructions'].some((k) => keys.has(k))) return 'ai';
  if (/embeddings|moderations|speech|transcriptions|images/i.test(call)) return '';
  if (/responses(\.|->)(create|parse|stream)$/i.test(call) || (/responses\(\)->create/i.test(call))) return 'responses';
  const asks = keys.has('messages');
  if (!asks && keys.has('input') && (g.ch !== '(' || SEND_CALL.test(call))) return 'responses';
  if (!asks) return '';
  if (['maxtokens', 'maxoutputtokens'].some((k) => keys.has(k)) && !parts.some((p) => p.key === 'max_tokens' || p.key === 'MaxTokens')) return 'other';
  if (g.ch === '(') return CHAT_CALL.test(call) ? 'chat' : 'other';
  if (!call || (up && up.ch !== '(') || CHAT_CALL.test(call) || SEND_CALL.test(call) || lang === 'go' || lang === 'rb') return 'chat';
  return 'other';
}
/** The edits for one request. Returns the notes for a person. */
function requestEdits(ctx, g, kind, modelPart) {
  const { text, tokens, groups, lang, edits, note } = ctx;
  if (g.done) return;
  g.done = true;
  const parts = entries(text, tokens, groups, g);
  const has = (k) => parts.find((p) => flat(p.key) === k);
  const like = modelPart.bare ? { quote: '', sep: lang === 'py' && g.ch === '(' ? '=' : ': ' } : { ...modelPart, sep: modelPart.sep.replace(/\s{2,}/g, ' ') };
  const q = like.quote || (/^["'`]/.test(text.slice(modelPart.valFrom, modelPart.valTo)) ? text[modelPart.valFrom].replace('`', "'") : ctx.quote);
  const key = (k) => `${like.quote}${k}${like.quote}${like.sep}`;
  const nest = (k, v) => (lang === 'js' ? `${k}: ${v}` : lang === 'php' ? `${q}${k}${q} => ${v}` : `${q}${k}${q}: ${v}`);
  const open = lang === 'php' ? ['[', ']'] : ['{', '}'];
  const add = (t) => edits.push({ at: modelPart.valTo, end: modelPart.valTo, put: `, ${t}` });
  const rename = (from, to) => { const p = parts.find((x) => x.key === from); if (p && !p.bare && !parts.some((x) => x.key === to)) edits.push({ at: p.keyFrom, end: p.keyTo, put: `${p.quote}${to}${p.quote}` }); else if (p && p.bare) edits.push({ at: p.keyFrom, end: p.keyTo, put: `${to}: ${from}` }); };
  const at = lineAt(ctx.starts, modelPart.valFrom);
  if (kind === 'chat') {
    if (lang === 'go') { rename('MaxTokens', 'MaxCompletionTokens'); if (!has('reasoningeffort')) add('ReasoningEffort: "none"'); } else {
      rename('max_tokens', 'max_completion_tokens');
      if (!has('reasoningeffort')) add(`${key('reasoning_effort')}${q}none${q}`);
    }
  } else if (kind === 'responses') {
    if (!has('reasoning')) add(`${key('reasoning')}${lang === 'js' && !like.quote ? `{ effort: ${q}none${q} }` : `${open[0]}${nest('effort', `${q}none${q}`)}${open[1]}`}`);
  } else if (kind === 'wrapper-py') { if (!has('reasoningeffort') && !has('reasoning')) add(`reasoning_effort=${q}none${q}`); } else if (kind === 'wrapper-js') { if (!has('reasoning')) add(`reasoning: { effort: ${q}none${q} }`); } else if (kind === 'ai') {
    if (has('provideroptions')) note(at, `Put reasoningEffort: 'none' into providerOptions.openai of this call. Without it the new model thinks first, and the library drops temperature.`);
    else add(`providerOptions: { openai: { reasoningEffort: ${q}none${q} } }`);
  } else if (kind === 'other') note(at, 'This call goes through a function of your own or a library we do not know. Where it builds the request, reasoning_effort must be "none" and max_tokens must become max_completion_tokens.');
  const pred = has('prediction');
  if (pred) note(lineAt(ctx.starts, pred.keyFrom), 'Predicted outputs ("prediction") work only with the models that end. Take this setting out.');
  const kept = has('promptcacheretention');
  if (kept) note(lineAt(ctx.starts, kept.keyFrom), 'The new models use prompt_cache_options with ttl "30m" in place of prompt_cache_retention.');
  const bias = has('logitbias');
  if (bias) note(lineAt(ctx.starts, bias.keyFrom), 'logit_bias holds the numbers of word pieces. We found no page of the vendor that says they are the same in the new model: test this one.');
  if (parts.some((p) => p.bare && !p.key && /^(\*\*|\.\.\.)/.test(text.slice(p.valFrom, p.valTo)))) note(at, 'More settings are mixed into this call from elsewhere. If they bring max_tokens, it must become max_completion_tokens.');
}

// Older models and other vendors' models refuse the new setting (reasoning_effort came with o1).
const OTHERS = /["'`](gpt-3\.5|gpt-4(-|["'`])|claude-|gemini-|deepseek|llama|mistral|qwen|grok)/i;
const LISTED = {
  comment: 'In a comment.',
  text: 'In a text.',
  test: 'In a test. It breaks only if the test asks the live service.',
  docs: 'In the documentation.',
  key: 'An entry of a table (prices, sizes or the like). Add a line for the new name.',
  compare: 'A check for the old name. Decide whether it should be true for the new name too.',
  choice: 'A list of allowed names. Put the new name in; the old one fails once it is chosen after January 14.',
  type: 'A list of allowed names. Put the new name in; the old one fails once it is chosen after January 14.',
  catalog: 'An entry of a list of models. Add the new name; the old one fails once it is chosen after January 14.',
  count: 'Counts word pieces by the old name, which goes on working. Check that your version of the counter knows the new name before you change it.',
};
const HAND = {
  azure: 'Through Azure. Your deployment there has its own name and its own end date: look in the Azure portal.',
  gateway: 'Through a gateway, which has its own list of names and its own dates. Look up what it calls the new model.',
  tuned: 'A model you trained on one of these. It ends on the same day, and new ones can no longer be trained there. Move the prompt to the new model and test it.',
  tuning: 'Training of own models was switched off by the vendor on December 15, 2026. This call fails already.',
  assistants: 'The Assistants API was switched off on August 26, 2026. This call fails already; it has to move to the Responses API.',
  notebook: 'In a notebook. Change the name there, and set reasoning_effort to "none" in the same call.',
};

function patchFile(f, lang, shared, way) {
  const { text } = f;
  const next = MODELS[way];
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const res = { f, lang, places: [], listed: [], notes: [], edits: [], names: new Set(), draft: false, calls: 0 };
  const row = (pos) => lineAt(starts, pos);
  const place = (pos, state, why = '') => { const i = row(pos); if (!res.places.some((p) => p.i === i)) res.places.push({ i, state, why }); };
  const list = (pos, what) => { const i = row(pos); if (!res.listed.some((p) => p.i === i)) res.listed.push({ i, what, why: LISTED[what] }); };
  const note = (i, t) => { if (!res.notes.some((n) => n.i === i && n.t === t)) res.notes.push({ i, t }); };
  const aside = TEST_PATH.test(f.path) ? 'test' : lang === 'text' || DOC_PATH.test(f.path) ? 'docs' : '';
  if (aside) { for (const m of text.matchAll(ANY())) list(m.index, aside); return res; }
  const tokens = scan(text, lang);
  const groups = groupsOf(text, tokens);
  const quote = (text.match(/'/g) || []).length > (text.match(/"/g) || []).length && lang !== 'json' && lang !== 'go' ? "'" : '"';
  const ctx = { text, tokens, groups, lang, edits: res.edits, note, starts, quote };
  const azure = /AzureOpenAI|AzureChatOpenAI|azure_endpoint|AZURE_OPENAI|\.openai\.azure\.com|azure_deployment/.test(text) && !/api\.openai\.com|(?<![A-Za-z])OpenAI\s*\(|(?<!Azure)ChatOpenAI\s*\(/.test(text);
  let plain = text;   // the same text with its comments blanked, positions unchanged
  if (tokens.some((k) => k.type === 'comment')) { let from = 0; plain = ''; for (const k of tokens) if (k.type === 'comment') { plain += text.slice(from, k.from) + text.slice(k.from, k.to).replace(/[^\n]/g, ' '); from = k.to; } plain += text.slice(from); }
  const swap = (m) => res.edits.push({ at: m.index, end: m.index + m[0].length, put: next });
  const hold = (n) => { if (n) res.names.add(n); };
  const bareLang = ['env', 'yaml', 'toml', 'ini', 'docker', 'sh', 'tf'].includes(lang);

  // What a name found as a value means: 'use', a key of LISTED, or a key of HAND. from/to: the literal with its quotes.
  const judge = (from, to) => {
    const before = plain.slice(Math.max(0, from - 400), from);
    const after = plain.slice(to, to + 200);
    const g = around(groups, from);
    const call = calleeOf(text, g);
    if (/(===?|!==?|\bcase|\bin|\bnot in|\bis|~=?|\.eq\()\s*$/.test(before) || /^\s*(===?|!==?)/.test(after) || /^\s*\)?\s*(in|not in)\s+[\w.]/.test(after) || /^\s*->/.test(after)) return 'compare';
    if (/^\s*(:(?!:)|=>)/.test(after) && !/\?\s*$/.test(before) && lang !== 'yaml') return /\bcase\s*$/.test(before) ? 'compare' : 'key';
    if (/^\s*:/.test(after) && lang === 'yaml') return 'key';
    if (lang === 'js' && (/(^|[^|])\|\s*$/.test(before) || /^\s*\|(?!\|)/.test(after))) return 'type';
    if (g && g.ch === '(' && /(^|\.|_)(includes?\??|startsWith|starts_with|startswith|endsWith|endswith|indexOf|has|contains|equals|match|test|HasPrefix|str_starts_with|str_contains|in_array|Contains|EqualFold)$/.test(call)) return 'compare';
    if (g && g.ch === '(' && /encoding_?for_?model|get_encoding|token_?count|tokens|tokeni[sz]/i.test(call)) return 'count';
    if (g && g.ch === '(' && /(^|\.)(log|info|debug|warn|error|print|println|printf|echo|expect|toBe|toEqual|assert\w*|equal|describe|it|test)$/.test(call) && !/=\s*$/.test(before)) return 'text';
    const alone = (/[[{(,]\s*$/.test(before) || /^\s*-\s*$/.test(before.split('\n').pop())) && /^\s*([\],})]|\r?\n|$|#)/.test(after);
    if (alone && g && g.ch === '[' && !/=>\s*$/.test(before)) return 'choice';
    if (alone && g && g.ch === '{' && (lang !== 'go' || /\]\s*string\s*$/.test(plain.slice(0, g.open)))) return 'choice';
    if (!g && /['"]\s*,\s*$/.test(before) && /^\s*(,|\r?\n|$)/.test(after)) return 'choice';
    if (/^\s*-\s*$/.test(before.split('\n').pop())) return 'choice';
    if (alone && g && g.ch === '(' && !call) return 'choice';
    const lineKey = (/['"]?([\w$.-]+)['"]?\s*:\s*['"]?$/.exec(before.split('\n').pop()) || [])[1];
    const key = (lang === 'yaml' || lang === 'json') && lineKey ? lineKey : (/['"]?([A-Za-z_$][\w$.-]*)['"]?\s*(?::\s*[\w<>[\]. |?]+)?\s*(?:=>|:=|=|:)\s*['"`]?$/.exec(before) || [])[1];
    const sib = g && g.ch !== '(' ? new Set(entries(text, tokens, groups, g).map((p) => flat(p.key))) : new Set();
    const priced = [...sib].some((k) => /pric|cost|per(1k|1m|million|token)|contextwindow|contextlength|maxcontext|tokenlimit/.test(k));
    if (key && /tiktoken|encoding|tokeni[sz]er/i.test(key)) return 'count';
    if (priced && !(key && /^(default_?)?model(_?name)?$/i.test(key))) return 'catalog';
    if (key && /^model_?id$/i.test(key) && ![...sib].some((k) => /^(name|label|title|displayname|description)$/.test(k)) && [...sib].some((k) => /temperature|timeout|maxtokens/.test(k))) return 'use';
    if (key && /^(id|value|name|label|title|key|slug|displayName|display_name|text|alias|description|code|model_id|modelId|cachedResultName)$/.test(key) && (sib.size > 1 || lang === 'yaml') && !sib.has('messages') && !sib.has('rl')) return 'catalog';
    return 'use';
  };
  // The name a value is given to, for the calls that use it.
  const target = (from) => {
    const line = text.slice(starts[row(from)], from);
    const own = /([A-Za-z_$][\w$]*)['"]?\]?\s*(?::\s*[\w<>[\]. |?]+)?\s*(?:=>|:=|\?\?=|\|\|=|=|:)\s*[^=]*$/.exec(line.replace(/(===?|!==?|=>\s*\{)/g, ' '));
    if (own) hold(own[1]);
    for (const m of line.matchAll(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g)) hold(m[1]);
  };

  for (const m of text.matchAll(ANY())) {
    const pos = m.index;
    const end = pos + m[0].length;
    const tok = tokenAt(tokens, pos);
    if (tok && tok.type === 'comment') { list(pos, 'comment'); continue; }
    let from = pos;
    let to = end;
    let embedded = null;   // a request written inside a string: curl -d '{"model": ...}'
    if (tok) {
      const head = tok.inner.slice(0, pos - tok.from - tok.q.length);
      const tail = tok.inner.slice(end - tok.from - tok.q.length);
      if (lang === 'ipynb') { if (/model\w*\\?["']?\s*[=:]\s*\\?["']$/i.test(head)) place(pos, 'hand', HAND.notebook); else list(pos, 'text'); continue; }
      if (/(^|[\s:|,])$/.test(head) && /^([,|]|$)/.test(tail) && /,/.test(head + tail) && !/\n/.test(tok.inner)) { list(pos, 'choice'); continue; }
      if (/ft:$/.test(head)) { place(pos, 'hand', HAND.tuned); continue; }
      if (/(^|["'\s])[\w.-]+\/$/.test(head) && /^(:[\w-]+)?($|["'\\\s])/.test(tail)) { if (/^[\w.-]+\/$/.test(head) && !['choice', 'key', 'catalog', 'compare', 'type'].includes(judge(tok.from, tok.to))) place(pos, 'hand', HAND.gateway); else list(pos, 'text'); continue; }
      if (/^\s*(openai:)?$/.test(head) && tail.trim() === '') { from = tok.from; to = tok.to; } else if (bareLang && /:-$|=$/.test(head) && /^\}?$/.test(tail.trim())) { from = pos; } else {
        embedded = /(\\*["'])model\1(\s*:\s*)\1$/.exec(head);
        if (!embedded || !tail.startsWith(embedded[1])) { list(pos, 'text'); continue; }
      }
    } else if (bareLang) {
      const line = text.slice(starts[row(pos)], pos);
      const rest = lines[row(pos)].slice(end - starts[row(pos)]);
      if (!/^\s*(["'}\\,;)]|$|#)/.test(rest)) { list(pos, 'text'); continue; }
      if (/(^|[\s"'=:])[\w.-]+\/$/.test(line)) { place(pos, 'hand', HAND.gateway); continue; }
      if (/ft:$/.test(line)) { place(pos, 'hand', HAND.tuned); continue; }
      if (!/([=:]\s*|:-|--?[\w-]*model[\s=]+|^\s*ENV\s+\S+\s+|^\s*-\s+)$/i.test(line)) { list(pos, 'text'); continue; }
    } else { list(pos, 'text'); continue; }

    const verdict = embedded ? 'use' : judge(from, to);
    if (LISTED[verdict]) { list(pos, verdict); continue; }
    if (m.groups.voice) { place(pos, 'hand', `Voice name, ends on January 20, 2027. The vendor names ${voiceNext(m[0])} in its place. Test the sound and the pauses before you switch.`); continue; }
    if (m.groups.gone) { const [day, to2] = goneOn(m[0]); place(pos, 'hand', `Ended on ${day} already. The vendor's way on is ${to2}.`); continue; }
    if (azure || /(azure\w*|deployment\w*)['"]?\s*[:=]\s*$/i.test(text.slice(starts[row(from)], from))) { place(pos, 'hand', HAND.azure); continue; }
    if (lang === 'yaml' && /litellm_params/.test(text)) { place(pos, 'hand', HAND.gateway); continue; }

    if (embedded) {
      const q = embedded[1];
      const base = tok.from + tok.q.length;
      swap(m);
      if (new RegExp(`${q.replace(/\\/g, '\\\\')}messages${q.replace(/\\/g, '\\\\')}\\s*:`).test(tok.inner)) {
        const mt = tok.inner.indexOf(`${q}max_tokens${q}`);
        if (mt !== -1) res.edits.push({ at: base + mt, end: base + mt + q.length * 2 + 10, put: `${q}max_completion_tokens${q}` });
        if (!tok.inner.includes(`${q}reasoning_effort${q}`)) res.edits.push({ at: end + q.length, end: end + q.length, put: `, ${q}reasoning_effort${q}${embedded[2]}${q}none${q}` });
      } else if (new RegExp(`${q.replace(/\\/g, '\\\\')}input${q.replace(/\\/g, '\\\\')}\\s*:`).test(tok.inner)) res.edits.push({ at: end + q.length, end: end + q.length, put: `, ${q}reasoning${q}${embedded[2]}{${q}effort${q}${embedded[2]}${q}none${q}}` });
      place(pos, 'patched');
      continue;
    }
    // The request around it, if this is one.
    let g = around(groups, from);
    if (g && g.ch === '(' && /(openai|provider)\w*(\.\w+)?$/i.test(calleeOf(text, g)) && !entries(text, tokens, groups, g).some((p) => p.key)) g = outer(groups, g);
    const partOf = (x) => x && entries(text, tokens, groups, x).find((p) => /^(model|modelname|modelid)$/.test(flat(p.key)) && !p.bare && p.valFrom <= from && p.valTo >= to && !/[;]/.test(text.slice(p.valFrom, p.valTo)));
    let part = partOf(g);
    for (let up = 0; !part && g && g.ch === '(' && up < 2; up += 1) { const o = outer(groups, g); part = partOf(o); if (part || (o && o.ch === '(')) g = o; else break; }
    const kind = part && KNOWN_LANG.has(lang) ? kindOf(text, tokens, groups, g, lang, part) : '';
    if (kind === 'assistants' || kind === 'tuning') { place(pos, 'hand', HAND[kind]); continue; }
    swap(m);
    if (kind) { requestEdits(ctx, g, kind, part); res.calls += 1; }
    target(from);
    const filled = /([A-Za-z_$][\w$]*)(\.|->|\[['"])[Mm]odel(['"]\])?\s*=\s*$/.exec(text.slice(starts[row(from)], from));
    if (!kind && filled && !/self|this|config|cfg|opts|options|settings|args/i.test(filled[1])) note(row(pos), 'The request is filled line by line here. Set the reasoning effort to "none" in the same place, and send the limit as max_completion_tokens, not max_tokens.');
    place(pos, 'patched');
    if (!KNOWN_LANG.has(lang) && !bareLang && /max_?tokens|temperature|top_?p\b|\btools?\b/i.test(text)) note(row(pos), 'We change the name here. In the same request, set the reasoning effort to "none", and send the limit as max_completion_tokens, not max_tokens.');
    if (part && !kind && (lang === 'json' || lang === 'js') && entries(text, tokens, groups, g).some((p) => /^(temperature|maxtokens|topp)$/.test(flat(p.key)))) note(row(pos), 'These settings are read by code elsewhere. The request that code sends needs reasoning_effort "none", and max_completion_tokens in place of max_tokens.');
  }

  // Names of the model as constants of a client library.
  const CONST = lang === 'go' ? /\b(?:openai|shared)\.(?:ChatModel)?GPT4(?:oMini|o|Dot1Mini|Dot1|_1Mini|_1)(?:20240806|20241120|20240718|2024_08_06|2024_11_20|2024_07_18|20250414|2025_04_14)?\b/g : lang === 'java' || lang === 'kt' ? /\bChatModel\.GPT_4(?:O_MINI|O|_1_MINI|_1)(?:_2024_08_06|_2024_11_20|_2024_07_18|_2025_04_14)?\b/g : null;
  if (CONST) {
    for (const m of text.matchAll(CONST)) {
      const pos = m.index;
      const tok = tokenAt(tokens, pos);
      if (tok) { list(pos, tok.type === 'comment' ? 'comment' : 'text'); continue; }
      const v = judge(pos, pos + m[0].length);
      if (LISTED[v]) { list(pos, v); continue; }
      if (azure) { place(pos, 'hand', HAND.azure); continue; }
      res.edits.push({ at: pos, end: pos + m[0].length, put: lang === 'go' ? `"${next}"` : `ChatModel.of("${next}")` });
      const g = around(groups, pos);
      const part = lang === 'go' && g && entries(text, tokens, groups, g).find((p) => flat(p.key) === 'model' && p.valFrom <= pos && p.valTo >= pos);
      const kind = part ? kindOf(text, tokens, groups, g, lang, part) : '';
      if (kind) { requestEdits(ctx, g, kind, part); res.calls += 1; } else if (lang !== 'go') note(row(pos), 'We change the name here. In the same request, set the reasoning effort to "none", and send the limit as max_completion_tokens, not max_tokens.');
      target(pos);
      place(pos, 'draft');
    }
  }
  if (['go', 'java', 'kt', 'cs', 'swift', 'rs', 'scala', 'dart', 'ex', 'r', 'pl', 'lua'].includes(lang)) { res.draft = true; for (const p of res.places) if (p.state === 'patched') p.state = 'draft'; }
  res.ctx = ctx;
  res.shared = shared;
  return res;
}

const TELLING = /model|gpt|llm/i;
const PLAIN = new Set(['model', 'models', 'modelname', 'modelid', 'llm', 'gpt', 'llmmodel']);
// The calls that take the model from a variable or a setting which holds one of the names.
function patchCalls(x, shared) {
  const { text, tokens, groups, lang, note } = x.ctx;
  if (!['js', 'py', 'php', 'rb', 'go'].includes(lang) || !/messages|input|ChatOpenAI|init_?chat_?model|generateText|streamText|generateObject|streamObject/i.test(text)) return;
  const starts = x.ctx.starts;
  const lines = text.split('\n');
  const held = new Set([...x.names].map(flat).filter((n) => TELLING.test(n) || n.length > 5));
  const isHeld = (s) => [...s.matchAll(/[A-Za-z_$][\w$]*/g)].some((m) => held.has(flat(m[0])) || (shared.has(flat(m[0])) && !PLAIN.has(flat(m[0]))));
  for (let round = 0, grew = true; round < 4 && grew; round += 1) {
    grew = false;
    for (const l of lines) {
      const m = /([A-Za-z_$][\w$]*)['"]?\]?\s*(?::\s*[\w<>[\]. |?]+)?\s*(?::=|\?\?=|\|\|=|(?<![=!<>])=(?![=>])|:|=>)\s*([^;]*)$/.exec(l.replace(/\s*(#|\/\/)\s.*$/, ''));
      if (m && TELLING.test(m[1]) && !held.has(flat(m[1])) && isHeld(m[2]) && !/[=!]==?|\?.*:/.test(m[2])) { held.add(flat(m[1])); grew = true; }
    }
  }
  for (const g of groups) {
    if (g.done) continue;
    const parts = entries(text, tokens, groups, g);
    const part = parts.find((p) => /^(model|modelname)$/.test(flat(p.key)));
    if (!part) continue;
    const val = text.slice(part.valFrom, part.valTo);
    if (val.length > 300 || /[;{]/.test(val) || /["'`][\w./:-]*["'`]/.test(val.replace(/["'`][A-Z0-9_]+["'`]/g, ''))) continue;
    const kind = kindOf(text, tokens, groups, g, lang, part);
    if (!kind || kind === 'other' || kind === 'assistants' || kind === 'tuning') continue;
    const i = lineAt(starts, part.valFrom);
    if (!isHeld(val)) { if (shared.size && !/claude|gemini|anthropic|mistral|llama|deepseek|groq/i.test(val) && parts.some((p) => /^(maxtokens|temperature|topp|tools|functions)$/.test(flat(p.key)))) note(i, `This call takes its model from ${val.trim().slice(0, 60)}, and we could not see where that is set. If it is one of the names that end, add reasoning_effort "none" and send max_completion_tokens in place of max_tokens.`); continue; }
    requestEdits(x.ctx, g, kind, part);
    x.calls += 1;
    if (OTHERS.test(text)) note(i, 'This file names other models too. An older one or one of another vendor can refuse the reasoning setting: send it only with the new name if this call can get such a model.');
    if (!x.places.some((p) => p.i === i)) x.places.push({ i, state: x.draft ? 'draft' : 'patched', why: 'The model of this call is set elsewhere. These are the settings the new one needs.' });
  }
  if (x.calls) lines.forEach((l, i) => { if (/(\[['"]max_tokens['"]\]|\.max_tokens)\s*=(?!=)/.test(l)) note(i, 'max_tokens is set here on its own. The new models take max_completion_tokens.'); });
  if (held.size) lines.forEach((l, i) => { const m = /encoding_for_model\(([^)]*)\)|encodingForModel\(([^)]*)\)/i.exec(l); if (m && isHeld(m[1] || m[2] || '')) note(i, x.lang === 'py' ? 'tiktoken does not know the new name (read on December 29, 2026) and stops here with a KeyError. Use tiktoken.get_encoding("o200k_base") for an estimate.' : 'This counts word pieces by the model\'s name. Check that your version of the counter knows the new name: an unknown one stops here with an error.'); });
}

/**
 * files: [{ path, text }], way: one of WAYS. only: write the change for this one file (the places of all files are still listed).
 * -> { places: [{ path, line, text, state: 'patched'|'draft'|'hand', why }], listed: [{ path, line, text, why }],
 *      changed: [{ path, lang, rows: [{ line, before, after }] }], added: [], notes: [{ path, line, note }], diff, draftDiff }
 * places: where a request, a default or a setting uses a name that ends. listed: where a name only stands in a list.
 */
export function makePatch(files, way = 'luna', { only } = {}) {
  if (!MODELS[way]) throw new Error('unknown way');
  const all = [];
  const shared = new Set();
  const rest = [];
  for (const f of files) {
    const lang = langOf(f.path);
    if (!lang || f.text.length > 2e6) continue;
    if (!MENTIONS.test(f.text)) { rest.push([f, lang]); continue; }
    all.push(patchFile(f, lang, shared, way));
  }
  for (const x of all) if (x.edits.length) for (const n of x.names) if (TELLING.test(n) && !PLAIN.has(flat(n)) && flat(n).length >= 6) shared.add(flat(n));
  if (shared.size) for (const [f, lang] of rest) if (/max_tokens|MaxTokens|messages|\binput\b|ChatOpenAI|generateText|streamText|generateObject|streamObject/.test(f.text) && !TEST_PATH.test(f.path) && !DOC_PATH.test(f.path)) all.push(patchFile(f, lang, shared, way));
  for (const x of all) if (x.ctx) patchCalls(x, shared);

  const out = { places: [], listed: [], changed: [], added: [], notes: [], diff: '', draftDiff: '', langs: [] };
  if (all.some((x) => x.edits.length)) for (const x of all) for (const p of x.listed) if (['compare', 'key', 'choice', 'type'].includes(p.what)) x.notes.push({ i: p.i, t: `This knows only the old name, and the change sends ${MODELS[way]}. If the model of this project comes by here, add the new name, or it is no longer found.` });
  all.sort((a, b) => files.indexOf(a.f) - files.indexOf(b.f));
  for (const x of all) {
    const { path, text } = x.f;
    const lines = text.split('\n');
    const show = (i) => (lines[i] || '').trim().slice(0, 220);
    x.places.sort((a, b) => a.i - b.i);
    for (const p of x.places) out.places.push({ path, line: p.i + 1, text: show(p.i), state: p.state, why: p.why });
    for (const p of x.listed) if (!x.places.some((q) => q.i === p.i)) out.listed.push({ path, line: p.i + 1, text: show(p.i), why: p.why }); 
    if (only && path !== only) continue;
    x.notes.sort((a, b) => a.i - b.i);
    for (const n of x.notes) {
      const same = out.notes.find((o) => o.path === path && o.note === n.t);
      if (!same) out.notes.push({ path, line: n.i + 1, lines: [n.i + 1], note: n.t }); else if (!same.lines.includes(n.i + 1)) same.lines.push(n.i + 1);
    }
    if (!x.edits.length) continue;
    // At one spot (after the name) the change of the name comes first, what is added comes after it.
    const edits = x.edits.map((e, n) => ({ ...e, n })).sort((a, b) => a.at - b.at || a.end - b.end || a.n - b.n);
    let next = '';
    let from = 0;
    for (const e of edits) { if (e.at < from) continue; next += text.slice(from, e.at) + e.put; from = e.end; }
    next += text.slice(from);
    const after = next.split('\n');   // no edit adds or removes a line break
    const rows = new Map();
    lines.forEach((l, i) => { if (after[i] !== l) rows.set(i, after[i]); });
    out.changed.push({ path, lang: x.lang, name: LANG_NAMES[x.lang] || 'settings', imported: '', rows: [...rows].map(([i, t]) => ({ line: i + 1, before: lines[i].trim(), after: t.trim() })) });
    out[x.draft ? 'draftDiff' : 'diff'] += diffOf(path, text, rows, []);
  }
  for (const n of out.notes) if (n.lines.length > 1) n.note += ` The same at line${n.lines.length > 2 ? 's' : ''} ${n.lines.slice(1, 13).join(', ')}${n.lines.length > 13 ? ' and more' : ''}.`;
  out.langs = [...new Set(out.changed.map((c) => c.lang))];
  return out;
}
