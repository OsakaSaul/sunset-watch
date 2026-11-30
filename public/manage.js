// /manage: the list, add and remove, what was sent, sign out, delete the account. All text from the server is put on
// the page with textContent, never as HTML.
import { boot, callApi, clearError, loadJson, showError } from './lib/api.js';
export function init(doc, win) {
  const $ = (id) => doc.getElementById(id);
  const loading = $('manage-loading');
  const out = $('manage-signedout');
  const inn = $('manage-signedin');
  const result = $('manage-result');
  const err = $('manage-error');
  let services = [];
  const say = (text, isError) => {
    const p = doc.createElement('p');
    if (isError) { p.className = 'error'; p.setAttribute('role', 'alert'); }
    p.textContent = text;
    result.replaceChildren(p);
    result.focus();
  };
  const word = (s) => (s.status === 'ended' ? `ended ${s.date}` : s.status === 'scheduled' ? `ends ${s.date}` : 'moved, no end date published');
  function renderWatches(watches) {
    const ul = $('watch-list');
    ul.replaceChildren();
    for (const w of watches) {
      const li = doc.createElement('li');
      const span = doc.createElement('span');
      span.textContent = `${w.name} (${word(w)}) `;
      const b = doc.createElement('button');
      b.setAttribute('type', 'button');
      b.setAttribute('title', `Stop watching ${w.name}`);
      b.setAttribute('aria-label', `Stop watching ${w.name}`);
      b.setAttribute('data-remove', w.id);
      b.textContent = 'Stop watching';
      b.addEventListener('click', async () => {
        clearError(err);
        const res = await callApi(win, 'POST', '/api/watch', { remove: [w.id] });
        if (!res.ok) { showError(err, res.error); return; }
        renderWatches(res.data.watches);
        say(`You no longer watch ${w.name}.`, false);
      });
      li.append(span, b);
      ul.append(li);
    }
    $('watch-empty').hidden = watches.length > 0;
    const watching = new Set(watches.map((w) => w.id));
    const sel = $('add-select');
    sel.replaceChildren();
    for (const s of services.filter((x) => !watching.has(x.id))) {
      const o = doc.createElement('option');
      o.setAttribute('value', s.id);
      o.textContent = s.name;
      sel.append(o);
    }
  }
  function renderSent(sent) {
    const ul = $('sent-list');
    ul.replaceChildren();
    for (const s of sent) {
      for (const item of s.items) {
        const li = doc.createElement('li');
        li.textContent = `${String(s.sent_at).slice(0, 10)}: ${item.service}. ${item.change}`;
        ul.append(li);
      }
    }
    $('sent-empty').hidden = ul.childNodes.length > 0;
  }
  (async () => {
    const res = await callApi(win, 'GET', '/api/me');
    loading.hidden = true;
    if (!res.ok) {
      out.hidden = false;
      return;
    }
    try { services = (await loadJson(win, '/registry.json')).apis; } catch { services = []; }
    $('manage-email').textContent = res.data.email;
    inn.hidden = false;
    renderWatches(res.data.watches);
    renderSent(res.data.sent);
  })();
  $('add-btn').addEventListener('click', async () => {
    clearError(err);
    const id = $('add-select').value;
    if (!id) { showError(err, 'There is nothing left to add. You already watch every listed service.'); return; }
    const res = await callApi(win, 'POST', '/api/watch', { add: [id] });
    if (!res.ok) { showError(err, res.error); return; }
    renderWatches(res.data.watches);
    say('Added to your list.', false);
  });
  $('logout-btn').addEventListener('click', async () => {
    await callApi(win, 'POST', '/api/logout', {});
    inn.hidden = true;
    out.hidden = false;
    say('You are signed out on this device.', false);
  });
  $('delete-btn').addEventListener('click', async () => {
    if (!$('delete-ok').checked) { showError(err, 'Tick the box to confirm that you want to delete your account.'); return; }
    const res = await callApi(win, 'DELETE', '/api/me', { confirm: true });
    if (!res.ok) { showError(err, res.error); return; }
    inn.hidden = true;
    out.hidden = true;
    say('Your account and everything stored with it were deleted.', false);
  });
}
boot(init);
