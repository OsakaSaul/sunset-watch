// /confirm#<token>. The token is in the address fragment, which a browser never sends to a server, and nothing uses it
// until the button is pressed, so a mail scanner that opens the link cannot use it up. The fragment is cleared after use.
import { boot, callApi } from './lib/api.js';
export function init(doc, win) {
  const token = ((win.location && win.location.hash) || '').replace(/^#/, '');
  const btn = doc.getElementById('confirm-btn');
  const intro = doc.getElementById('confirm-intro');
  const missing = doc.getElementById('confirm-missing');
  const result = doc.getElementById('confirm-result');
  const after = doc.getElementById('confirm-after');
  if (!token) {
    intro.hidden = true;
    missing.hidden = false;
    return;
  }
  btn.hidden = false;
  const say = (text, isError) => {
    const p = doc.createElement('p');
    if (isError) { p.className = 'error'; p.setAttribute('role', 'alert'); }
    p.textContent = text;
    result.replaceChildren(p);
    result.focus();
  };
  btn.addEventListener('click', async () => {
    btn.setAttribute('disabled', '');
    const res = await callApi(win, 'POST', '/api/confirm', { token });
    if (res.status !== 0 && win.history && win.history.replaceState) win.history.replaceState(null, '', win.location.pathname);
    if (!res.ok) {
      btn.removeAttribute('disabled');
      if (res.status === 0) { say(res.error, true); return; }
      btn.hidden = true;
      say(res.error, true);
      missing.hidden = false;
      return;
    }
    btn.hidden = true;
    intro.hidden = true;
    const n = (res.data.watches || []).length;
    say(`You are confirmed. Sunset Watch will email you when ${n === 1 ? 'the service you chose changes' : `any of the ${n} services you chose changes`}.`, false);
    after.hidden = false;
  });
}
boot(init);
