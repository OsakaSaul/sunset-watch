// Row 7306: the stand-in files for OpenAI's old speech and transcription names (recipes/openai-audio) really run here in
// JavaScript, Python and PHP: what each service is asked, and that the answer has the old shape. No outside service is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', 'recipes', 'openai-audio');
const js = await import('../recipes/openai-audio/openai-audio-adapter.mjs');
const TEXT = 'Good morning. The meeting starts at 9 and ends before lunch.';
const SOUND = Buffer.from('sound of a voice');
const SEGMENTS = [{ start: 0, end: 1.5, text: ' Hello.' }, { start: 3661.25, end: 3662, text: ' Bye.' }];
const chat = (transcript = TEXT, more = {}) => ({ choices: [{ finish_reason: 'stop', message: { audio: { data: SOUND.toString('base64'), transcript } }, ...more }] });
const ENV = { SPEECH_WAY: 'chat', TRANSCRIBE_WAY: 'openai', OPENAI_API_KEY: 'env-key', GROQ_API_KEY: 'g-key', ELEVENLABS_API_KEY: 'e-key', ELEVENLABS_VOICE_ID: 'v/1', OWN_AUDIO_URL: 'http://localhost:8000/v1/', OWN_AUDIO_KEY: '', OWN_SPEECH_MODEL: 'kokoro', OWN_TRANSCRIBE_MODEL: '' };

