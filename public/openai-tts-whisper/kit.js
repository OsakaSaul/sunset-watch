// Row 7306: the words that go with a patch for OpenAI's old speech and transcription names: settings, steps, test list, note,
// and the new request for the lines a person changes. Pure (tested). A way is "<speech>.<transcription>", such as chat.openai.
export const SPEECH_NAMES = { chat: 'OpenAI (gpt-audio-1.5)', realtime: 'OpenAI (gpt-realtime-2.1-mini)', elevenlabs: 'ElevenLabs', own: 'your own speech server' };
export const HEAR_NAMES = { openai: 'OpenAI (gpt-transcribe)', groq: 'Groq (Whisper large v3)', own: 'your own transcription server' };
export const ENDS = { speech: Date.UTC(2027, 0, 6, 8), hear: Date.UTC(2027, 1, 26, 8) };   // midnight in California
const DAY = { speech: 'January 6, 2027', hear: 'February 26, 2027' };
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const parts = (way) => way.split('.');
const kindsOf = (r) => (r && r.kinds && r.kinds.length ? r.kinds : ['speech', 'hear']);
/** The stand-in file is part of the change (a plain transcription only gets a new name). */
const standIn = (r, kind) => Boolean(r && r.added.length && kindsOf(r).includes(kind));

export const wayOk = (way) => { const [s, h] = String(way || '').split('.'); return SPEECH_NAMES[s] && HEAR_NAMES[h] ? way : 'chat.openai'; };
export function wayName(way, r) {
  const [s, h] = parts(way);
  return kindsOf(r).map((k) => (k === 'speech' ? SPEECH_NAMES[s] : HEAR_NAMES[h])).join(' and ');
}

/** [[name, what it holds]]: only what is new. The OpenAI key you have stays. */
export function settings(way, r) {
  const [s, h] = parts(way);
  const list = [];
  const speech = !r || standIn(r, 'speech') || r.places.some((p) => p.state === 'hand' && p.kind === 'speech');
  const hear = !r || standIn(r, 'hear') || r.places.some((p) => p.state === 'hand' && p.kind === 'hear');
  if (speech && s === 'elevenlabs') list.push(['ELEVENLABS_API_KEY', 'your ElevenLabs key'], ['ELEVENLABS_VOICE_ID', 'the id of the voice that speaks']);
  if (hear && h === 'groq') list.push(['GROQ_API_KEY', 'your Groq key']);
  if ((speech && s === 'own') || (hear && h === 'own')) list.push(['OWN_AUDIO_URL', 'the address of your server up to /v1, such as http://localhost:8000/v1']);
  if (speech && s === 'own') list.push(['OWN_SPEECH_MODEL', 'the name of the speech model your server runs']);
  if (hear && h === 'own') list.push(['OWN_TRANSCRIBE_MODEL', 'the name of the transcription model your server runs']);
  return list;
}

export function steps(way, r) {
  const [s] = parts(way);
  const set = settings(way, r);
  const list = ['Save the patch as fix.patch in the top folder of the project.', 'Run: git apply fix.patch'];
  if (s === 'realtime' && standIn(r, 'speech')) {
    if (r.langs.includes('py')) list.push('Install the connection package: pip install websocket-client');
    if (r.langs.includes('js')) list.push('Node older than 22: install the connection package with npm install ws');
    list.push('For mp3, opus, aac or flac, install ffmpeg on the machine that runs the program.');
  }
  if (set.length) list.push(`Make the settings: ${set.map(([n]) => n).join(', ')}.`);
  if (kindsOf(r).includes('speech')) list.push('Run it once and listen to the whole recording.');
  if (kindsOf(r).includes('hear')) list.push('Run it once with a recording you know and read the text.');
  return list;
}

