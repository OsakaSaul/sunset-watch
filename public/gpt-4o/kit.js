// Row 7307: the words that go with a patch for gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini: steps, test list, note, and the request
// for the lines a person changes. Pure (tested).
import { MODELS } from './patch.js';

export const ENDS = Date.UTC(2027, 0, 14, 8);   // OpenAI names the day only; midnight in California
export const NOTICE = 'https://developers.openai.com/api/docs/deprecations';
const DAY = 'January 14, 2027';
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export const wayOk = (way) => (MODELS[way] ? way : 'luna');
export const wayName = (way) => MODELS[way];
export const settings = () => [];   // the key, the address and the library stay as they are
export const isVoice = (p) => /^Voice name/.test(p.why || '');

export function steps(way, r) {
  const list = ['Save the patch as fix.patch in the top folder of the project.', 'Run: git apply fix.patch'];
  if (r.draftDiff) list.push('The second patch is for languages we did not compile. Apply it the same way, then build the project.');
  if (r.langs.some((l) => l === 'js' || l === 'py')) list.push('If you use the OpenAI library, LangChain or the AI SDK, bring it up to date. Old versions do not know the value "none" for the reasoning effort.');
  if (r.changed.length && !r.changed.some((c) => c.rows.some((x) => /reasoning|providerOptions/i.test(x.after)))) list.push('Only the name changes here. Where your code sends the request, set the reasoning effort to "none" and send the limit as max_completion_tokens, not max_tokens. Paste that file too, and you get its change.');
  list.push('Look at settings that stand outside the code: a model name in the server\'s own settings wins over the one in the code.');
  list.push('Run it once with your own key before you put it live.');
  return list;
}

export function tests(result, way) {
  const list = [
    ['A usual request', `It answers, and the answer names ${wayName(way)} as the model.`],
    ['Ten answers side by side', 'Send ten real requests to the old and the new model and compare. After January 14 the old one is gone.'],
    ['Answers a program reads', 'If your code expects JSON or a fixed form, check that ten answers still fit it.'],
    ['Functions the model can call', 'If you use tools, run one conversation in which it calls one. In Chat Completions this works only with the reasoning effort "none".'],
    ['Your longest answer', 'Ask for one that comes close to your limit. It must not break off early.'],
    ['The bill', 'Compare the cost of the ten requests. Reasoning tokens should be 0 with the effort "none"; they are billed as output.'],
  ];
  const files = result.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Run each part once: ${files.slice(0, 40).join(', ')}${files.length > 40 ? ` and ${files.length - 40} more` : ''}.`]);
  for (const n of result.notes) list.push([`${n.path}, line ${n.line}`, n.note]);
  return list;
}

/** When it ends. r: null after a website scan. */
export function endsLine(r, now = Date.now()) {
  const list = [`gpt-4o, gpt-4o-mini, gpt-4.1, gpt-4.1-mini and their dated names ${now >= ENDS ? 'stopped' : 'stop'} answering on ${DAY}.`];
  if (!r || r.places.some(isVoice)) list.push('The voice names (gpt-realtime, gpt-audio and the gpt-4o ones for voice) stop on January 20, 2027.');
  if (r && r.listed && r.listed.length) list.push(`${many(r.listed.length, 'more line only names', 'more lines only name')} one of them, in a list, a comment or a test: see below.`);
  return list.join(' ');
}

export function note(result, way, { what = '', now = Date.now() } = {}) {
  const hand = result.places.filter((p) => p.state === 'hand').length;
  const patched = result.places.length - hand;
  const files = new Set(result.places.map((p) => p.path)).size;
  return [
    `OpenAI ${now >= ENDS ? 'has switched off' : 'switches off'} the AI model that ${what || 'our program'} uses`,
    '',
    `${what || 'Our program'} asks one of OpenAI's models gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini. OpenAI ends all four on ${DAY}. Without a change these requests fail from that day on. OpenAI's list: ${NOTICE}`,
    '',
    `We found ${many(result.places.length, 'line')} in ${many(files, 'file')} to look at. ${patched ? `A change is written for ${patched}.` : ''}${hand ? ` ${many(hand, 'line needs', 'lines need')} a person.` : ''}`.trim(),
    '',
    way === 'luna' ? 'The program moves to gpt-6-luna, the successor OpenAI names for all four. Its thinking step is switched off, so it answers at once, as the old models did. The key and the address stay the same.' : 'The program moves to gpt-6-sol, a larger model than the successor OpenAI names. Its thinking step is switched off, so it answers at once, as the old models did. The key and the address stay the same.',
    '',
    'Answers will not be word for word the same. We compare them before it goes live, and the old version can be put back until the day the old model ends.',
  ].join('\n');
}

/** The new request, for the lines a person changes. */
export function byHand(way, hand = []) {
  if (hand.length && hand.every(isVoice)) return [];
  return [{
    name: wayName(way),
    request: `POST https://api.openai.com/v1/chat/completions\nauthorization: Bearer (as before)\ncontent-type: application/json\n\n{"model": "${wayName(way)}", "reasoning_effort": "none", "messages": [{"role": "user", "content": "your text"}], "max_completion_tokens": 500}`,
    params: [['max_tokens', 'max_completion_tokens'], ['temperature, top_p, logprobs', 'the same, but only with reasoning_effort "none"'], ['tools, functions', 'the same; in Chat Completions only with reasoning_effort "none"'], ['prediction', 'gone: leave it out'], ['in the Responses API', 'reasoning: { "effort": "none" }; max_output_tokens stays']],
    answer: [['choices, usage', 'the same'], ['model', wayName(way)]],
  }];
}
