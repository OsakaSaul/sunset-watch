// Row 7292, shared since row 7307: the drawing parts of the pages that write a finished change.
import { blobUrl } from '/scan/repo.js';

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? '' : v);
  for (const k of kids) if (k !== null && k !== undefined) n.append(k);
  return n;
}
export const track = (name, props) => { try { if (window.scriptsoldTrack) window.scriptsoldTrack(name, props); } catch { /* counting never stops the page */ } };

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

export const patchBlock = (text, file, lead) => el('div', {}, el('p', {}, lead),
  el('div', { class: 'acts' }, copyButton(() => text, 'Copy the patch', 'the whole change as text, for git apply'),
    (() => { const b = el('button', { type: 'button', class: 'btn-quiet', title: `Save the change as ${file}`, 'aria-label': `Download: save the change as ${file}` }, 'Download'); b.addEventListener('click', () => { save(file, text); track('fix_copied', { what: 'download' }); }); return b; })()),
  el('pre', { class: 'patch', tabindex: '0', 'aria-label': `The patch, ${file}` }, text));
