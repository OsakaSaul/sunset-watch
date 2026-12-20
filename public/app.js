// The home page: one table of every API. Typing filters it, pasting code ticks the APIs the code calls, "More" opens
// the details, and ticking shows a bar that signs you up for exactly those (or adds them to your list when signed in).
// The search-or-paste field is read only inside paste.js. This file never touches its value.
import { analyseField, clearField, fieldMode, fitField, onFieldInput, searchTerm } from './paste.js';
import { boot, callApi, clearError, loadJson, showError } from './lib/api.js';
import { initHeader } from './lib/header.js';
import { showMore } from './lib/more.js';
export function init(doc, win) {
  const $ = (id) => doc.getElementById(id);
  const boxes = [...doc.querySelectorAll('input[data-service]')];
  const rows = [...doc.querySelectorAll('tr[data-id]')];
  // Row 5992: a "Watch this" link for an id the table does not list (an AI model retirement) is chosen here.
  const extra = new Set();
  const chosen = () => [...boxes.filter((b) => b.checked).map((b) => b.getAttribute('data-service')), ...extra];
  const header = initHeader(doc, win, { services: chosen });
  let signedIn = false;
  header.whoami.then((email) => { signedIn = Boolean(email); updateBar(); });
  let registry = null;
  const reg = async () => (registry ||= await loadJson(win, '/registry.json'));
  // ---- ticking ----
  const bar = $('pick-bar');
  const count = $('selected-count');
  const go = $('pick-go');
  function updateBar() {
    const n = chosen().length;
    count.textContent = `${n} chosen`;
    bar.hidden = n === 0;
    const text = signedIn ? 'Add to my list' : 'Sign up to watch these';
    go.textContent = text;
    go.setAttribute('aria-label', `${text}: get an email when one of the chosen APIs changes`);
  }
  for (const b of boxes) b.addEventListener('change', updateBar);
  $('pick-clear').addEventListener('click', () => { for (const b of boxes) b.checked = false; extra.clear(); updateBar(); });
  go.addEventListener('click', async () => {
    const ids = chosen();
    if (!ids.length) return;
    if (!signedIn) { header.openSignup(`${ids.length} ${ids.length === 1 ? 'API is' : 'APIs are'} chosen. We email you a link; they are watched once you open it.`); return; }
    const res = await callApi(win, 'POST', '/api/watch', { add: ids });
    say(res.ok ? `Added ${ids.length} to your list.` : res.error, !res.ok);
  });
  const m = /^#watch=([a-z0-9-]+)$/.exec((win.location && win.location.hash) || '');
  if (m) { const box = boxes.find((b) => b.getAttribute('data-service') === m[1]); if (box) box.checked = true; else extra.add(m[1]); updateBar(); }
  // ---- search or paste ----
  const result = $('q-result');
  const none = $('no-match');
  const clear = $('q-clear');
  const pkgNote = $('pkg-note');
  const say = (text, isError) => {
    result.replaceChildren();
    if (!text) return;
    const span = doc.createElement('span');
    if (isError) { span.className = 'error'; span.setAttribute('role', 'alert'); }
    span.textContent = text;
    result.append(span);
  };
  const showRows = (keep) => {
    let shown = 0;
    for (const tr of rows) { const on = keep(tr); tr.hidden = !on; if (on) shown += 1; }
    none.hidden = shown > 0;
    return shown;
  };
  const markHits = (ids) => { for (const tr of rows) tr.classList[ids.has(tr.getAttribute('data-id')) ? 'add' : 'remove']('hit'); };
  async function tickMatches(found, kind) {
    const ids = new Set(found.map((x) => x.id));
    for (const b of boxes) if (ids.has(b.getAttribute('data-service'))) b.checked = true;
    markHits(ids);
    showRows((tr) => ids.has(tr.getAttribute('data-id')));
    pkgNote.hidden = !(kind === 'package.json' || kind === 'requirements.txt');
    say(`Found ${found.length} watched ${found.length === 1 ? 'API' : 'APIs'}, ticked: ${found.map((x) => `${x.name} (${x.reasons[0]})`).join('; ')}. Untick any you do not use.`);
    updateBar();
  }
  async function onInput() {
    const mode = fieldMode(doc);
    fitField(doc, mode);
    clear.hidden = mode === 'empty';
    pkgNote.hidden = true;
    markHits(new Set());
    if (mode === 'empty') { showRows(() => true); say(''); return; }
    if (mode === 'search') {
      const term = searchTerm(doc);
      const shown = showRows((tr) => tr.getAttribute('data-name').includes(term) || tr.getAttribute('data-id').includes(term));
      say('');
      if (shown) return;
      // a package name or an install command is a search with no name match: try it as code
    }
    let r;
    try { r = await reg(); } catch { say('The list of APIs could not be loaded, so the text was not checked. Reload the page and try again.', true); return; }
    const { kind, matches } = analyseField(doc, r);
    if (matches.length) { await tickMatches(matches, kind); return; }
    if (mode === 'search') { showRows(() => false); say(''); return; } // "No API in the list matches" is shown
    showRows(() => true);
    none.hidden = true;
    say('No watched API was found. Only listed APIs are watched, so this does not mean your code is safe.');
  }
  onFieldInput(doc, onInput);
  clear.addEventListener('click', () => { clearField(doc); onInput(); });
  // ---- More ----
  for (const b of doc.querySelectorAll('button[data-more]')) {
    b.addEventListener('click', async () => {
      try {
        const r = await reg();
        const api = r.apis.find((x) => x.id === b.getAttribute('data-more'));
        if (api) showMore(doc, api, r.foxapis_key_url);
      } catch { win.location.assign(`/service/${b.getAttribute('data-more')}/`); }
    });
  }
  // ---- missing an API? ----
  const rform = $('request-form');
  const nameEl = $('req-name');
  const urlEl = $('req-url');
  const nameErr = $('req-name-error');
  const urlErr = $('req-url-error');
  const rresult = $('request-result');
  rform.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(nameErr);
    clearError(urlErr);
    rresult.textContent = '';
    const body = { name: nameEl.value.trim() };
    if (urlEl.value.trim()) body.url = urlEl.value.trim();
    const res = await callApi(win, 'POST', '/api/requests', body);
    if (!res.ok) {
      if (/address/i.test(res.error) && !/name of the service/i.test(res.error)) { showError(urlErr, res.error); urlEl.focus(); } else { showError(nameErr, res.error); nameEl.focus(); }
      return;
    }
    rresult.textContent = 'Thank you. Saved: only the name and address you typed.';
    nameEl.value = '';
    urlEl.value = '';
  });
  return { header };
}
boot(init);
