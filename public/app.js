// The home page: filter the list, run the paste check, send the choices with an email address.
// The paste box is read only inside paste.js. This file never touches its value.
import { analysePage } from './paste.js';
import { boot, callApi, clearError, loadJson, showError } from './lib/api.js';
export function init(doc, win) {
  const boxes = [...doc.querySelectorAll('input[data-service]')];
  const items = [...doc.querySelectorAll('li[data-id]')];
  const count = doc.getElementById('selected-count');
  const chosen = () => boxes.filter((b) => b.checked).map((b) => b.getAttribute('data-service'));
  const updateCount = () => {
    const n = chosen().length;
    count.textContent = `${n} ${n === 1 ? 'service' : 'services'} chosen`;
  };
  for (const b of boxes) b.addEventListener('change', updateCount);
  // search
  const search = doc.getElementById('search');
  const none = doc.getElementById('no-match');
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const li of items) {
      const hit = !q || li.getAttribute('data-name').includes(q) || li.getAttribute('data-id').includes(q);
      li.hidden = !hit;
      if (hit) shown += 1;
    }
    none.hidden = shown > 0;
  });
  // a link from a service page: /#watch=<id>
  const m = /^#watch=([a-z0-9-]+)$/.exec((win.location && win.location.hash) || '');
  if (m) {
    const box = boxes.find((b) => b.getAttribute('data-service') === m[1]);
    if (box) box.checked = true;
    updateCount();
  }
  // paste check
  const pasteResult = doc.getElementById('paste-result');
  doc.getElementById('paste-run').addEventListener('click', async () => {
    pasteResult.replaceChildren();
    let registry;
    try {
      registry = await loadJson(win, '/registry.json');
    } catch {
      const p = doc.createElement('p');
      p.className = 'error';
      p.setAttribute('role', 'alert');
      p.textContent = 'The list of services could not be loaded, so your code was not checked. Reload the page and try again.';
      pasteResult.append(p);
      pasteResult.focus();
      return;
    }
    const { kind, matches } = analysePage(doc, registry);
    const head = doc.createElement('p');
    if (!matches.length) {
      head.textContent = 'No watched service was found. Only listed services are watched, so this does not mean your code is safe.';
      pasteResult.append(head);
    } else {
      head.textContent = `Found ${matches.length} watched ${matches.length === 1 ? 'service' : 'services'} (${kind}). They are ticked below. You can untick any of them or tick others by hand.`;
      const ul = doc.createElement('ul');
      ul.className = 'plain';
      for (const hit of matches) {
        const li = doc.createElement('li');
        li.textContent = `${hit.name}: ${hit.reasons.join('; ')}`;
        ul.append(li);
        const box = boxes.find((b) => b.getAttribute('data-service') === hit.id);
        if (box) box.checked = true;
      }
      pasteResult.append(head, ul);
      updateCount();
    }
    pasteResult.focus();
  });
  // subscribe
  const form = doc.getElementById('watch-form');
  const email = doc.getElementById('email');
  const emailError = doc.getElementById('email-error');
  const result = doc.getElementById('result');
  const subscribeBtn = doc.getElementById('subscribe-btn');
  const say = (target, text, isError) => {
    const p = doc.createElement('p');
    if (isError) { p.className = 'error'; p.setAttribute('role', 'alert'); }
    p.textContent = text;
    target.replaceChildren(p);
    target.focus();
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(emailError);
    result.replaceChildren();
    const ids = chosen();
    if (!ids.length) { say(result, 'Choose at least one service to watch, from the list above.', true); return; }
    const address = email.value.trim();
    if (!address || !address.includes('@')) { showError(emailError, 'Enter a valid email address, for example name@example.com.'); email.focus(); return; }
    subscribeBtn.setAttribute('disabled', '');
    const res = await callApi(win, 'POST', '/api/subscribe', { email: address, services: ids });
    subscribeBtn.removeAttribute('disabled');
    if (!res.ok) {
      if (res.status === 400 && /email/i.test(res.error)) { showError(emailError, res.error); email.focus(); } else say(result, res.error, true);
      return;
    }
    say(result, res.data.message, false);
  });
  // request a service
  const rform = doc.getElementById('request-form');
  const nameEl = doc.getElementById('req-name');
  const urlEl = doc.getElementById('req-url');
  const nameErr = doc.getElementById('req-name-error');
  const urlErr = doc.getElementById('req-url-error');
  const rresult = doc.getElementById('request-result');
  rform.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(nameErr);
    clearError(urlErr);
    rresult.replaceChildren();
    const body = { name: nameEl.value.trim() };
    if (urlEl.value.trim()) body.url = urlEl.value.trim();
    const res = await callApi(win, 'POST', '/api/requests', body);
    if (!res.ok) {
      if (/address/i.test(res.error) && !/name of the service/i.test(res.error)) { showError(urlErr, res.error); urlEl.focus(); } else { showError(nameErr, res.error); nameEl.focus(); }
      return;
    }
    say(rresult, 'Thank you. The request was saved. Only the name and address you typed were stored.', false);
    nameEl.value = '';
    urlEl.value = '';
  });
}
boot(init);
