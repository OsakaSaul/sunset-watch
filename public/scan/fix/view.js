// Rows 7292 and 7306: draws a result of makePatch. Shared by the free page (page.js) and the paid one (paid.js) of every service that
// has a page like this. S, the first argument everywhere, is what the page of that service says (its view.js).
import { callApi } from '/scan/lib/api.js';
import { blobUrl } from '/scan/repo.js';
import { langOf, LANGS } from '/scan/fix/engine.js';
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
export async function loadRegistry(S) {
  if (registry) return registry;
  const r = await callApi(window, 'GET', '/scan/registry.json');
  registry = r.ok && r.data && r.data.apis ? { ...r.data, apis: r.data.apis.filter((a) => S.ids.includes(a.id)) } : { apis: [] };
  return registry;
}
const also = (S) => (path, text) => (registry && registry.apis.length && S.near.test(text) ? detect(text, registry).map((m) => m.line) : []);
export const patchOf = (S, files, way, only) => S.makePatch(files, way, { also: also(S), only });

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
function handView(S, r, way) {
  const hand = r.places.filter((p) => p.state === 'hand');
  if (!hand.length) return null;
  const table = (a, b, rows) => el('div', { class: 'table-wrap' }, el('table', { class: 'fields' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, a), el('th', { scope: 'col' }, b))), el('tbody', {}, ...rows.map(([x, y]) => el('tr', {}, el('td', {}, el('code', {}, x)), el('td', {}, y))))));
  const acts = el('div', { class: 'acts' });
  const has = new Set(r.added.map((x) => x.name || LANGS[x.lang].name));
  for (const lang of new Set(hand.map((p) => langOf(p.path)).filter(Boolean))) {
    if (has.has(LANGS[lang].name)) continue;
    const name = S.fileFor(lang, hand);
    if (!name) continue;
    const b = el('button', { type: 'button', class: 'btn-quiet', title: `Save ${name}, the stand-in file for ${LANGS[lang].name}. Its first lines show how to use it.`, 'aria-label': `Download ${name}: the stand-in file for ${LANGS[lang].name}` }, `Download ${name}`);
    b.addEventListener('click', () => save(name, S.helperText(lang, way)));
    acts.append(b);
  }
  const box = el('div', { class: 'byhand' }, el('h3', {}, 'Lines that need you'), acts.children.length ? el('p', {}, 'The stand-in file takes the old parameters and gives the old answer. Put it in the project and hand it your call:') : null, acts.children.length ? acts : null);
  const asks = S.byHand(way, hand);
  if (!asks.length && !acts.children.length) return null;   // row 7307: a heading with nothing under it
  for (const h of asks) box.append(el('p', {}, `${acts.children.length ? 'Without that file, the' : 'The'} new request to ${h.name}:`), el('pre', { class: 'patch letter' }, h.request), table('Old parameter', 'New', h.params), table('Old field', `In the answer of ${h.name}`, h.answer));
  return box;
}

/** The finished change for one way. r: makePatch's answer. */
export function changeView(S, r, way) {
  const box = el('div', {});
  for (const c of r.changed) {
    const d = el('div', { class: 'change' }, el('p', {}, el('strong', {}, c.path), ` (${c.name || LANGS[c.lang].name})`));
    for (const x of c.rows) d.append(el('pre', { class: 'old', title: `Line ${x.line} before` }, x.before), el('pre', { class: 'new', title: `Line ${x.line} after` }, x.after));
    box.append(d);
  }
  if (r.diff) box.append(patchBlock(r.diff, 'fix.patch', r.added.length ? `The change with its new file${r.added.length > 1 ? 's' : ''}, ready for git:` : 'The change, ready for git:'));
  if (r.draftDiff) box.append(patchBlock(r.draftDiff, 'fix-draft.patch', S.draftLead || 'Go and C#: written to the same descriptions, not compiled by us. Build before you use it:'));
  const hand = handView(S, r, way);
  const own = el('ul', { class: 'settings' });
  for (const [n, t] of S.settings(way, r)) own.append(el('li', {}, el('code', {}, n), ` ${t}`));
  const setting = own.children.length ? [el('h3', {}, `Settings for ${S.wayName(way, r)}`), own] : [];
  if (!r.changed.length) {
    if (hand) box.append(hand);
    box.append(...setting);
    return box;
  }
  const ol = el('ol');
  for (const s of S.steps(way, r)) ol.append(el('li', {}, s));
  box.append(el('h3', {}, 'Put it in'), ol, ...setting);
  if (r.notes.length) {
    const n = el('ul');
    for (const x of r.notes) n.append(el('li', {}, el('strong', {}, `${x.path}, line ${x.line}: `), x.note));
    box.append(el('h3', {}, 'Look at these lines yourself'), n);
  }
  if (hand) box.append(hand);
  return box;
}

/** The questions of a page: which way out fits. onPick(way, name): name is the question that was answered. */
export function wayPicker(S, way, r, onPick, { paid = false } = {}) {
  const box = el('div', {});
  let now = way;
  for (const q of S.questions(way, r, { paid })) {
    const fs = el('fieldset', { class: 'way' }, el('legend', {}, q.legend));
    for (const [v, t] of q.options) {
      const i = el('input', { type: 'radio', name: q.name, value: v, checked: v === q.value, title: t });
      i.addEventListener('change', () => { now = q.pick(v, now); onPick(now, q.name); });
      fs.append(el('label', { title: `Write the change for this: ${t}` }, i, ` ${t}`));
    }
    box.append(fs);
  }
  return box;
}

export function summary(S, r) {
  const hand = r.places.filter((p) => p.state === 'hand').length;
  const files = new Set(r.places.map((p) => p.path)).size;
  return `${many(r.places.length, 'line')} in ${many(files, 'file')} ${r.places.length === 1 ? 'uses' : 'use'} ${(r.open && S.whatOpen) || S.what}. ${hand === r.places.length ? `${hand === 1 ? 'It needs' : 'They need'} you.` : hand ? `The change is written for ${r.places.length - hand}, ${many(hand, 'needs', 'need')} you.` : 'The change is written.'}`;
}
