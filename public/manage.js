// /manage: the same table as the home page, ticks = your list, each tick saved at once. Also: what was sent, delete.
// /manage#signin=<token> (the link in a sign-in email) shows one Sign in button first: the token is in the fragment, which
// a browser never sends to a server, and nothing uses it until the button is pressed, so a mail scanner cannot.
// /manage#welcome is where a confirmation lands. Text from the server is put on the page with textContent only.
import { boot, callApi, loadJson } from './lib/api.js';
import { initHeader } from './lib/header.js';
import { showMore } from './lib/more.js';
export const TOKEN_RE = /^#signin=(\d+\.[A-Za-z0-9_-]{43})$/;
export function init(doc, win) {
  const $ = (id) => doc.getElementById(id);
  const loading = $('manage-loading');
  const linkSec = $('manage-link');
  const out = $('manage-signedout');
  const inn = $('manage-signedin');
  const result = $('manage-result');
  const err = $('manage-error');
  const boxes = [...doc.querySelectorAll('input[data-service]')];
  const rows = [...doc.querySelectorAll('tr[data-id]')];
  const hash = (win.location && win.location.hash) || '';
  const clearHash = () => { if (win.history && win.history.replaceState) win.history.replaceState(null, '', win.location.pathname); };
  const say = (text, isError) => {
    const p = doc.createElement('span');
    if (isError) { p.className = 'error'; p.setAttribute('role', 'alert'); }
    p.textContent = text;
    result.replaceChildren(p);
  };
  const signedOut = () => { loading.hidden = true; linkSec.hidden = true; inn.hidden = true; out.hidden = false; };
  const header = initHeader(doc, win, { onSignOut: signedOut });
  const count = $('watch-count');
  const updateCount = () => { const n = boxes.filter((b) => b.checked).length; count.textContent = `You watch ${n} ${n === 1 ? 'API' : 'APIs'}.`; };
  function renderSent(sent) {
    const ul = $('sent-list');
    ul.replaceChildren();
    for (const s of sent) for (const item of s.items) {
      const li = doc.createElement('li');
      li.textContent = `${String(s.sent_at).slice(0, 10)}: ${item.service}. ${item.change}`;
      ul.append(li);
    }
    $('sent-empty').hidden = ul.childNodes.length > 0;
  }
  // Row 6006: one webhook (or Slack incoming webhook) per account
  const whErr = $('wh-error');
  const whShow = (text) => { whErr.textContent = text; whErr.hidden = !text; };
  function renderWebhook(w) {
    $('wh-url').value = w ? w.url : '';
    $('wh-test').hidden = !w;
    $('wh-remove').hidden = !w;
    $('wh-secret-row').hidden = !w;
    $('wh-secret').textContent = w ? w.signing_secret : '';
    let state = 'No webhook: alerts come by email only.';
    if (w && w.paused) state = `Paused on ${String(w.paused_at).slice(0, 10)} after ${w.failures} failed deliveries in a row (${w.last_error}). Save the address again to turn it back on.`;
    else if (w && w.last_at) state = `${w.slack ? 'Slack' : 'Webhook'} on. Last delivery ${String(w.last_at).slice(0, 10)}: ${w.last_error ? w.last_error : `HTTP ${w.last_status}`}.`;
    else if (w) state = `${w.slack ? 'Slack' : 'Webhook'} on. Nothing delivered yet.`;
    $('wh-state').textContent = state;
  }
  $('wh-save').addEventListener('click', async () => {
    whShow('');
    const res = await callApi(win, 'POST', '/api/webhook', { url: $('wh-url').value.trim() || null });
    if (!res.ok) { whShow(res.error); return; }
    renderWebhook(res.data.webhook);
    say(res.data.webhook ? 'Saved: the webhook is on.' : 'Saved: no webhook.');
  });
  $('wh-remove').addEventListener('click', async () => {
    whShow('');
    const res = await callApi(win, 'POST', '/api/webhook', { url: null });
    if (!res.ok) { whShow(res.error); return; }
    renderWebhook(null);
    say('Removed: alerts come by email only.');
  });
  $('wh-test').addEventListener('click', async () => {
    whShow('');
    const res = await callApi(win, 'POST', '/api/webhook/test', {});
    if (!res.ok) { whShow(res.error); return; }
    if (res.data.ok) say(`Test sent: the address answered HTTP ${res.data.status}.`);
    else whShow(`The test did not go through: ${res.data.error}.`);
  });
  async function load() {
    const res = await callApi(win, 'GET', '/api/me');
    loading.hidden = true;
    if (!res.ok) { signedOut(); return; }
    linkSec.hidden = true;
    out.hidden = true;
    $('manage-email').textContent = res.data.email;
    const watching = new Set(res.data.watches.map((w) => w.id));
    for (const b of boxes) b.checked = watching.has(b.getAttribute('data-service'));
    updateCount();
    // Row 5992: a watched AI model retirement has no row in the table: list it under the count, with a way to stop.
    let extra = res.data.watches.filter((w) => !boxes.some((b) => b.getAttribute('data-service') === w.id));
    if (extra.length) {
      const ul = doc.createElement('ul');
      const draw = () => ul.replaceChildren(...extra.map((w) => {
        const li = doc.createElement('li');
        li.append(`Also watching: ${w.name}${w.date ? ` (${w.date})` : ''} `);
        const stop = doc.createElement('button');
        stop.setAttribute('type', 'button');
        stop.className = 'btn-quiet';
        stop.setAttribute('title', `Stop the emails about ${w.name}`);
        stop.textContent = 'Stop watching';
        stop.addEventListener('click', async () => {
          const r = await callApi(win, 'POST', '/api/watch', { remove: [w.id] });
          if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
          extra = extra.filter((x) => x.id !== w.id);
          draw();
          say('Saved: removed.');
        });
        li.append(stop);
        return li;
      }));
      draw();
      (count.parentNode || inn).append(ul);
    }
    renderSent(res.data.sent);
    renderWebhook(res.data.webhook || null);
    inn.hidden = false;
    if (hash === '#welcome') { $('manage-welcome').hidden = false; clearHash(); }
  }
  // each tick is saved at once; a failed save puts the tick back and says why
  for (const b of boxes) {
    b.addEventListener('change', async () => {
      err.hidden = true;
      const id = b.getAttribute('data-service');
      const res = await callApi(win, 'POST', '/api/watch', b.checked ? { add: [id] } : { remove: [id] });
      if (!res.ok) { b.checked = !b.checked; err.textContent = res.error; err.hidden = false; return; }
      updateCount();
      say(b.checked ? 'Saved: added.' : 'Saved: removed.');
    });
  }
  const filter = $('mq');
  filter.addEventListener('input', () => {
    const t = filter.value.trim().toLowerCase();
    for (const tr of rows) tr.hidden = Boolean(t) && !(tr.getAttribute('data-name').includes(t) || tr.getAttribute('data-id').includes(t));
  });
  let registry = null;
  for (const b of doc.querySelectorAll('button[data-more]')) {
    b.addEventListener('click', async () => {
      try {
        registry ||= await loadJson(win, '/registry.json');
        const api = registry.apis.find((x) => x.id === b.getAttribute('data-more'));
        if (api) showMore(doc, api, registry.foxapis_key_url);
      } catch { win.location.assign(`/service/${b.getAttribute('data-more')}/`); }
    });
  }
  $('delete-btn').addEventListener('click', async () => {
    if (!$('delete-ok').checked) { err.textContent = 'Tick the box to confirm that you want to delete your account.'; err.hidden = false; return; }
    const res = await callApi(win, 'DELETE', '/api/me', { confirm: true });
    if (!res.ok) { err.textContent = res.error; err.hidden = false; return; }
    inn.hidden = true;
    out.hidden = true;
    say('Your account and everything stored with it were deleted.');
    header.refresh();
  });
  // first: a sign-in link, or the list
  const m = TOKEN_RE.exec(hash);
  if (m) {
    loading.hidden = true;
    linkSec.hidden = false;
    const btn = $('signin-btn');
    btn.addEventListener('click', async () => {
      btn.setAttribute('disabled', '');
      const res = await callApi(win, 'POST', '/api/session', { token: m[1] });
      btn.removeAttribute('disabled');
      if (res.status !== 0) clearHash();
      if (!res.ok) {
        if (res.status !== 0) { linkSec.hidden = true; out.hidden = false; }
        say(res.error, true);
        return;
      }
      await header.refresh();
      await load();
    });
  } else {
    load();
  }
  return { header };
}
boot(init);
