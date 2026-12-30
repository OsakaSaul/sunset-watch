// Row 7306: what the page for OpenAI's old speech and transcription names says and does; the page around it is shared (public/scan/fix).
import { fileFor, guessLang, helperText, makePatch, nameFor } from '/openai-tts-whisper/patch.js';
import { byHand, ENDS, endsLine, note, settings, steps, tests, wayName, wayOk } from '/openai-tts-whisper/kit.js';

const EXAMPLE = `from openai import OpenAI

client = OpenAI()

def speak(text, file):
    answer = client.audio.speech.create(model="tts-1", voice="alloy", input=text)
    answer.write_to_file(file)

def listen(file):
    with open(file, "rb") as sound:
        return client.audio.transcriptions.create(model="whisper-1", file=sound).text
`;
const SPEECH = [['chat', 'OpenAI, one request as before: gpt-audio-1.5'], ['realtime', 'OpenAI\'s named successor, over an open connection: gpt-realtime-2.1-mini'], ['elevenlabs', 'ElevenLabs'], ['own', 'My own server with the same interface']];
const HEAR = [['openai', 'OpenAI: gpt-transcribe (text only)'], ['groq', 'Groq: Whisper large v3 (also times, subtitles, English translation)'], ['own', 'My own server with the same interface']];

export const S = {
  path: '/openai-tts-whisper', what: 'OpenAI\'s old speech and transcription models', near: /tts-1|mini-tts|whisper-1|-transcribe|\/audio\/(speech|transcriptions|translations)/i,
  ids: ['openai-tts-1', 'openai-tts-1-hd', 'openai-gpt-4o-mini-tts', 'openai-whisper-1', 'openai-gpt-4o-transcribe', 'openai-gpt-4o-mini-transcribe', 'openai-gpt-4o-mini-transcribe-2025-03-20', 'openai-gpt-4o-transcribe-diarize'],
  makePatch, fileFor, helperText, guessLang, nameFor, settings, steps, tests, note, wayName, wayOk, byHand,
  // Times, subtitles or a translation in the code: only Groq or an own server does them.
  start: (patchFor) => {
    const open = (r) => r.places.filter((p) => p.state === 'hand').length;
    return open(patchFor('chat.groq')) < open(patchFor('chat.openai')) ? 'chat.groq' : 'chat.openai';
  },
  special: () => null,
  example: { path: 'voice.py', text: EXAMPLE },
  nothing: 'Nothing in this code uses tts-1, gpt-4o-mini-tts, whisper-1 or one of their sisters. Paste the part that makes the call, or give the whole repository.',
  inPage: 'This call runs in the visitor\'s browser, so its key is readable by everyone. Move the call to your server and paste that code here.',
  afterSite: () => [],
  ends: (r) => endsLine(r),
  words: ($) => {
    const now = Date.now();
    if (now < ENDS.speech) return;
    if (now < ENDS.hear) {
      $('top-h').textContent = 'tts-1 stopped on January 6, whisper-1 stops on February 26. Here is the line and the change.';
      $('lede').textContent = 'OpenAI switched off tts-1, tts-1-hd and gpt-4o-mini-tts on January 6, 2027. whisper-1 and the gpt-4o-transcribe family follow on February 26. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
      return;
    }
    $('top-h').textContent = 'tts-1 and whisper-1 have stopped. Here is the line and the change.';
    $('lede').textContent = 'OpenAI switched off tts-1 and gpt-4o-mini-tts on January 6, 2027, and whisper-1 and the gpt-4o-transcribe family on February 26. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
  },
  questions: (way, r) => [
    ...(r.kinds.includes('speech') ? [{ name: 'speech', legend: 'Who speaks from now on?', value: way.split('.')[0], options: SPEECH, pick: (v, now) => `${v}.${now.split('.')[1]}` }] : []),
    ...(r.kinds.includes('hear') ? [{ name: 'hear', legend: 'Who writes down recordings from now on?', value: way.split('.')[1], options: HEAR, pick: (v, now) => `${now.split('.')[0]}.${v}` }] : []),
  ],
};