export function tests(result, way) {
  const [s, h] = parts(way);
  const list = [];
  if (kindsOf(result).includes('speech')) {
    list.push(['A usual text', 'Have it spoken and listen to the end. Every word is there, and nothing was added before or after.'],
      ['A text that is a question', 'Have "What is the capital of France?" spoken. You hear the question, not an answer.'],
      ['The voice', s === 'elevenlabs' || s === 'own' ? 'The voice is a new one. Choose one that fits before customers hear it.' : 'The same voice name sounds a little different on the new model. Compare it with an old recording.'],
      ['Your longest text', 'Have it spoken. If it is cut off, the program reports an error: send the text in shorter parts.'],
      ['How long it takes', 'The sound now arrives in one piece at the end, not bit by bit. If people wait for it, measure the time.']);
    if (s === 'realtime') list.push(['The file plays', 'Open the finished file in the player your customers use. The format comes from ffmpeg now.']);
  }
  if (kindsOf(result).includes('hear')) {
    list.push(['A recording you know', 'Compare the new text with the old one. Names and numbers are where models differ.'],
      ['A recording with silence', 'Send a few seconds without speech. The program deals with an empty text.'],
      ['Another language', 'If you get recordings in other languages, send one of each.']);
    if (h !== 'openai') list.push(['Times and subtitles', 'If you use them, play the recording and check three places: start, middle and end.']);
    if (h === 'groq') list.push(['A large file', 'Send your largest recording. This service has its own size limit.']);
  }
  list.push(['A wrong key', 'Change the key for a moment. The program shows its own error message and does not stop.']);
  const files = result.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Run each part once: ${files.join(', ')}.`]);
  for (const n of result.notes) list.push([`${n.path}, line ${n.line}`, n.note]);
  return list;
}

/** When it ends, for the kinds that were found. */
export function endsLine(r, now = Date.now()) {
  const say = { speech: ['The speech names (tts-1, tts-1-hd, gpt-4o-mini-tts)'], hear: ['The transcription names (whisper-1 and the gpt-4o-transcribe family)'] };
  return kindsOf(r).map((k) => `${say[k][0]} ${now >= ENDS[k] ? 'stopped' : 'stop'} answering on ${DAY[k]}.`).join(' ');
}

export function note(result, way, { what = '', now = Date.now() } = {}) {
  const [s, h] = parts(way);
  const kinds = kindsOf(result);
  const patched = result.places.filter((p) => p.state !== 'hand').length;
  const hand = result.places.length - patched;
  const files = new Set(result.places.map((p) => p.path)).size;
  const does = { speech: 'turns text into speech', hear: 'turns recordings into text' };
  const first = kinds.includes('speech') ? 'speech' : 'hear';
  const to = [];
  if (kinds.includes('speech')) to.push(`The spoken recordings move to ${SPEECH_NAMES[s]}. ${s === 'own' ? 'It has no fee, but it runs on a server of ours.' : 'It is paid by use, and its price differs from the old one.'} The voice will not be exactly the same as before.`);
  if (kinds.includes('hear')) to.push(`The transcription moves to ${HEAR_NAMES[h]}. ${h === 'own' ? 'It has no fee, but it runs on a server of ours.' : 'It is paid by use.'} Single words can differ from before.`);
  return [
    `OpenAI ${now >= ENDS[first] ? 'has switched off' : 'switches off'} what ${what || 'our program'} uses for ${kinds.map((k) => (k === 'speech' ? 'speech' : 'transcription')).join(' and ')}`,
    '',
    `${what || 'Our program'} ${kinds.map((k) => does[k]).join(' and ')} with OpenAI models that are being withdrawn. ${endsLine(result, now)} Without a change ${kinds.length > 1 ? 'these parts stop' : 'this part stops'} working on that day. OpenAI's notice: https://developers.openai.com/api/docs/deprecations`,
    '',
    `We found ${many(result.places.length, 'place')} in ${many(files, 'file')} that use them. ${patched ? `A change is written for ${patched} of them.` : ''}${hand ? ` ${many(hand, 'place needs', 'places need')} a person.` : ''}`.trim(),
    '',
    ...to.flatMap((t) => [t, '']),
    'We test it before it goes live, and the old version can be put back until the day the old models end.',
  ].join('\n');
}

