// Row 7309: what the page for gemini-3.6-flash and gemini-3.7-flash on Google Cloud says and does; the page around it is shared (public/scan/fix).
import { el } from '/scan/fix/view.js';
import { guessLang, makePatch, modelOf, nameFor } from '/gemini-flash-vertex/patch.js';
import { byHand, ENDS, endsLine, note, settings, steps, tests, wayName, wayOk } from '/gemini-flash-vertex/kit.js';

const EXAMPLE = `from google import genai
from google.genai import types

client = genai.Client(vertexai=True, project="my-project", location="global")

def summary(text):
    answer = client.models.generate_content(
        model="gemini-3.6-flash",
        contents=f"Summarise this in two sentences: {text}",
        config=types.GenerateContentConfig(
            thinking_config=types.ThinkingConfig(thinking_budget=2048),
        ),
    )
    return answer.text
`;
const list = () => el('a', { href: 'https://aistudio.google.com/docs/deprecations', target: '_blank', rel: 'noopener', title: 'Google\'s list of ending models for requests with an API key, opens in a new tab' }, 'Google\'s list for API keys');
const scan = () => el('p', {}, el('a', { href: '/scan/', title: 'Check for everything else that is ending' }, 'Check for everything else that is ending'));
const notHit = (lead) => [el('p', {}, lead), el('p', {}, 'With an API key, Google has announced no end for gemini-3.6-flash, and it answers gemini-3.7-flash with gemini-3.8-flash by itself. ', list(), ' (read on 30 December 2026).')];

export const S = {
  path: '/gemini-flash-vertex', what: 'gemini-3.6-flash or gemini-3.7-flash on Google Cloud', whatOpen: 'gemini-3.6-flash or gemini-3.7-flash', near: /gemini-3\.[67]-flash/,
  ids: ['vertex-gemini-3-6-flash', 'vertex-gemini-3-7-flash'],
  makePatch, fileFor: () => null, helperText: () => '', guessLang, nameFor, settings, steps, tests, note, wayName, wayOk, byHand,
  start: () => 'hydrogen',
  unsureOffer: 'Only if your program goes through Google Cloud. With an API key you need no change, so do not buy this.',
  // The person said that the unclear lines use an API key, and there are no others: nothing to change, nothing to buy.
  special: (way, files) => {
    if (!way.endsWith('.sure') || !files.length || makePatch(files, way).places.length) return null;
    const box = el('div', {}, ...notHit('Leave the code as it is.'));
    box.head = 'You are not affected';
    return box;
  },
  alone: (files) => {
    const r = makePatch(files, 'hydrogen');
    if (r.keyed) return [el('h2', { id: 'found', tabindex: '-1' }, 'You are not affected'), ...notHit(`${r.keyed === 1 ? 'The line that names' : `All ${r.keyed} lines that name`} one of the two models ${r.keyed === 1 ? 'uses' : 'use'} an API key, not Google Cloud. Leave ${r.keyed === 1 ? 'it' : 'them'} as ${r.keyed === 1 ? 'it is' : 'they are'}.`), scan()];
    if (r.other) return [el('h2', { id: 'found', tabindex: '-1' }, 'Ask the service in between'), el('p', {}, `${r.other === 1 ? 'The line goes' : `All ${r.other} lines go`} through another service, not straight to Google. That service decides what the name leads to after January 28. Look at its own list of models.`), scan()];
    return null;
  },
  example: { path: 'summary.py', text: EXAMPLE },
  nothing: 'Nothing in this code names gemini-3.6-flash or gemini-3.7-flash. The name can also stand in a settings file: give the whole repository, or paste that file.',
  inPage: 'This name stands in a script of the page. If the request goes to Google Cloud, it ends. If it uses an API key, it goes on. Paste the code above to see which.',
  afterSite: () => [],
  ends: (r) => endsLine(r),
  // Settings files that name a model, on top of the code. A real .env is left out: it holds keys, and the patch shows the lines around a change.
  more: /(^|\/)(\.env\.(example|sample|template|dist)|[\w.-]*(config|settings|models?|deploy|cloudrun|service)[\w.-]*\.json|Dockerfile[\w.-]*|Makefile)$/i,
  first: /gemini|vertex|genai|llm|(^|\/)(config|settings|models?)\b/i,
  words: ($) => {
    if (Date.now() < ENDS) return;
    $('top-h').textContent = 'gemini-3.6-flash and gemini-3.7-flash have ended on Google Cloud. With an API key they go on.';
    $('lede').textContent = 'Google ended both names on Vertex AI on January 28, 2027. Requests with an API key are not affected. Paste your code or a public repository: you see which of the two you use, the exact line, and a finished change to copy.';
  },
  questions: (way, r) => [
    ...(r.unsure ? [{ name: 'service', legend: 'How does this program reach Google?', value: way.endsWith('.sure') ? 'key' : 'cloud', options: [['cloud', 'Through Google Cloud (Vertex AI): a project and a service account'], ['key', 'With an API key from Google AI Studio']], pick: (v, now) => modelOf(now) + (v === 'key' ? '.sure' : '') }] : []),
    { name: 'model', legend: 'Which model comes next?', value: modelOf(way), options: [['hydrogen', 'gemini-4-hydrogen, the successor Google names'], ['flash38', 'gemini-3.8-flash, the smaller step: on Google Cloud until September 2, 2027 at least']], pick: (v, now) => v + (now.endsWith('.sure') ? '.sure' : '') },
  ],
};
