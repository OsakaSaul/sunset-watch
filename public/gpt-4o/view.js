// Row 7307: what the page for gpt-4o, gpt-4o-mini and gpt-4.1 says and does; the page around it is shared (public/scan/fix).
import { el } from '/scan/fix/view.js';
import { guessLang, makePatch, nameFor, WAYS } from '/gpt-4o/patch.js';
import { byHand, ENDS, endsLine, isVoice, note, settings, steps, tests, wayName, wayOk } from '/gpt-4o/kit.js';

const EXAMPLE = `from openai import OpenAI

client = OpenAI()

def summary(text):
    answer = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": f"Summarise this in two sentences: {text}"}],
        temperature=0.2,
        max_tokens=300,
    )
    return answer.choices[0].message.content
`;
const scan = () => el('p', {}, el('a', { href: '/scan/', title: 'Check for everything else that is ending' }, 'Check for everything else that is ending'));
/** Lines that name a model without asking it: a list, a price table, a test. */
function listed(list) {
  const ul = el('ul', { class: 'places' });
  for (const p of list.slice(0, 200)) ul.append(el('li', { class: 'draft' }, el('span', { class: 'where' }, `${p.path}, line ${p.line}`), el('code', {}, p.text), el('p', { class: 'why' }, p.why)));
  return el('details', {}, el('summary', { title: 'Lines that name one of these models but do not ask it' }, `Lines that only name a model (${list.length})`), ul, list.length > 200 ? el('p', {}, `The first 200 of ${list.length} are shown.`) : '');
}

export const S = {
  path: '/gpt-4o', what: 'an OpenAI model that ends in January', near: /gpt-4o|gpt-4\.1|gpt-realtime|gpt-audio/,
  ids: ['openai-gpt-4o', 'openai-gpt-4o-mini', 'openai-gpt-4-1', 'openai-gpt-4-1-mini', 'openai-gpt-realtime', 'openai-gpt-realtime-mini', 'openai-gpt-audio', 'openai-gpt-audio-mini', 'openai-gpt-4o-realtime', 'openai-gpt-4o-mini-realtime', 'openai-gpt-4o-audio', 'openai-gpt-4o-mini-audio'],
  makePatch, fileFor: () => null, helperText: () => '', guessLang, nameFor, settings, steps, tests, note, wayName, wayOk, byHand,
  start: () => 'luna',
  special: () => null,
  extra: (files) => { const r = makePatch(files, 'luna'); return r.listed.length ? [listed(r.listed)] : []; },
  alone: (files) => {
    const r = makePatch(files, 'luna');
    if (!r.listed.length) return null;
    return [el('h2', { id: 'found', tabindex: '-1' }, 'No line here asks one of these models'), el('p', {}, `${r.listed.length === 1 ? 'One line names' : `${r.listed.length} lines name`} one, but only in a list, a comment, a text or a test. Nothing breaks here on January 14 by itself.`), listed(r.listed), scan()];
  },
  example: { path: 'summary.py', text: EXAMPLE },
  nothing: 'Nothing in this code asks gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini. The name can also stand in a settings file: give the whole repository, or paste that file.',
  inPage: 'This name stands in a script of the page. If the page or its server sends it to OpenAI, that request fails from the day it ends. Paste the code above to get the change.',
  afterSite: () => [],
  ends: (r) => endsLine(r),
  draftLead: 'Languages we did not compile (Go, Java, C# and others). Build the project before you use it:',
  draftWarning: ' Changes in Go, Java, C# and other compiled languages are not compiled by us.',
  // Settings files that name a model, on top of the code. A real .env is left out: it holds keys, and the patch shows the lines around a change.
  more: /(^|\/)(\.env\.(example|sample|template|dist)|env\.(example|sample|template)|[\w.-]*(config|settings|models?|deploy|service|agent|llm|prompt)[\w.-]*\.(json|ya?ml|toml)|docker-compose[\w.-]*\.ya?ml|Dockerfile[\w.-]*)$/i,
  first: /openai|gpt|llm|chat|(^|\/)(config|settings|models?|ai|agents?)\b/i,
  words: ($) => {
    if (Date.now() < ENDS) return;
    $('top-h').textContent = 'gpt-4o, gpt-4o-mini and gpt-4.1 have ended. Here is the line and the change.';
    $('lede').textContent = 'OpenAI switched off gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini on January 14, 2027, short names too. A new name alone is often not enough. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
  },
  questions: (way, r) => (r && r.places.length && r.places.every(isVoice) ? [] : [{
    name: 'model', legend: 'Which model comes next?', value: way,
    options: WAYS.map((w) => [w, { luna: 'gpt-6-luna, the successor OpenAI names for all four', sol: 'gpt-6-sol, a larger model for harder tasks; it costs more' }[w]]), pick: (v) => v,
  }]),
};
