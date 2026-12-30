// Row 7306: the change made for code that uses OpenAI's old speech and transcription names. Patches are applied with git itself,
// and the changed JavaScript, Python and PHP programs really run (the services are stubs; the "own server" way is a local server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileFor, guessLang, helperText, makePatch, WAYS } from '../public/openai-tts-whisper/patch.js';
import { HELPERS } from '../public/openai-tts-whisper/helpers.js';
import { byHand, endsLine, HEAR_NAMES, note, settings, SPEECH_NAMES, steps, tests, wayName, wayOk } from '../public/openai-tts-whisper/kit.js';
import { helpersModule } from '../scripts/openai-audio-helpers.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const A = 'https://api.openai.com/v1/audio';
const one = (path, text, way) => makePatch([{ path, text }], way);
const rows = (r) => r.changed.flatMap((c) => c.rows.map((x) => x.after));
const why = (r) => r.places.filter((p) => p.state === 'hand').map((p) => p.why);
function applied(files, r) {
  const dir = mkdtempSync(join(tmpdir(), 'oa-patch-'));
  for (const f of files) { mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), f.text); }
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir });
  writeFileSync(join(dir, 'fix.patch'), r.diff + r.draftDiff);
  const g = spawnSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  return dir;
}

test('helpers.js is the current copy of recipes/openai-audio, with the chosen ways filled in', () => {
  assert.equal(read('public/openai-tts-whisper/helpers.js'), helpersModule());
  for (const lang of ['js', 'py', 'php']) {
    assert.ok(fileFor(lang));
    assert.ok(HELPERS[lang].includes('__SPEECH__') && HELPERS[lang].includes('__TRANSCRIBE__'));
    for (const way of WAYS) assert.doesNotMatch(helperText(lang, way), /__(SPEECH|TRANSCRIBE)__/);
  }
  assert.match(helperText('php', 'realtime.groq'), /now: chat\)/, 'PHP has no realtime way');
});

test('a plain transcription only gets the new name', () => {
  for (const [path, before, after] of [
    ['a.py', 'r = client.audio.transcriptions.create(model="whisper-1", file=f)', 'r = client.audio.transcriptions.create(model="gpt-transcribe", file=f)'],
    ['a.py', 'r = client.audio.transcriptions.create(model="gpt-4o-mini-transcribe", file=f, response_format="json", prompt="x")', 'r = client.audio.transcriptions.create(model="gpt-transcribe", file=f, response_format="json", prompt="x")'],
    ['a.py', 'r = openai.Audio.transcribe("whisper-1", f)', 'r = openai.Audio.transcribe("gpt-transcribe", f)'],
    ['a.ts', "const r = await openai.audio.transcriptions.create({ file, model: 'whisper-1' });", "const r = await openai.audio.transcriptions.create({ file, model: 'gpt-transcribe' });"],
    ['a.ts', "const m = openai.transcription('whisper-1');", "const m = openai.transcription('gpt-transcribe');"],
    ['a.cs', 'var c = new AudioClient("whisper-1", key);', 'var c = new AudioClient("gpt-transcribe", key);'],
  ]) {
    const r = one(path, before);
    assert.deepEqual(rows(r), [after]);
    assert.deepEqual(r.added, [], 'no new file');
    assert.deepEqual(settings('chat.openai', r), []);
  }
  const go = one('a.go', 'package a\nfunc F() {\n\treq := openai.AudioRequest{\n\t\tModel: openai.Whisper1,\n\t\tFilePath: p,\n\t}\n\tc.CreateTranscription(ctx, req)\n}\n');
  assert.deepEqual(rows(go), ['Model: "gpt-transcribe",']);
  assert.ok(go.draftDiff && !go.diff, 'Go is not compiled by us');
});