async function withFetch(env, answers, fn) {
  Object.assign(process.env, ENV, env);
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {}, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    const a = answers[Math.min(calls.length, answers.length) - 1];
    return a instanceof Response ? a : a instanceof Uint8Array ? new Response(a, { headers: { 'content-type': 'audio/mpeg' } }) : new Response(JSON.stringify(a), { headers: { 'content-type': 'application/json' } });
  };
  try { return { out: await fn(), calls }; } finally { globalThis.fetch = real; }
}
function client(seen, options = {}) {
  const make = (what) => ({ create: async (p) => { seen.push({ what, base: options.baseURL, key: options.apiKey, p }); return p.response_format === 'verbose_json' ? { text: 'Hello. Bye.', segments: SEGMENTS } : { text: 'Hello. Bye.' }; } });
  return { apiKey: 'c-key', ...options, constructor: function OpenAI(o) { return client(seen, o); }, audio: { speech: make('speech'), transcriptions: make('transcriptions'), translations: make('translations') } };
}
const bytes = async (r) => Buffer.from(await r.arrayBuffer());
const run = (cmd, args, job) => new Promise((ok, no) => {
  const p = spawn(cmd, args, { env: { ...process.env, ...ENV, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
  let out = '';
  let err = '';
  p.on('error', () => ok(null));
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', () => { if (/Python was not found/.test(err)) ok(null); else { try { ok(JSON.parse(out)); } catch { no(new Error(`${cmd}: ${err || out}`)); } } });
  p.stdin.on('error', () => {});
  p.stdin.end(JSON.stringify(job));
});

test('JavaScript, speech over chat: the request, the sound, the key of the client', async () => {
  const seen = [];
  const { out, calls } = await withFetch({}, [chat()], async () => bytes(await js.audioSpeech(client(seen))({ model: 'tts-1', voice: 'nova', input: TEXT, instructions: 'Calm.', speed: 1.25 })));
  assert.deepEqual(out, SOUND);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer c-key');
  assert.deepEqual([calls[0].body.model, calls[0].body.modalities, calls[0].body.audio], ['gpt-audio-1.5', ['text', 'audio'], { voice: 'nova', format: 'mp3' }]);
  assert.equal(calls[0].body.messages[1].content, `<read>${TEXT}</read>`);
  assert.match(calls[0].body.messages[0].content, /word for word[\s\S]*Calm\.[\s\S]*1\.25 times/);
  assert.equal(seen.length, 0);
});

test('JavaScript, speech: a voice that answers instead of reading is asked once more, then it is an error', async () => {
  const other = chat('Sure! Here is what I think about your plans for the day, my friend.');
  const again = await withFetch({}, [other, chat()], async () => bytes(await js.audioSpeech(client([]))({ model: 'tts-1-hd', voice: 'alloy', input: TEXT })));
  assert.equal(again.calls.length, 2);
  await withFetch({}, [other], () => assert.rejects(js.audioSpeech(client([]))({ model: 'tts-1', voice: 'alloy', input: TEXT }), (e) => e.status === 502 && /word for word/.test(e.message)));
  await withFetch({}, [chat(TEXT, { finish_reason: 'length' })], () => assert.rejects(js.audioSpeech(client([]))({ model: 'tts-1', voice: 'alloy', input: TEXT }), /shorter parts/));
  await withFetch({}, [new Response('{"error":{"message":"no money"}}', { status: 429 })], () => assert.rejects(js.audioSpeech(client([]))({ model: 'tts-1', voice: 'alloy', input: TEXT }), (e) => e.status === 429));
  for (const [a, b, same] of [[TEXT, 'Good morning! The meeting starts at nine and ends before lunch', true], ['会議は九時に始まり、昼食の前に終わります。', '会議は九時に始まり昼食の前に終わります', true], ['What is the capital of France, and why?', 'The capital of France is Paris, because it grew on the river Seine.', false], ['Hi', 'Hi', true]]) assert.equal(js.sameWords(a, b), same, a);
});

test('JavaScript, speech over ElevenLabs and an own server; other models and hosts pass through', async () => {
  const say = (env, p) => withFetch(env, [SOUND], async () => bytes(await js.audioSpeech(client([]))({ model: 'tts-1', voice: 'alloy', input: TEXT, ...p })));
  const e = await say({ SPEECH_WAY: 'elevenlabs' }, { response_format: 'opus', speed: 2 });
  assert.equal(e.calls[0].url, 'https://api.elevenlabs.io/v1/text-to-speech/v%2F1?output_format=opus_48000_64');
  assert.deepEqual(e.calls[0].body, { text: TEXT, model_id: 'eleven_multilingual_v2', voice_settings: { speed: 1.2 } });
  assert.equal(e.calls[0].headers['xi-api-key'], 'e-key');
  await assert.rejects(say({ SPEECH_WAY: 'elevenlabs' }, { response_format: 'flac' }), /does not make flac/);
  const o = await say({ SPEECH_WAY: 'own' }, {});
  assert.equal(o.calls[0].url, 'http://localhost:8000/v1/audio/speech');
  assert.equal(o.calls[0].body.model, 'kokoro');
  const seen = [];
  await js.audioSpeech(client(seen))({ model: 'tts-9', input: 'x' });
  await js.audioSpeech(client(seen, { baseURL: 'https://my.azure.example/v1' }))({ model: 'tts-1', input: 'x' });
  assert.equal(seen.length, 2);
});

test('JavaScript, speech over realtime: the events, wav and raw sound', async () => {
  const real = globalThis.WebSocket;
  const sent = [];
  globalThis.WebSocket = class extends EventTarget {
    constructor(url, o) { super(); sent.push({ url, o }); setTimeout(() => this.dispatchEvent(new Event('open')), 1); }
    send(t) {
      const e = JSON.parse(t); sent.push(e);
      if (e.type !== 'response.create') return;
      const say = (o) => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(o) }));
      for (const part of [SOUND.subarray(0, 5), SOUND.subarray(5)]) say({ type: 'response.output_audio.delta', delta: part.toString('base64') });
      say({ type: 'response.output_audio_transcript.delta', delta: TEXT });
      say({ type: 'response.done', response: { status: 'completed' } });
    }
    close() {}
  };
  try {
    Object.assign(process.env, ENV, { SPEECH_WAY: 'realtime' });
    const p = { model: 'gpt-4o-mini-tts', voice: 'onyx', input: TEXT, speed: 3 };
    assert.deepEqual(await bytes(await js.audioSpeech(client([]))({ ...p, response_format: 'pcm' })), SOUND);
    const w = await bytes(await js.audioSpeech(client([]))({ ...p, response_format: 'wav' }));
    assert.equal(w.subarray(0, 4).toString(), 'RIFF');
    assert.equal(w.readUInt32LE(24), 24000);
    assert.deepEqual(w.subarray(44), SOUND);
  } finally { globalThis.WebSocket = real; }
  assert.equal(sent[0].url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini');
  assert.equal(sent[0].o.headers.Authorization, 'Bearer c-key');
  assert.deepEqual([sent[1].type, sent[1].session.audio.output.voice, sent[1].session.audio.output.speed, sent[2].item.content[0].text, sent[3].type], ['session.update', 'cedar', 1.5, `<read>${TEXT}</read>`, 'response.create']);
});

test('JavaScript, transcription: the new name, the languages field, text, subtitles, translation', async () => {
  const seen = [];
  const c = client(seen);
  Object.assign(process.env, ENV);
  assert.deepEqual(await js.audioTranscribe(c)({ file: 'f', model: 'whisper-1', language: 'de', prompt: 'x' }), { text: 'Hello. Bye.' });
  assert.deepEqual(seen[0].p, { file: 'f', model: 'gpt-transcribe', response_format: 'json', languages: ['de'], prompt: 'x' });
  assert.equal(await js.audioTranscribe(c)({ file: 'f', model: 'whisper-1', response_format: 'text' }), 'Hello. Bye.');
  await assert.rejects(js.audioTranscribe(c)({ file: 'f', model: 'whisper-1', response_format: 'srt' }), /no subtitles/);
  await assert.rejects(js.audioTranslate(c)({ file: 'f', model: 'whisper-1' }), /does not translate/);
  await assert.rejects(js.audioTranscribe(c)({ file: 'f', model: 'gpt-4o-transcribe-diarize' }), /no successor/);
  process.env.TRANSCRIBE_WAY = 'groq';
  assert.equal(await js.audioTranscribe(c)({ file: 'f', model: 'whisper-1', response_format: 'srt', language: 'de' }), '1\n00:00:00,000 --> 00:00:01,500\nHello.\n\n2\n01:01:01,250 --> 01:01:02,000\nBye.\n');
  assert.deepEqual([seen.at(-1).base, seen.at(-1).key, seen.at(-1).p.model, seen.at(-1).p.language, seen.at(-1).p.response_format], ['https://api.groq.com/openai/v1', 'g-key', 'whisper-large-v3', 'de', 'verbose_json']);
  await js.audioTranslate(c)({ file: 'f', model: 'whisper-1' });
  assert.equal(seen.at(-1).what, 'translations');
  assert.equal(js.subtitles(SEGMENTS.slice(0, 1), 'vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nHello.\n');
});

test('JavaScript, fetch and axios to the address itself', async () => {
  const U = 'https://api.openai.com/v1/audio';
  const headers = { Authorization: 'Bearer h-key', 'Content-Type': 'application/json' };
  const a = await withFetch({}, [chat()], async () => bytes(await js.audioFetch(`${U}/speech`, { method: 'POST', headers, body: JSON.stringify({ model: 'tts-1', voice: 'alloy', input: TEXT }) })));
  assert.deepEqual(a.out, SOUND);
  assert.equal(a.calls[0].headers.authorization, 'Bearer h-key');
  const form = () => { const f = new FormData(); f.append('file', new Blob(['abc']), 'a.mp3'); f.append('model', 'whisper-1'); f.append('language', 'ja'); f.append('response_format', 'text'); return f; };
  const b = await withFetch({}, [{ text: 'Hello.' }], async () => (await js.audioFetch(`${U}/transcriptions`, { method: 'POST', headers: { Authorization: 'Bearer h-key' }, body: form() })).text());
  assert.equal(b.out, 'Hello.');
  assert.deepEqual([...b.calls[0].body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name]), [['file', 'a.mp3'], ['model', 'gpt-transcribe'], ['response_format', 'json'], ['languages[]', 'ja']]);
  const post = async (...x) => ['passed through', ...x];
  const c = await withFetch({}, [chat()], async () => {
    const buffer = await js.audioAxios(post)(`${U}/speech`, { model: 'tts-1', voice: 'alloy', input: TEXT }, { headers, responseType: 'arraybuffer' });
    const stream = await js.audioAxios(post)({ url: `${U}/speech`, method: 'post', data: { model: 'tts-1', voice: 'alloy', input: TEXT }, headers, responseType: 'stream' });
    const parts = [];
    for await (const x of stream.data) parts.push(x);
    return { buffer: buffer.data, stream: Buffer.concat(parts), other: await js.audioAxios(post)('https://example.com', { a: 1 }) };
  });
  assert.deepEqual(c.out, { buffer: SOUND, stream: SOUND, other: ['passed through', 'https://example.com', { a: 1 }] });
  await withFetch({}, [new Response('{"error":1}', { status: 401, headers: { 'content-type': 'application/json' } })], () => assert.rejects(js.audioAxios(post)(`${U}/speech`, { model: 'tts-1', input: 'x' }, { headers }), (e) => e.response.status === 401 && e.response.data.error === 1));
  const piped = await withFetch({}, [chat()], async () => { const to = new PassThrough(); (await js.audioSpeech(client([]))({ model: 'tts-1', voice: 'alloy', input: TEXT })).body.pipe(to); const x = []; for await (const p of to) x.push(p); return Buffer.concat(x); });
  assert.deepEqual(piped.out, SOUND);
});

test('Python: the library in every way it is called, requests, and the package before version 1', async (t) => {
  const py = await run('python', [join(here, 'helpers', 'openai_audio_probe.py')], { dir, text: TEXT, sound: SOUND.toString('base64'), chat: chat(), segments: SEGMENTS });
  if (!py) return t.skip('Python is not installed here');
  const { out: mine, calls } = await withFetch({}, [chat()], async () => bytes(await js.audioSpeech(client([]))({ model: 'tts-1', voice: 'nova', input: TEXT, instructions: 'Calm.', speed: 1.25 })));
  assert.deepEqual(py.chat_request, calls[0].body, 'the same request as in JavaScript');
  assert.equal(py.chat_key, 'Bearer c-key');
  for (const k of ['sync', 'async', 'stream', 'stream_async', 'stream_async_iter', 'posted', 'realtime_pcm']) assert.equal(py[k], mine.toString(), k);
  assert.match(py.wrong, /^502 .*word for word/);
  assert.equal(py.realtime_events[0].session.audio.output.voice, 'cedar');
  assert.equal(py.wav_head, 'RIFF');
  assert.deepEqual(py.eleven, ['https://api.elevenlabs.io/v1/text-to-speech/v%2F1?output_format=mp3_44100_128', { text: TEXT, model_id: 'eleven_multilingual_v2' }]);
  assert.deepEqual(py.heard, { model: 'gpt-transcribe', response_format: 'json', extra_body: { languages: ['de'] } });
  assert.equal(py.heard_text, 'Hello. Bye.');
  assert.match(py.srt, /^1\n00:00:00,000 --> 00:00:01,500\nHello\.\n/);
  assert.equal(py.groq_base, 'https://api.groq.com/openai/v1');
  assert.match(py.no_times, /no subtitles/);
  assert.deepEqual(py.old_package, ['gpt-transcribe', { response_format: 'json', 'languages[]': 'de' }]);
  assert.deepEqual(py.form, { url: 'https://api.openai.com/v1/audio/transcriptions', data: { model: 'gpt-transcribe', response_format: 'json', 'languages[]': 'de' }, files: ['file'], text: 'Hello. Bye.' });
  assert.deepEqual(py.other, ['https://example.com', { json: { a: 1 }, data: 'x' }]);
  assert.equal(py.passed, 'the library itself');
});

test('PHP: the curl call you have, against a small local server', async (t) => {
  const seen = [];
  const server = http.createServer((q, s) => {
    const parts = [];
    q.on('data', (d) => parts.push(d));
    q.on('end', () => {
      const body = Buffer.concat(parts).toString('latin1');
      seen.push({ url: q.url, headers: q.headers, body });
      if (q.url.includes('completions')) { s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify(chat())); }
      if (q.url.includes('transcriptions')) { s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify({ text: 'Hello. Bye.', segments: SEGMENTS })); }
      return s.end(q.url.includes('speech') ? SOUND : 'passed through');
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const at = `http://127.0.0.1:${server.address().port}`;
    const tmp = mkdtempSync(join(tmpdir(), 'oa-php-'));
    const code = readFileSync(join(dir, 'openai_audio_adapter.php'), 'utf8').replace("OPENAI = 'https://api.openai.com/v1'", `OPENAI = '${at}/v1'`).replace('https://api.elevenlabs.io', at).replace('https://api.groq.com/openai/v1', `${at}/groq`);
    writeFileSync(join(tmp, 'adapter.php'), code);
    writeFileSync(join(tmp, 'a.mp3'), 'abc');
    const php = await run('php', ['-d', 'extension=curl', join(here, 'helpers', 'openai_audio_probe.php')], { adapter: join(tmp, 'adapter.php'), file: join(tmp, 'a.mp3'), text: TEXT, at });
    if (!php) return t.skip('PHP is not installed here');
    if (php.no_curl) return t.skip('PHP has no curl here');
    for (const k of ['string', 'array', 'file', 'func', 'echoed', 'eleven', 'own']) assert.equal(php[k], SOUND.toString(), k);
    assert.equal(php.code, 200);
    assert.equal(php.heard, 'Hello. Bye.');
    assert.match(php.srt, /^1\n00:00:00,000 --> 00:00:01,500\nHello\.\n/);
    assert.match(php.times, /no subtitles/);
    assert.match(php.realtime, /PHP cannot/);
    assert.equal(php.other, 'passed through');
    const c = seen.find((x) => x.url.includes('completions'));
    assert.equal(c.headers.authorization, 'Bearer h-key');
    assert.deepEqual([JSON.parse(c.body).model, JSON.parse(c.body).audio], ['gpt-audio-1.5', { voice: 'alloy', format: 'mp3' }]);
    const h = seen.find((x) => x.url === '/v1/audio/transcriptions').body;
    assert.match(h, /name="model"\r\n\r\ngpt-transcribe/);
    assert.match(h, /name="languages\[\]"\r\n\r\nde/);
    assert.doesNotMatch(h, /name="language"/);
    assert.match(h, /name="file"; filename="a\.mp3"/);
    assert.equal(seen.find((x) => x.url.startsWith('/groq')).headers.authorization, 'Bearer g-key');
  } finally { server.close(); }
});