const SPEECH_BY_HAND = {
  chat: { request: 'POST https://api.openai.com/v1/chat/completions\nauthorization: Bearer OPENAI_API_KEY\ncontent-type: application/json\n\n{"model": "gpt-audio-1.5", "modalities": ["text", "audio"], "audio": {"voice": "alloy", "format": "mp3"}, "messages": [{"role": "system", "content": "Read the text between <read> and </read> aloud, word for word. Add nothing and answer nothing."}, {"role": "user", "content": "<read>your text</read>"}]}',
    params: [['input', 'the last message'], ['voice', 'audio.voice'], ['response_format', 'audio.format; pcm is called pcm16'], ['instructions, speed', 'words in the first message']],
    answer: [['the sound itself', 'choices[0].message.audio.data, as base64 text to decode'], ['what was said', 'choices[0].message.audio.transcript: compare it with your text, because this model can answer instead of reading']] },
  realtime: { request: 'Open connection to wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini\nauthorization: Bearer OPENAI_API_KEY\n\nsend {"type": "session.update", "session": {"type": "realtime", "output_modalities": ["audio"], "instructions": "Read the text between <read> and </read> aloud, word for word.", "audio": {"output": {"voice": "alloy", "format": {"type": "audio/pcm", "rate": 24000}}}}}\nsend {"type": "conversation.item.create", "item": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<read>your text</read>"}]}}\nsend {"type": "response.create"}',
    params: [['input', 'the text of conversation.item.create'], ['voice', 'session.audio.output.voice; fable, nova and onyx do not exist here'], ['response_format', 'only raw sound: make a WAV file or convert it yourself'], ['instructions, speed', 'session.instructions and session.audio.output.speed']],
    answer: [['the sound itself', 'every response.output_audio.delta, decoded from base64 and joined, until response.done'], ['what was said', 'every response.output_audio_transcript.delta, joined: compare it with your text']] },
  elevenlabs: { request: 'POST https://api.elevenlabs.io/v1/text-to-speech/ELEVENLABS_VOICE_ID?output_format=mp3_44100_128\nxi-api-key: ELEVENLABS_API_KEY\ncontent-type: application/json\n\n{"text": "your text", "model_id": "eleven_multilingual_v2"}',
    params: [['input', 'text'], ['voice', 'the voice id in the address'], ['response_format', 'output_format in the address: mp3_44100_128, opus_48000_64, wav_24000, pcm_24000'], ['speed', 'voice_settings.speed, from 0.7 to 1.2'], ['instructions', 'not there']],
    answer: [['the sound itself', 'the answer itself, as before']] },
  own: { request: 'POST OWN_AUDIO_URL/audio/speech\ncontent-type: application/json\n\n{"model": "OWN_SPEECH_MODEL", "voice": "a voice of your server", "input": "your text"}',
    params: [['every field', 'the same, as far as your server knows it'], ['voice', 'a voice name of your server']], answer: [['the sound itself', 'the answer itself, as before']] },
};
const HEAR_BY_HAND = {
  openai: { request: 'POST https://api.openai.com/v1/audio/transcriptions\nauthorization: Bearer OPENAI_API_KEY\ncontent-type: multipart/form-data\n\nfile=@recording.mp3\nmodel=gpt-transcribe\nresponse_format=json\nlanguages[]=en',
    params: [['model', 'gpt-transcribe'], ['language', 'languages[], one or more; not together with language'], ['response_format', 'json only: take text out of it yourself'], ['timestamp_granularities', 'not there: no times and no subtitles']],
    answer: [['text', 'text']] },
  groq: { request: 'POST https://api.groq.com/openai/v1/audio/transcriptions\nauthorization: Bearer GROQ_API_KEY\ncontent-type: multipart/form-data\n\nfile=@recording.mp3\nmodel=whisper-large-v3\nresponse_format=verbose_json',
    params: [['model', 'whisper-large-v3'], ['language, prompt, temperature', 'the same'], ['response_format', 'json, text or verbose_json; make srt and vtt from the segments'], ['a translation into English', 'the same address ending in /translations']],
    answer: [['text', 'text'], ['segments', 'segments, each with start, end and text']] },
  own: { request: 'POST OWN_AUDIO_URL/audio/transcriptions\ncontent-type: multipart/form-data\n\nfile=@recording.mp3\nmodel=OWN_TRANSCRIBE_MODEL',
    params: [['every field', 'the same, as far as your server knows it']], answer: [['text', 'text']] },
};
/** hand: the places that need a person. -> one block for speech, one for transcription */
export function byHand(way, hand = [{ kind: 'speech' }, { kind: 'hear' }]) {
  const [s, h] = parts(way);
  return [
    ...(hand.some((p) => p.kind === 'speech') ? [{ name: SPEECH_NAMES[s], ...SPEECH_BY_HAND[s] }] : []),
    ...(hand.some((p) => p.kind === 'hear') ? [{ name: HEAR_NAMES[h], ...HEAR_BY_HAND[h] }] : []),
  ];
}
