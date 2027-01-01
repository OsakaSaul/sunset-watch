// Row 7292: what the Google Custom Search page says and does; the page around it is shared (public/scan/fix, row 7306).
import { copyButton, el } from '/scan/fix/view.js';
import { fileFor, guessLang, helperText, makePatch, nameFor } from '/google-custom-search/patch.js';
import { boxCode, byHand, engineId, note, settings, steps, tests, WAY_NAMES } from '/google-custom-search/kit.js';

const EXAMPLE = `import requests

def search(words, key, engine):
    url = "https://www.googleapis.com/customsearch/v1"
    answer = requests.get(url, params={"key": key, "cx": engine, "q": words, "num": 5})
    answer.raise_for_status()
    return [(item["title"], item["link"]) for item in answer.json().get("items", [])]
`;
// From January 1 (midnight in California) the page says that the date has come. It does not say that every call fails: nobody has shown that yet (row 7305).
const PAST = Date.now() >= Date.UTC(2027, 0, 1, 8);

export function boxView(files) {
  const code = boxCode(engineId(files));
  return el('div', {}, el('p', {}, 'Put this where the box should stand. In the Programmable Search Engine control panel, check first that "Search the entire web" is off and that 50 domains or fewer are listed.'),
    el('div', { class: 'acts' }, copyButton(() => code, 'Copy the box', 'two lines of HTML for your page')), el('pre', { class: 'patch' }, code),
    el('p', {}, 'The lines found above then go: a program cannot read what this box shows.'));
}

export const S = {
  path: '/google-custom-search', ids: ['google-custom-search'], near: /customsearch/i, what: 'Google\'s Custom Search',
  makePatch, fileFor, helperText, guessLang, nameFor, settings, steps, tests, note,
  wayName: (way) => WAY_NAMES[way],
  wayOk: (way) => (WAY_NAMES[way] ? way : 'brave'),
  start: () => 'brave',
  byHand: (way) => [{ name: WAY_NAMES[way], ...byHand(way) }],
  special: (way, files) => (way === 'box' ? boxView(files) : null),
  example: { path: 'search.py', text: EXAMPLE },
  nothing: 'Nothing in this code calls it. Paste the part with googleapis.com/customsearch, or give the whole repository.',
  inPage: 'This call runs in the visitor\'s browser, so its key is readable by everyone. If it only fills a search box, use the box below. Otherwise move the call to your server and paste that code here.',
  afterSite: () => [el('h2', {}, 'The search box'), boxView([])],
  ends: (r) => (PAST ? 'Google\'s end date for this service was January 1, 2027.' : `${!r ? 'This' : r.places.length === 1 ? 'It' : 'They'} ${!r || r.places.length === 1 ? 'stops' : 'stop'} getting results on January 1, 2027.`),
  words: ($) => {
    if (!PAST) return;
    $('top-h').textContent = 'Google\'s Custom Search reached its end date on January 1. Here is the line and the change.';
    $('lede').textContent = 'Google gave customers of the Custom Search JSON API until January 1, 2027. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
  },
  questions: (way, r, { paid }) => [{ name: 'way', legend: 'What did your search look through?', value: way, pick: (v) => v,
    options: [['agent', 'My own sites, up to 50 domains: Agent Search'], ...(paid ? [] : [['box', 'My own sites, and only as a box on a page: Search Element']]), ['brave', 'The whole web: Brave Search'], ['searxng', 'The whole web: SearXNG on my own server'], ['serpapi', 'The whole web: SerpApi']] }],
};
