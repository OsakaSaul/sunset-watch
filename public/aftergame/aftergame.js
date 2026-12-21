// Row 6095: the Aftergame search. Reads /aftergame/games.json once and matches the typed words against the game names.
// Nothing is sent anywhere: the search runs in the page.
import { loadJson } from '/scan/lib/api.js';
const $ = (id) => document.getElementById(id);
const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
let index = null;
async function load() {
  if (index) return index;
  try { index = await loadJson(window, '/aftergame/games.json'); } catch { index = []; }
  return index;
}
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}
function score(g, q) {
  const n = words(g.n).join(' ');
  const qq = q.join(' ');
  if (n === qq) return 3;
  if (n.startsWith(qq)) return 2;
  return q.every((w) => n.includes(w)) ? 1 : 0;
}
async function search(text) {
  const out = $('ag-results');
  out.textContent = '';
  const q = words(text);
  if (!q.length) return;
  const all = await load();
  const hits = all.map((g) => [score(g, q), g]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n)).slice(0, 8).map(([, g]) => g);
  try { window.scriptsoldTrack && window.scriptsoldTrack('try_box_result', { outcome: hits.length ? 'found' : 'none', shown: hits.length }); } catch {}
  if (!hits.length) {
    out.append(el('p', {}, `We hold no shutdown record for "${text.trim().slice(0, 80)}". That is not proof it is running: we list only shutdowns a source confirms.`));
    const p = el('p', {});
    p.append(el('a', { href: '#watch', title: 'Get an email if its publisher announces a shutdown' }, 'Watch it instead'), ' and we will email you if its publisher announces a shutdown.');
    out.append(p);
    $('ag-wname').value = text.trim().slice(0, 80);
    return;
  }
  for (const g of hits) {
    const box = el('div', { class: `hit ${g.st === 'announced' ? 'announced' : 'down'}` });
    box.append(el('b', {}, g.n), el('br'), document.createTextNode(`${g.l}.${g.p ? ` Published by ${g.p}.` : ''} `));
    if (g.page) box.append(el('a', { href: `/aftergame/${g.s}`, title: `Every fact we hold about ${g.n}, with sources` }, 'Every fact, with sources'));
    else box.append(el('a', { href: g.src, rel: 'noopener nofollow', title: 'The source for this shutdown' }, 'Source'));
    if (g.st === 'announced') box.append(' · ', el('a', { href: `/projects/?watch_game=${encodeURIComponent(g.s)}`, title: 'One email when the closing date is near or changes' }, 'Warn me before the servers close'));
    out.append(box);
  }
}
$('ag-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('ag-q').value;
  history.replaceState(null, '', v.trim() ? `?q=${encodeURIComponent(v.trim())}` : location.pathname);
  search(v);
});
const first = new URLSearchParams(location.search).get('q');
if (first) { $('ag-q').value = first; search(first); }
