// Row 7306: finds the calls to OpenAI's old speech and transcription names and says what they become. Pure (tested); the engine
// (public/scan/fix/engine.js) writes the imports and the diff. A plain transcription only gets the new name. Everything else goes
// through a stand-in file (recipes/openai-audio, copied into helpers.js by the build) that takes the old call and answers in the old shape.
import { HELPERS } from './helpers.js';
import { COMMENT, LANGS, heldNames, inside, langOf, lineAt, lineStarts, makePatch as write, regionsOf } from '../scan/fix/engine.js';

export { langOf };
export const SPEECH_WAYS = ['chat', 'realtime', 'elevenlabs', 'own'];
export const HEAR_WAYS = ['openai', 'groq', 'own'];
export const WAYS = SPEECH_WAYS.flatMap((s) => HEAR_WAYS.map((h) => `${s}.${h}`));
export const RUNS = Object.fromEntries(Object.entries(LANGS).map(([k, v]) => [k, v.run]));

const DAY = '(?:-\\d{4}-\\d{2}-\\d{2})?';
const SPEECH_NAME = `tts-1(?:-hd)?(?:-1106)?|gpt-4o-mini-tts${DAY}`;
const HEAR_NAME = `whisper-1|gpt-4o(?:-mini)?-transcribe(?:-diarize)?${DAY}`;
const named = (names, flags = '') => new RegExp(`(?<![\\w./-])(?:${names})(?![\\w-])`, flags);
const SPEECH_ID = named(SPEECH_NAME);
const HEAR_ID = named(HEAR_NAME);
const ADDRESS = /api\.openai\.com\/v1\/audio\/(speech|transcriptions|translations)\b/i;
const SDK = /\.audio\s*\.\s*(speech|transcriptions|translations)\s*\.|\.Audio\.a?(transcribe|translate)\b|\.createTranscription\s*\(|->audio\(\)\s*->\s*(speech|transcribe|translate)\b|\.Create(Speech|Transcription|Translation)\s*\(|\bAudioClient\s*\(/;
const SPEAKS = /audio\s*\.\s*speech|\/audio\/speech|audio\(\)\s*->\s*speech|CreateSpeech|TTSModel|SpeechModel/;
export const kindOf = (text) => (SPEECH_ID.test(text) || SPEAKS.test(text) ? 'speech' : 'hear');

/** The language of pasted code without a file name. */
export function guessLang(text) {
  if (/<\?php|\$\w+\s*=|curl_setopt|->audio\(\)/.test(text)) return 'php';
  if (/^\s*package\s+\w+\s*$|:=|\bfunc\s+\w*\s*\(/m.test(text)) return 'go';
  if (/^\s*using\s+[\w.]+;|\bnew\s+(HttpClient|AudioClient)\b|\bstring\s+\w+\s*=|\bvar\s+\w+\s*=\s*await\s+\w+\.\w+Async/m.test(text)) return 'cs';
  if (!/\b(const|let|var)\s|require\(|=>|from\s+['"]|\.create\(\s*\{/.test(text) && /^\s*(def|import|from|with|async\s+def)\s+\w|\.create\(|\.Audio\.|requests\.post/m.test(text)) return 'py';
  return 'js';
}
export const nameFor = (lang) => ({ js: 'audio.js', py: 'audio_example.py', php: 'audio.php', go: 'audio.go', cs: 'Audio.cs' })[lang] || 'audio.txt';

const FILES = { js: 'openai-audio-adapter.mjs', py: 'openai_audio_adapter.py', php: 'openai_audio_adapter.php' };
export const fileFor = (lang) => FILES[lang];
const EXPORTS = 'audioSpeech, audioTranscribe, audioTranslate, audioFetch, audioAxios';
export function helperText(kind, way) {
  const [speech, hear] = way.split('.');
  // PHP has no WebSocket: its file keeps to the way that needs one web request.
  const t = (HELPERS[kind] || HELPERS.js).replaceAll('__SPEECH__', kind === 'php' && speech === 'realtime' ? 'chat' : speech).replaceAll('__TRANSCRIBE__', hear);
  if (kind === 'cjs') return `${t.replace(/^export /gm, '')}\nmodule.exports = { ${EXPORTS} };\n`;
  return kind === 'ts' ? `// @ts-nocheck\n${t}` : t;
}

const HAND = {
  times: 'This call asks for times or subtitles, which gpt-transcribe does not give. Choose Groq or your own server for transcription and the change is written.',
  translate: 'This call translates into English, which gpt-transcribe does not do. Choose Groq or your own server for transcription and the change is written.',
  diarize: 'This call asks who speaks when. OpenAI names no successor that does it for a recording. Take a service made for speaker labels here.',
  raw: 'This call reads the raw answer of OpenAI\'s library, which a stand-in does not have. Change it by hand: the new request is under "Lines that need you".',
  aiohttp: 'This call is made with aiohttp or by hand-made form data, which the stand-in does not take. The new request is under "Lines that need you".',
  library: 'This goes through a library that asks for the old name itself. Update the library, or change the call by hand: the new request is under "Lines that need you".',
  draft: 'No stand-in for this language yet. The new request, and where each old field goes, is under "Lines that need you".',
  options: 'This call also sets a language, a format or times, which change with the name. The new request is under "Lines that need you".',
};
const BY_HAND = {
  browser: 'This script stands inside a page, where the patch does not reach. A key in a page can be read by everyone: move the call to your server and patch it there.',
  elsewhere: 'The old name stands here, but the call that uses it was not found. Change the name together with that call.',
  base: HAND.library, language: HAND.draft,
};

const TIMES = /verbose_json|['"](srt|vtt)['"]|timestamp_granularities|\bAudioTranscriptionFormat\.(Srt|Vtt|Verbose)|TimestampGranularities|AudioResponseFormat(SRT|VTT|VerboseJSON)/;
// Nothing in the request but the recording, the name, and perhaps a hint: then the new name alone is the whole change.
const plain = (s) => !/\blanguage\b|Language\s*[:=]|timestamp_granularities|TimestampGranularities|chunking_strategy|diariz|\.\.\.[\w$]|\*\*\w/.test(s) && !TIMES.test(s) && !/response_format|ResponseFormat|\bFormat\s*:/.test(s.replace(/['"]?response_format['"]?\s*[:=,(]+\s*['"]json['"]/g, ''));
const JS_NAME = '((?:this\\.)?[\\w$]+(?:\\(\\))?(?:[?!]?\\.[\\w$]+(?:\\(\\))?)*?)';
const PY_NAME = '((?:self\\.)?\\w+(?:\\(\\))?(?:\\.\\w+(?:\\(\\))?)*?)';

function findCalls(file, lang, seeds, way) {
  const { text } = file;
  const [, hear] = way.split('.');
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const region = regionsOf(lines, lang);
  const regionText = (row) => { const a = region(row); let b = row; while (b + 1 < lines.length && region(b + 1) === a) b += 1; return { from: starts[a], text: lines.slice(a, b + 1).join('\n') }; };
  const out = { places: [], edits: [], needs: new Set(), hands: new Map(), kinds: new Map(), names: [], hand: 'elsewhere', covers: new Set() };
  const renamed = new Set();   // functions in which the new name alone was the change
  const taken = [];      // [from, to] of the calls already dealt with: names inside them are not places of their own
  const inTaken = (at) => taken.some(([a, b]) => at >= a && at < b);
  const place = (row, kind) => { if (!out.kinds.has(row)) { out.places.push(row); out.kinds.set(row, kind); } };
  const hand = (row, kind, why) => { place(row, kind); out.hands.set(row, why); };
  const comment = (at) => COMMENT[lang].test(lines[lineAt(starts, at)]);
  // The old name becomes the new one, in a stretch of text. -> was one there?
  const rename = (from, piece) => {
    let n = 0;
    for (const m of piece.matchAll(new RegExp(`${named(HEAR_NAME).source}|(?<=\\bopenai\\.)(?:AudioModel)?Whisper1\\b`, 'g'))) {
      const at = from + m.index;
      if (comment(at) || out.edits.some((e) => e.at === at)) continue;
      const constant = /Whisper1/.test(m[0]);
      const start = constant ? at - 'openai.'.length : at;
      out.edits.push({ at: start, end: at + m[0].length, put: constant ? '"gpt-transcribe"' : 'gpt-transcribe' });
      place(lineAt(starts, at), 'hear');
      renamed.add(region(lineAt(starts, at)));
      n += 1;
    }
    return n > 0;
  };
  const calls = function* (re) {
    for (const m of text.matchAll(re)) {
      if (comment(m.index) || inTaken(m.index)) continue;
      const open = m.index + m[0].length - 1;
      const args = inside(text, open);
      if (args) yield { m, open, args, row: lineAt(starts, m.index), head: text.slice(starts[lineAt(starts, m.index)], m.index) };
    }
  };
  // One call of OpenAI's own library.
  const library = (c, receiver, what, { async = false, stream = false, raw = false } = {}) => {
    const { args, row, m, open } = c;
    const kind = what === 'speech' ? 'speech' : 'hear';
    const literal = /\bmodel['"]?\s*[:=]\s*['"`]([^'"`]+)['"`]/.exec(args.inner);
    const old = literal && (kind === 'speech' ? SPEECH_ID : HEAR_ID).test(literal[1]);
    if ((literal && !old) || (!old && /groq|azure|mistral/i.test(receiver))) { taken.push([m.index, args.end]); return; }
    taken.push([m.index, args.end]);
    if (raw || (stream && kind === 'hear') || /[\r\n]/.test(text.slice(m.index, open))) { hand(row, kind, HAND.raw); return; }
    if (kind === 'hear') {
      if (/diariz/.test(args.inner)) { hand(row, kind, HAND.diarize); return; }
      if (hear === 'openai' && what === 'translations') { hand(row, kind, HAND.translate); return; }
      if (hear === 'openai' && TIMES.test(args.inner)) { hand(row, kind, HAND.times); return; }
      if (hear === 'openai' && old && plain(args.inner)) { rename(open + 1, args.inner); return; }
    }
    const base = { speech: ['audioSpeech', 'audio_speech'], transcriptions: ['audioTranscribe', 'audio_transcribe'], translations: ['audioTranslate', 'audio_translate'] }[what];
    const name = lang === 'js' ? base[0] : `${base[1]}${stream ? '_stream' : ''}${async ? '_async' : ''}`;
    out.edits.push({ at: m.index, end: open, put: `${name}(${receiver})` });
    out.needs.add(name);
    out.covers.add(kind);
    place(row, kind);
  };

  if (lang === 'js') {
    for (const c of calls(new RegExp(`(?<![\\w$.])${JS_NAME}[?!]?\\s*\\.audio\\s*\\.\\s*(speech|transcriptions|translations)\\s*\\.\\s*create\\s*\\(`, 'g'))) library(c, c.m[1], c.m[2]);
    for (const c of calls(/\.createTranscription\s*\(/g)) {
      if (!HEAR_ID.test(c.args.inner)) continue;
      taken.push([c.m.index, c.args.end]);
      if (hear === 'openai' && (c.args.inner.match(/,/g) || []).length <= 1) rename(c.open + 1, c.args.inner); else hand(c.row, 'hear', HAND.library);
    }
    for (const c of calls(/\.(transcription|speech)\s*\(/g)) {   // the AI SDK: openai.speech('tts-1')
      const name = /^\s*['"`]([^'"`]+)['"`]\s*$/.exec(c.args.inner);
      if (!name || !(c.m[1] === 'speech' ? SPEECH_ID : HEAR_ID).test(name[1])) continue;
      taken.push([c.m.index, c.args.end]);
      if (c.m[1] === 'transcription' && hear === 'openai' && !/diariz/.test(name[1])) rename(c.open + 1, c.args.inner); else hand(c.row, c.m[1] === 'speech' ? 'speech' : 'hear', HAND.library);
    }
  }
  if (lang === 'py') {
    const onlyAsync = /\bAsyncOpenAI\b/.test(text) && !/(?<!Async)OpenAI\s*\(/.test(text);
    for (const c of calls(new RegExp(`(?<![\\w.])${PY_NAME}\\.audio\\.(speech|transcriptions|translations)\\.(with_streaming_response\\.|with_raw_response\\.)?create\\s*\\(`, 'g'))) {
      const stream = /streaming/.test(c.m[3] || '');
      library(c, c.m[1], c.m[2], { stream, raw: /raw/.test(c.m[3] || ''), async: stream ? /\basync\s+with\s+$/.test(c.head) : /\bawait\s+\(?\s*$/.test(c.head) || onlyAsync });
    }
    for (const c of calls(/(?<![\w.])((?:self\.)?\w+(?:\.\w+)*\.Audio\.(a?)(transcribe|translate))\s*\(/g)) {
      taken.push([c.m.index, c.args.end]);
      const old = HEAR_ID.test(c.args.inner);
      if (hear === 'openai' && c.m[3] === 'translate') hand(c.row, 'hear', HAND.translate);
      else if (hear === 'openai' && TIMES.test(c.args.inner)) hand(c.row, 'hear', HAND.times);
      else if (hear === 'openai' && old && plain(c.args.inner)) rename(c.open + 1, c.args.inner);
      else if (c.m[2]) hand(c.row, 'hear', HAND.library);
      else { const n = `audio_${c.m[3]}_v0`; out.edits.push({ at: c.m.index, end: c.open, put: `${n}(${c.m[1]})` }); out.needs.add(n); out.covers.add('hear'); place(c.row, 'hear'); }
    }
  }

  // Requests made straight to the address.
  const web = {
    js: [[/(?<![\w$.])((?:window\.|globalThis\.)?fetch)\s*\(/g, () => 'audioFetch', 'audioFetch'], [/(?<![\w$.])((?:this\.)?axios(?:\.(?:post|request))?)\s*\(/g, (r) => `audioAxios(${r})`, 'audioAxios']],
    py: [[/(?<![\w.])((?:self\.)?(?:requests|httpx|[\w.]*?(?:session|client|http)\w*)\.post)\s*\(/gi, null, null]],
  }[lang] || [];
  const { has, any } = web.length || lang === 'php' ? heldNames(lines, lang, ADDRESS, seeds) : { has: () => false, any: false };
  // A plain transcription in this function: the name alone changes.
  const plainHere = (row) => {
    const r = regionText(row);
    return hear === 'openai' && !ADDRESS.exec(r.text)?.[1]?.startsWith('translations') && HEAR_ID.test(r.text) && !SPEECH_ID.test(r.text) && plain(r.text) && rename(r.from, r.text);
  };
  const kindHere = (row, args) => {
    const near = ADDRESS.exec(args)?.[1] || ADDRESS.exec(regionText(row).text)?.[1];
    if (near) return near === 'speech' ? 'speech' : 'hear';
    const t = regionText(row).text;
    if (SPEECH_ID.test(t)) return 'speech';
    if (HEAR_ID.test(t)) return 'hear';
    return /\/audio\/speech/.test(text) ? 'speech' : 'hear';
  };
  if (ADDRESS.test(text) || any) {
    for (const strict of [true, false]) {
      let found = 0;
      for (const [re, put, need] of web) {
        for (const c of calls(re)) {
          if (!has(c.args.inner, c.row, strict)) continue;
          const host = /^\s*(?:url\s*[:=]\s*)?[fb]?['"`]https?:\/\/([\w.-]+)/.exec(c.args.inner);
          if (host && !/openai\.com$/i.test(host[1])) continue;   // written out: another company's address
          found += 1;
          taken.push([c.m.index, c.args.end]);
          const kind = kindHere(c.row, c.args.inner);
          if (kind === 'hear') {
            const r = regionText(c.row).text;
            if (/diariz/.test(r)) { hand(c.row, kind, HAND.diarize); continue; }
            if (hear === 'openai' && TIMES.test(r)) { hand(c.row, kind, HAND.times); continue; }
            if (hear === 'openai' && /audio\/translations/.test(r) && !/audio\/transcriptions/.test(r)) { hand(c.row, kind, HAND.translate); continue; }
            if (plainHere(c.row)) continue;
            if (lang === 'js' && !/\bFormData\b|form-data/.test(text)) { hand(c.row, kind, HAND.aiohttp); continue; }
          }
          let name = need;
          let to = put && put(c.m[1]);
          if (lang === 'py') {
            if (/\basync\s+with\s+$/.test(c.head) || /\baiohttp\b/.test(text)) { hand(c.row, kind, HAND.aiohttp); continue; }
            name = /\bawait\s+$/.test(c.head) ? 'audio_post_async' : 'audio_post';
            to = `${name}(${c.m[1]})`;
          }
          out.edits.push({ at: c.m.index, end: c.open, put: to });
          out.needs.add(name);
          out.covers.add(kind);
          place(c.row, kind);
        }
      }
      if (found) break;
    }
  }
  if (lang === 'php' && /curl_exec/.test(text) && (ADDRESS.test(text) || any)) {
    // Every curl line of the functions that ask this address; without one, of the whole file.
    const spots = [...text.matchAll(/(?<![\w$>:])\\?curl_exec\s*\(\s*(\$[\w>-]+)/g)].filter((m) => !comment(m.index)).map((m) => ({ m, row: lineAt(starts, m.index) }));
    let mine = spots.filter((s) => ADDRESS.test(regionText(s.row).text) || has(regionText(s.row).text, s.row));
    if (!mine.length) mine = spots;
    for (const s of mine) {
      const kind = kindHere(s.row, '');
      const r = regionText(s.row);
      if (kind === 'hear') {
        if (hear === 'openai' && TIMES.test(r.text)) { hand(s.row, kind, HAND.times); continue; }
        if (plainHere(s.row)) continue;
        if (!/CURLFile|curl_file_create/.test(r.text)) { hand(s.row, kind, HAND.options); continue; }
      }
      const re = /(?<![\w$>:])\\?(curl_exec|curl_setopt_array|curl_setopt)(?=\s*\()/g;
      for (const m of r.text.matchAll(re)) {
        const at = r.from + m.index;
        if (comment(at) || out.edits.some((e) => e.at === at)) continue;
        if (m[1] === 'curl_setopt' && !/^[^\n]*CURLOPT_(URL|POSTFIELDS|HTTPHEADER|RETURNTRANSFER|FILE|WRITEFUNCTION)\b/.test(r.text.slice(m.index))) continue;
        out.edits.push({ at, end: at + m[0].length, put: { curl_exec: 'openai_audio_curl_exec', curl_setopt_array: 'openai_audio_setopt_array', curl_setopt: 'openai_audio_setopt' }[m[1]] });
      }
      out.needs.add('php');
      out.covers.add(kind);
      place(s.row, kind);
    }
  }

  // Everything that is left: a name or an address that no call above holds.
  if (lang === 'go' || lang === 'cs' || lang === 'php') {
    const re = lang === 'go' ? /\.(Create(?:Speech|Transcription|Translation))\s*\(/g : lang === 'cs' ? /\b((?:Get)?AudioClient)\s*\(/g : /->audio\(\)\s*->\s*(speech|transcribe|translate)\s*\(/g;
    for (const c of calls(re)) {
      const speechCall = /speech/i.test(c.m[1]) || (lang === 'cs' && SPEECH_ID.test(c.args.inner));
      if (lang === 'cs' && !SPEECH_ID.test(c.args.inner) && !HEAR_ID.test(c.args.inner)) continue;
      taken.push([c.m.index, c.args.end]);
      if (speechCall) { hand(c.row, 'speech', lang === 'php' ? HAND.library : HAND.draft); continue; }
      const r = regionText(c.row);
      const whole = lang === 'cs' ? text : r.text;
      if (/translat/i.test(c.m[1])) hand(c.row, 'hear', hear === 'openai' ? HAND.translate : HAND.library);
      else if (hear !== 'openai') hand(c.row, 'hear', HAND.draft);
      else if (/diariz/i.test(whole)) hand(c.row, 'hear', HAND.diarize);
      else if (TIMES.test(whole)) hand(c.row, 'hear', HAND.times);
      else if (!plain(lang === 'php' ? c.args.inner : whole)) hand(c.row, 'hear', HAND.options);
      else if (!rename(lang === 'go' ? r.from : c.open + 1, lang === 'go' ? r.text : c.args.inner)) hand(c.row, 'hear', BY_HAND.elsewhere);
    }
  }
  lines.forEach((l, i) => {
    if (COMMENT[lang].test(l) || out.kinds.has(i)) return;
    const at = [SPEECH_ID, HEAR_ID, ADDRESS].map((re) => re.exec(l)).filter(Boolean).map((m) => starts[i] + m.index);
    if (lang === 'go') { const m = /\bopenai\.(?:TTSModel\w+|SpeechModel\w+|(?:AudioModel)?Whisper1)\b/.exec(l); if (m) at.push(starts[i] + m.index); }
    if (!at.length || at.every((x) => inTaken(x) || out.edits.some((e) => x >= e.at && x < e.end))) return;
    const kind = kindOf(l);
    place(i, kind);
    if (out.covers.has(kind)) return;   // the stand-in in this file takes the name as it comes
    const r = regionText(i);
    if (kind === 'hear' && renamed.has(region(i)) && !HEAR_ID.test(l)) return;   // the address stays
    if (kind === 'hear' && HEAR_ID.test(l) && ADDRESS.test(r.text) && !TIMES.test(text) && plainHere(i)) return;
    if (lang !== 'py' && lang !== 'js' && lang !== 'php') out.hands.set(i, HAND.draft);
    else if (/urllib|aiohttp|wp_remote_post|Http::|GuzzleHttp|https\.request|\bgot\b|subprocess/.test(r.text)) out.hands.set(i, kind === 'hear' && hear === 'openai' && TIMES.test(r.text) ? HAND.times : HAND.library);
    else out.hands.set(i, BY_HAND.elsewhere);
  });
  for (const l of lines) {
    const m = !COMMENT[lang].test(l) && ADDRESS.test(l) && /([A-Za-z_]\w*)\s*(?::\s*[\w<>[\]. |?]+)?\s*(?::=|=>|=|:)\s*[^=].*api\.openai\.com/i.exec(l);
    if (m && m[1].length >= 6 && (/^[A-Z][A-Z0-9_]+$/.test(m[1]) || /tts|speech|audio|whisper|transcri/i.test(m[1]))) out.names.push(m[1]);
  }
  // Two edits on the same spot: the first one stands.
  out.edits.sort((a, b) => a.at - b.at);
  if (out.edits.length) out.hand = null;
  return out;
}

/** What the engine needs to know about this service. */
export const SERVICE = {
  ways: WAYS, files: FILES, helper: helperText, byHand: BY_HAND, file: findCalls,
  mark: (text, lang) => ADDRESS.test(text) || SPEECH_ID.test(text) || HEAR_ID.test(text) || Boolean(lang && SDK.test(text) && (lang !== 'cs' || /openai/i.test(text))),
  notes: (l, lang, way, x, i) => {
    if (COMMENT[lang].test(l) || !x.covers?.has('speech') || !/voice|format/i.test(l)) return [];
    const speech = lang === 'php' && way.startsWith('realtime') ? 'chat' : way.split('.')[0];
    const list = [];
    const voice = /\bvoice['"]?\s*(?:=>|[:=])\s*['"](\w+)['"]/i.exec(l)?.[1];
    if (voice && speech === 'realtime' && ['fable', 'nova', 'onyx'].includes(voice)) list.push(`The voice "${voice}" does not exist in the realtime service. The stand-in takes the nearest one we found; listen and choose your own.`);
    if (voice && speech === 'elevenlabs') list.push('OpenAI\'s voice names mean nothing to ElevenLabs. Every call speaks with the voice in ELEVENLABS_VOICE_ID.');
    const format = /response_format['"]?\s*(?:=>|[:=])\s*['"](\w+)['"]/.exec(l)?.[1];
    if (speech === 'realtime' && ['mp3', 'opus', 'aac', 'flac'].includes(format)) list.push(`The realtime service sends raw sound. For ${format} the stand-in needs ffmpeg on the machine; "wav" works without it.`);
    if (speech === 'elevenlabs' && ['aac', 'flac'].includes(format)) list.push(`ElevenLabs does not make ${format}. Ask for mp3, opus, wav or pcm here.`);
    return list;
  },
  // A name kept in one file (settings, a list) is in order when the call that uses it goes through the stand-in in another one.
  finish: (out, all) => {
    const covered = new Set(all.flatMap((x) => [...(x.covers || [])]));
    for (const p of out.places) {
      p.kind ||= kindOf(p.text);
      if (p.state === 'hand' && p.why === BY_HAND.elsewhere && covered.has(p.kind)) { p.state = 'patched'; p.why = ''; }
    }
    out.kinds = ['speech', 'hear'].filter((k) => out.places.some((p) => p.kind === k));
  },
};
export const makePatch = (files, way = 'chat.openai', options) => write(SERVICE, files, way, options);
