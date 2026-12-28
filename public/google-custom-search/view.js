// Row 7292: draws a result of makePatch. Shared by the free page (app.js) and the paid one (fix.js).
import { callApi } from '/scan/lib/api.js';
import { blobUrl } from '/scan/repo.js';
import { fileFor, helperText, langOf, LANGS, makePatch } from '/google-custom-search/patch.js';
import { boxCode, byHand, engineId, settings, steps, WAY_NAMES } from '/google-custom-search/kit.js';
import { detect } from '/scan/engine/detect.js';

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? '' : v);
  for (const k of kids) if (k !== null && k !== undefined) n.append(k);
  return n;
}
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const track = (name, props) => { try { if (window.scriptsoldTrack) window.scriptsoldTrack(name, props); } catch { /* counting never stops the page */ } };

// The other languages (Java, Ruby and more): the Scan page's own detector says which lines call the service.
let registry = null;
export async function loadRegistry() {
  if (registry) return registry;
  const r = await callApi(window, 'GET', '/scan/registry.json');
  registry = r.ok && r.data && r.data.apis ? { ...r.data, apis: r.data.apis.filter((a) => a.id === 'google-custom-search') } : { apis: [] };
  return registry;
}
const also = (path, text) => (registry && registry.apis.length && /customsearch/i.test(text) ? detect(text, registry).map((m) => m.line) : []);
export const patchOf = (files, way, only) => makePatch(files, way, { also, only });

export function save(name, text, type = 'text/plain') {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function copyButton(get, words, tip, kind = '') {
  const b = el('button', { type: 'button', class: `btn${kind}`, title: tip, 'aria-label': `${words}: ${tip}` }, words);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(get()); b.textContent = 'Copied'; } catch { b.textContent = 'Select the text and copy it'; }
    track('fix_copied', { what: words });
    setTimeout(() => { b.textContent = words; }, 2500);
  });
  return b;
}

const STATE = { patched: ['fixed', 'Change written'], draft: ['draft', 'Change written, not compiled by us'], hand: ['', 'Needs you'] };
/** Every place: file, line, the code, what happens with it. repo: readRepo's answer, for links. */
export function placeList(places, repo) {
  const ul = el('ul', { class: 'places' });
  for (const p of places) {
    const [cls, word] = STATE[p.state];
    const name = `${p.path}, line ${p.line}`;
    ul.append(el('li', { class: cls },
      repo ? el('a', { class: 'where', href: blobUrl(repo, p.path, p.line), target: '_blank', rel: 'noopener', title: 'Open this line in the repository, in a new tab' }, name) : el('span', { class: 'where' }, name),
      ` ${word}`, el('code', {}, p.text), p.why ? el('p', { class: 'why' }, p.why) : null));
  }
  return ul;
}

const patchBlock = (text, file, lead) => el('div', {}, el('p', {}, lead),
  el('div', { class: 'acts' }, copyButton(() => text, 'Copy the patch', 'the whole change as text, for git apply'),
    (() => { const b = el('button', { type: 'button', class: 'btn-quiet', title: `Save the change as ${file}`, 'aria-label': `Download: save the change as ${file}` }, 'Download'); b.addEventListener('click', () => { save(file, text); track('fix_copied', { what: 'download' }); }); return b; })()),
  el('pre', { class: 'patch', tabindex: '0', 'aria-label': `The patch, ${file}` }, text));

/** What a person needs for the lines marked "Needs you": the stand-in files that no patch brings, the new request, the fields. */
function handView(r, way) {
  const hand = r.places.filter((p) => p.state === 'hand');
  if (!hand.length) return null;
  const h = byHand(way);
  const table = (a, b, rows) => el('div', { class: 'table-wrap' }, el('table', { class: 'fields' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, a), el('th', { scope: 'col' }, b))), el('tbody', {}, ...rows.map(([x, y]) => el('tr', {}, el('td', {}, el('code', {}, x)), el('td', {}, y))))));
  const acts = el('div', { class: 'acts' });
  const has = new Set(r.added.map((x) => LANGS[x.lang].name));
  for (const lang of new Set(hand.map((p) => langOf(p.path)).filter(Boolean))) {
    if (has.has(LANGS[lang].name)) continue;
    const name = fileFor(lang);
    const b = el('button', { type: 'button', class: 'btn-quiet', title: `Save ${name}, the stand-in file for ${LANGS[lang].name}. Its first lines show how to use it.`, 'aria-label': `Download ${name}: the stand-in file for ${LANGS[lang].name}` }, `Download ${name}`);
    b.addEventListener('click', () => save(name, helperText(lang, way)));
    acts.append(b);
  }
  return el('div', { class: 'byhand' }, el('h3', {}, 'Lines that need you'), acts.children.length ? el('p', {}, 'The stand-in file takes the old parameters and gives the old answer. Put it in the project and hand it your call:') : null, acts.children.length ? acts : null,
    el('p', {}, `${acts.children.length ? 'Without that file, the' : 'The'} new request to ${WAY_NAMES[way]}:`), el('pre', { class: 'patch letter' }, h.request), table('Old parameter', 'New', h.params), table('Old field', `In the answer of ${WAY_NAMES[way]}`, h.answer));
}

