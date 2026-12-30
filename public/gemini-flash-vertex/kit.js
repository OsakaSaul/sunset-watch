// Row 7309: the words that go with a patch for gemini-3.6-flash and gemini-3.7-flash on Google Cloud (Vertex AI): steps, test list,
// note, and the request for the lines a person changes. Pure (tested). A way is a model, with ".sure" for certain lines only.
import { TARGET, WAYS, modelOf } from './patch.js';

export const ENDS = Date.UTC(2027, 0, 28, 8);   // Google names the day only; midnight in California
export const NOTICE = 'https://docs.cloud.google.com/gemini/platform/models/model-versions';
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const isNew = (way) => modelOf(way) === 'hydrogen';

export const wayOk = (way) => (WAYS.includes(way) ? way : 'hydrogen');
export const wayName = (way) => TARGET[modelOf(way)];
export const settings = () => [];   // the project, the region and the sign-in stay as they are

export function steps(way, r) {
  const list = ['Save the patch as fix.patch in the top folder of the project.', 'Run: git apply fix.patch'];
  if (isNew(way)) {
    if (r.langs.includes('py')) list.push('Update the library: pip install -U "google-genai>=2.30.1"');
    if (r.langs.includes('js')) list.push('Update the library: npm install @google/genai@latest (2.29.1 or newer).');
    if (r.langs.some((l) => l !== 'py' && l !== 'js')) list.push('Update Google\'s Gen AI library: Go 1.77.0, Java 1.80.0, .NET 1.26.0, Kotlin 1.6.0, or newer.');
    if (!r.settings) list.push('Your code sets no thinking level. The new model then thinks at HIGH, the old one at MEDIUM. For about the same speed and cost, set thinking_level to MEDIUM.');
  }
  list.push('Look at settings that stand outside the code: a model name in the server\'s own settings wins over the one in the code.');
  list.push('Run it once against your Google Cloud project before you put it live.');
  return list;
}

export function tests(result, way) {
  const list = [
    ['A usual request', `It answers, and the answer names ${wayName(way)} as the model.`],
    ['Your longest input', isNew(way) ? 'Send it. Input and answer now share one limit of 1,048,576 tokens.' : 'Send it and compare the answer with the old one.'],
    ['Ten answers side by side', 'Send ten real requests to the old and the new model and compare. After January 28 the old one is gone.'],
    ['Answers a program reads', 'If your code expects JSON or a fixed form, check that ten answers still fit it.'],
  ];
  if (isNew(way)) {
    list.push(['Functions the model can call', 'Run one conversation in which it calls two in a row. Each thought_signature has to go back unchanged, or the next request fails with HTTP 400.'],
      ['The time limit', 'Send your hardest request. Google asks for a time limit of at least 20 minutes in your program for long thinking.']);
  }
  list.push(['The bill', 'Look at the thinking tokens of the ten answers (thoughts_token_count). They are billed as output.']);
  const files = result.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Run each part once: ${files.join(', ')}.`]);
  for (const n of result.notes) list.push([`${n.path}, line ${n.line}`, n.note]);
  return list;
}

const DAY = 'January 28, 2027';
/** When it ends, and for whom not. r: null after a website scan. */
export function endsLine(r, now = Date.now()) {
  const list = [`On Google Cloud (Vertex AI) both names ${now >= ENDS ? 'stopped' : 'stop'} answering on ${DAY}.`];
  if (r && r.unsure) list.push(`For ${many(r.unsure, 'line')} the code does not show whether the request goes through Google Cloud or uses an API key. Answer the first question below.`);
  if (r && r.keyed) list.push(`${many(r.keyed, 'more line uses', 'more lines use')} an API key: ${r.keyed === 1 ? 'it is' : 'they are'} not affected and left alone.`);
  if (r && r.other) list.push(`${many(r.other, 'more line goes', 'more lines go')} through another service: ask there.`);
  return list.join(' ');
}

export function note(result, way, { what = '', now = Date.now() } = {}) {
  const hand = result.places.filter((p) => p.state === 'hand').length;
  const patched = result.places.length - hand;
  const files = new Set(result.places.map((p) => p.path)).size;
  return [
    `Google ${now >= ENDS ? 'has switched off' : 'switches off'} the AI model that ${what || 'our program'} uses`,
    '',
    `${what || 'Our program'} asks gemini-3.6-flash or gemini-3.7-flash on Google Cloud (Vertex AI). Google ends both there on ${DAY}. Without a change these requests fail from that day on. Google's list: ${NOTICE}`,
    '',
    `We found ${many(result.places.length, 'line')} in ${many(files, 'file')} to look at. ${patched ? `A change is written for ${patched}.` : ''}${hand ? ` ${many(hand, 'line needs', 'lines need')} a person.` : ''}`.trim(),
    '',
    isNew(way) ? 'The program moves to gemini-4-hydrogen, the successor Google names. It takes a few settings in another form, and it thinks longer unless told otherwise. The project and the sign-in stay the same.' : 'The program moves to gemini-3.8-flash, the smaller step. Google promises it on Google Cloud until September 2, 2027 at least, so another move follows.',
    '',
    'Answers will not be word for word the same. We compare them before it goes live, and the old version can be put back until the day the old model ends.',
  ].join('\n');
}

/** The new request, for the lines a person changes. */
export function byHand(way) {
  const model = wayName(way);
  const params = isNew(way)
    ? [['thinking_budget', 'gone: thinking_level with LOW, MEDIUM, HIGH or XHIGH'], ['thinking_level MINIMAL', 'gone: LOW is the least'], ['frequency_penalty, presence_penalty', 'gone: leave them out'], ['candidate_count above 1', 'gone: send the request again'], ['cached_content', 'gone: put the fixed text first in the prompt, Google caches it by itself'], ['project, location, sign-in', 'the same']]
    : [['thinking_budget', 'thinking_level with LOW, MEDIUM or HIGH'], ['thinking_level MINIMAL', 'gone: LOW is the least'], ['everything else', 'the same']];
  return [{
    name: `${model} on Google Cloud`,
    request: `POST https://aiplatform.googleapis.com/v1/projects/YOUR_PROJECT/locations/global/publishers/google/models/${model}:generateContent\nauthorization: Bearer (as before)\ncontent-type: application/json\n\n{"contents": [{"role": "user", "parts": [{"text": "your text"}]}], "generationConfig": {"thinkingConfig": {"thinkingLevel": "MEDIUM"}}}`,
    params,
    answer: [['candidates, usageMetadata', 'the same'], ['thoughtSignature', 'send it back unchanged with the next request']],
  }];
}