test('everything else goes through the stand-in', () => {
  const t = (path, text, way) => rows(one(path, text, way))[0];
  assert.equal(t('a.py', 'r = client.audio.speech.create(model="tts-1", voice="alloy", input=t)'), 'r = audio_speech(client)(model="tts-1", voice="alloy", input=t)');
  assert.equal(t('a.py', 'async def f():\n    r = await self.client.audio.speech.create(**p)'), 'r = await audio_speech_async(self.client)(**p)');
  assert.equal(t('a.py', 'with client.audio.speech.with_streaming_response.create(model="tts-1", input=t) as r:\n    pass'), 'with audio_speech_stream(client)(model="tts-1", input=t) as r:');
  assert.equal(t('a.py', 'r = client.audio.transcriptions.create(model="whisper-1", file=f, language="de")'), 'r = audio_transcribe(client)(model="whisper-1", file=f, language="de")');
  assert.equal(t('a.py', 'r = client.audio.translations.create(model="whisper-1", file=f)', 'chat.groq'), 'r = audio_translate(client)(model="whisper-1", file=f)');
  assert.equal(t('a.js', "const r = await openai.audio.speech.create({ model: 'tts-1', input });"), "const r = await audioSpeech(openai)({ model: 'tts-1', input });");
  assert.equal(t('a.js', `const r = await fetch('${A}/speech', { method: 'POST', headers, body: JSON.stringify({ model: 'tts-1', input }) });`), `const r = await audioFetch('${A}/speech', { method: 'POST', headers, body: JSON.stringify({ model: 'tts-1', input }) });`);
  assert.equal(t('a.js', `const r = await axios.post('${A}/speech', { model: 'tts-1', input }, { headers });`), `const r = await audioAxios(axios.post)('${A}/speech', { model: 'tts-1', input }, { headers });`);
  assert.equal(t('a.py', `r = requests.post("${A}/speech", headers=h, json={"model": "tts-1", "input": t})`), `r = audio_post(requests.post)("${A}/speech", headers=h, json={"model": "tts-1", "input": t})`);
  assert.deepEqual(rows(one('a.php', `<?php\n$ch = curl_init('${A}/speech');\ncurl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['model' => 'tts-1']));\n$r = curl_exec($ch);\n`)), ["openai_audio_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['model' => 'tts-1']));", '$r = openai_audio_curl_exec($ch);']);
});