/** The finished change for one way. r: makePatch's answer. */
export function changeView(r, way) {
  const box = el('div', {});
  for (const c of r.changed) {
    const d = el('div', { class: 'change' }, el('p', {}, el('strong', {}, c.path), ` (${LANGS[c.lang].name})`));
    for (const x of c.rows) d.append(el('pre', { class: 'old', title: `Line ${x.line} before` }, x.before), el('pre', { class: 'new', title: `Line ${x.line} after` }, x.after));
    box.append(d);
  }
  if (r.diff) box.append(patchBlock(r.diff, 'fix.patch', `The change with its new file${r.added.length > 1 ? 's' : ''}, ready for git:`));
  if (r.draftDiff) box.append(patchBlock(r.draftDiff, 'fix-draft.patch', 'Go and C#: written to the same descriptions, not compiled by us. Build before you use it:'));
  const hand = handView(r, way);
  if (!r.changed.length) {
    if (hand) box.append(hand);
    const own = el('ul', { class: 'settings' });
    for (const [n, t] of settings(way)) own.append(el('li', {}, el('code', {}, n), ` ${t}`));
    box.append(el('h3', {}, `Settings for ${WAY_NAMES[way]}`), own);
    return box;
  }
  const ol = el('ol');
  for (const s of steps(way)) ol.append(el('li', {}, s));
  const ul = el('ul', { class: 'settings' });
  for (const [n, t] of settings(way)) ul.append(el('li', {}, el('code', {}, n), ` ${t}`));
  box.append(el('h3', {}, 'Put it in'), ol, el('h3', {}, `Settings for ${WAY_NAMES[way]}`), ul);
  if (r.notes.length) {
    const n = el('ul');
    for (const x of r.notes) n.append(el('li', {}, el('strong', {}, `${x.path}, line ${x.line}: `), x.note));
    box.append(el('h3', {}, 'Look at these lines yourself'), n);
  }
  if (hand) box.append(hand);
  return box;
}

export function boxView(files) {
  const code = boxCode(engineId(files));
  return el('div', {}, el('p', {}, 'Put this where the box should stand. In the Programmable Search Engine control panel, check first that "Search the entire web" is off and that 50 domains or fewer are listed.'),
    el('div', { class: 'acts' }, copyButton(() => code, 'Copy the box', 'two lines of HTML for your page')), el('pre', { class: 'patch' }, code),
    el('p', {}, 'The lines found above then go: a program cannot read what this box shows.'));
}

/** The question which way fits. onPick(value): agent | box | brave | searxng | serpapi */
export function wayPicker(value, onPick, { box = true } = {}) {
  const fs = el('fieldset', { class: 'way' }, el('legend', {}, 'What did your search look through?'));
  const opts = [['agent', 'My own sites, up to 50 domains: Agent Search'], ...(box ? [['box', 'My own sites, and only as a box on a page: Search Element']] : []), ['brave', 'The whole web: Brave Search'], ['searxng', 'The whole web: SearXNG on my own server'], ['serpapi', 'The whole web: SerpApi']];
  for (const [v, t] of opts) {
    const i = el('input', { type: 'radio', name: 'way', value: v, checked: v === value, title: t });
    i.addEventListener('change', () => onPick(v));
    fs.append(el('label', { title: `Write the change for this: ${t}` }, i, ` ${t}`));
  }
  return fs;
}

export function summary(r) {
  const hand = r.places.filter((p) => p.state === 'hand').length;
  const files = new Set(r.places.map((p) => p.path)).size;
  return `${many(r.places.length, 'line')} in ${many(files, 'file')} ${r.places.length === 1 ? 'uses' : 'use'} Google's Custom Search. ${hand === r.places.length ? `${hand === 1 ? 'It needs' : 'They need'} you.` : hand ? `The change is written for ${r.places.length - hand}, ${many(hand, 'needs', 'need')} you.` : 'The change is written.'}`;
}