test('from real public code: other services, other hosts and comments stay as they are', () => {
  for (const [path, text] of [
    ['a.py', 'r = groq.audio.transcriptions.create(model="whisper-large-v3", file=f)'],
    ['a.py', '# model="tts-1"\nx = 1'],
    ['a.py', 'model = whisper.load_model("base")'],
    ['a.js', "const id = 'my-tts-1-voice';"],
  ]) assert.deepEqual(one(path, text).places, [], text);
  const two = one('w.js', `const URL_A = env.X || '${A}/transcriptions';\nasync function a() { return fetch('https://api.anthropic.com/v1/messages', { body }); }\nasync function b(f) { const form = new FormData(); form.append('model', 'whisper-1'); form.append('language', 'en'); return fetch(URL_A, { method: 'POST', body: form }); }`);
  assert.equal(two.changed[0].rows.length, 1);
  assert.match(two.changed[0].rows[0].after, /audioFetch\(URL_A/);
});

test('what cannot be written says why, and another way out writes it', () => {
  const times = 'r = client.audio.transcriptions.create(model="whisper-1", file=f, response_format="srt")';
  assert.match(why(one('a.py', times))[0], /times or subtitles/);
  assert.equal(why(one('a.py', times, 'chat.groq')).length, 0);
  assert.match(why(one('a.py', 'r = client.audio.translations.create(model="whisper-1", file=f)'))[0], /translates into English/);
  assert.match(why(one('a.py', 'r = client.audio.transcriptions.create(model="gpt-4o-transcribe-diarize", file=f)', 'chat.groq'))[0], /who speaks when/);
  assert.match(why(one('a.go', 'package a\nfunc F() {\n\tc.CreateSpeech(ctx, openai.CreateSpeechRequest{Model: openai.TTSModel1})\n}\n'))[0], /No stand-in for this language/);
  assert.match(why(one('a.html', `<script>\nfetch("${A}/speech", { body: '{"model":"tts-1"}' })\n</script>`))[0], /inside a page/);
  assert.match(why(one('config.py', 'MODEL = "tts-1"'))[0], /was not found/);
  const kept = makePatch([{ path: 'config.py', text: 'MODEL = "tts-1"\n' }, { path: 'say.py', text: 'from config import MODEL\nr = client.audio.speech.create(model=MODEL, voice="alloy", input=t)\n' }]);
  assert.deepEqual(why(kept), [], 'the stand-in takes a name kept in another file');
  const notes = one('a.py', 'r = client.audio.speech.create(model="tts-1", voice="nova", input=t, response_format="mp3")', 'realtime.openai').notes.map((n) => n.note).join(' ');
  assert.match(notes, /"nova" does not exist/);
  assert.match(notes, /needs ffmpeg/);
});

test('the changed programs run and write the sound and the text', async (t) => {
  const SOUND = 'sound of a voice';
  const server = http.createServer((q, s) => {
    let body = '';
    q.on('data', (d) => { body += d; });
    q.on('end', () => {
      if (q.url === '/v1/audio/speech') return s.end(JSON.parse(body).model === 'kokoro' ? SOUND : 'wrong model');
      s.setHeader('content-type', 'application/json');
      return s.end(JSON.stringify({ text: /name="language"\r\n\r\nde/.test(body) && /name="model"\r\n\r\nown-whisper/.test(body) ? 'Hallo.' : 'wrong request' }));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const run = (cmd, args, cwd) => new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, SPEECH_WAY: '', TRANSCRIBE_WAY: '', OWN_AUDIO_URL: `http://127.0.0.1:${server.address().port}/v1`, OWN_SPEECH_MODEL: 'kokoro', OWN_TRANSCRIBE_MODEL: 'own-whisper', PYTHONDONTWRITEBYTECODE: '1' } });
    let out = '';
    p.on('error', () => ok(null));
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', () => ok(out.trim()));
  });
  try {
    const files = [
      { path: 'a.mjs', text: `const headers = { Authorization: 'Bearer k', 'Content-Type': 'application/json' };\nconst r = await fetch('${A}/speech', { method: 'POST', headers, body: JSON.stringify({ model: 'tts-1', voice: 'alloy', input: 'Hello' }) });\nconst f = new FormData();\nf.append('file', new Blob(['abc']), 'a.mp3');\nf.append('model', 'whisper-1');\nf.append('language', 'de');\nconst h = await fetch('${A}/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer k' }, body: f });\nconsole.log(await r.text(), (await h.json()).text);\n` },
      { path: 'b.cjs', text: "const openai = { apiKey: 'k', audio: { speech: { create: () => { throw new Error('the old name was called'); } } } };\nconst go = async () => {\n  const r = await openai.audio.speech.create({ model: 'tts-1-hd', voice: 'alloy', input: 'Hello' });\n  console.log(Buffer.from(await r.arrayBuffer()).toString());\n};\ngo();\n" },
      { path: 'c.py', text: 'class Client:\n    api_key = "k"\n    base_url = None\n\n\nclient = Client()\nr = client.audio.speech.create(\n    model="tts-1", voice="alloy", input="Hello",\n)\nr.stream_to_file("c.mp3")\nprint(open("c.mp3").read())\n' },
      { path: 'd.php', text: `<?php\n$ch = curl_init();\ncurl_setopt_array($ch, [\n  CURLOPT_URL => '${A}/speech', CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Authorization: Bearer k'],\n  CURLOPT_POSTFIELDS => json_encode(['model' => 'tts-1', 'voice' => 'alloy', 'input' => 'Hello']),\n]);\necho curl_exec($ch);\n` },
    ];
    const dir = applied(files, makePatch(files, 'own.own'));
    assert.equal(await run(process.execPath, ['a.mjs'], dir), `${SOUND} Hallo.`);
    assert.equal(await run(process.execPath, ['b.cjs'], dir), SOUND);
    const py = await run('python', ['c.py'], dir);
    if (py === null || /Python was not found/.test(py)) t.diagnostic('Python is not installed here'); else assert.equal(py, SOUND);
    const php = await run('php', ['-d', 'extension=curl', 'd.php'], dir);
    if (php === null || /undefined function curl_init/i.test(php)) t.diagnostic('PHP with curl is not installed here'); else assert.equal(php, SOUND);
  } finally { server.close(); }
});

test('git applies the patch: Windows line ends, a package, namespaces, no line break at the end', () => {
  const files = [
    { path: 'a/one.js', text: "'use strict';\r\nconst OpenAI = require('openai');\r\nasync function f() { return openai.audio.speech.create({ model: 'tts-1', input }); }\r\n" },
    { path: 'src/two.ts', text: "import OpenAI from 'openai';\nexport const f = () => openai.audio.speech.create({ model: 'tts-1', input })" },
    { path: 'pkg/__init__.py', text: '' },
    { path: 'pkg/say.py', text: '"""Says things."""\nfrom __future__ import annotations\nimport openai\nr = client.audio.speech.create(model="tts-1", input="x")\n' },
    { path: 'web/say.php', text: `<?php\nnamespace App;\nuse X;\n$ch = curl_init('${A}/speech');\ncurl_setopt($ch, CURLOPT_POSTFIELDS, $b);\necho curl_exec($ch);` },
  ];
  const dir = applied(files, makePatch(files));
  const text = (p) => readFileSync(join(dir, p), 'utf8');
  assert.match(text('a/one.js'), /^'use strict';\r\nconst \{ audioSpeech \} = require\('\.\/openai-audio-adapter\.cjs'\);\r\n/);
  assert.match(text('src/two.ts'), /import \{ audioSpeech \} from '\.\/openai-audio-adapter';/);
  assert.match(text('pkg/say.py'), /annotations\nfrom \.openai_audio_adapter import audio_speech\n/);
  assert.match(text('web/say.php'), /require_once __DIR__ \. '\/openai_audio_adapter\.php';/);
  for (const p of ['a/openai-audio-adapter.cjs', 'src/openai-audio-adapter.ts', 'pkg/openai_audio_adapter.py', 'web/openai_audio_adapter.php']) assert.ok(existsSync(join(dir, p)), p);
});

test('settings, steps, test list, note and the new request for every way', () => {
  const r = makePatch([{ path: 'a.py', text: 'r = client.audio.speech.create(model="tts-1", input=t)\nx = client.audio.transcriptions.create(model="whisper-1", file=f, language="de")\n' }, { path: 'b.js', text: "const r = await openai.audio.speech.create({ model: 'tts-1', input });\n" }]);
  assert.deepEqual(r.kinds, ['speech', 'hear']);
  for (const way of WAYS) {
    assert.match(steps(way, r).join(' '), /git apply fix\.patch/);
    const list = tests(r, way);
    assert.ok(list.length >= 9 && list.every((x) => x.length === 2 && x[1].length > 10), way);
    assert.match(list.map((x) => x[1]).join(' '), /a\.py, b\.js/);
    const text = note(r, way, { now: Date.UTC(2026, 11, 29) });
    assert.match(text, /switches off/);
    assert.ok(text.includes(wayName(way, r).split(' and ')[0]));
    assert.equal(byHand(way).length, 2);
    for (const [n] of settings(way, r)) assert.ok(helperText('js', way).includes(n), `${way} ${n}`);
  }
  assert.match(note(r, 'chat.openai', { now: Date.UTC(2027, 0, 7) }), /has switched off/);
  assert.match(endsLine(r, Date.UTC(2027, 0, 7)), /stopped answering on January 6, 2027.*stop answering on February 26, 2027/);
  assert.equal(wayOk('chat.groq'), 'chat.groq');
  assert.equal(wayOk('x'), 'chat.openai');
  assert.equal(Object.keys(SPEECH_NAMES).length * Object.keys(HEAR_NAMES).length, WAYS.length);
});

test('the page: canonical, sitemap, tooltips, dates of the record, no price typed, the links to it', () => {
  const html = read('public/openai-tts-whisper/index.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/openai-tts-whisper\/">/);
  assert.match(read('public/openai-tts-whisper/sitemap.xml'), /<loc>https:\/\/scriptsold\.com\/openai-tts-whisper\/<\/loc>/);
  for (const f of ['index.html', 'whole-fix.html']) { const h = read(`public/openai-tts-whisper/${f}`); for (const m of h.slice(h.indexOf('<main')).matchAll(/<(a|button|input|textarea)\b[^>]*>/g)) assert.match(m[0], / title="/, m[0]); }
  for (const f of ['index.html', 'whole-fix.html', 'app.js', 'view.js', 'kit.js', 'fix.js']) assert.doesNotMatch(read(`public/openai-tts-whisper/${f}`), /\$\d/, f);
  const date = Object.fromEntries(JSON.parse(read('public/registry.json')).apis.map((a) => [a.id, a.date]));
  const ids = [...read('public/openai-tts-whisper/view.js').matchAll(/'(openai-[\w-]+)'/g)].map((m) => m[1]).filter((id) => id !== 'openai-tts-whisper');
  assert.equal(ids.length, 8);
  for (const id of ids) assert.equal(date[id], /tts/.test(id) ? '2027-01-06' : /2025/.test(id) ? '2027-01-20' : '2027-02-26', id);
  for (const id of ['openai-tts-1', 'openai-whisper-1']) assert.match(read(`public/calendar/${id}/index.html`), /https:\/\/scriptsold\.com\/openai-tts-whisper\//);
  assert.match(read('public/scan/scan.js'), /'\/openai-tts-whisper\/'/);
  assert.match(read('public/pricing.html'), /href="\/openai-tts-whisper\/"/);
});

test('the language of pasted code', () => {
  assert.equal(guessLang('r = client.audio.speech.create(model="tts-1", input=t)'), 'py');
  assert.equal(guessLang("const r = await openai.audio.speech.create({ model: 'tts-1' })"), 'js');
  assert.equal(guessLang("curl_setopt($ch, CURLOPT_URL, 'x');"), 'php');
  assert.equal(guessLang('resp, err := client.CreateSpeech(ctx, r)'), 'go');
  assert.equal(guessLang('var c = new AudioClient("tts-1", key);\nusing System;'), 'cs');
});
