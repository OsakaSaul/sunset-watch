// /signin asks for a link by email; /signin#<token> shows one button that uses the link (same reason as confirm.js).
import { boot, callApi, clearError, showError } from './lib/api.js';
export function init(doc, win) {
  const token = ((win.location && win.location.hash) || '').replace(/^#/, '');
  const linkSection = doc.getElementById('signin-link');
  const askSection = doc.getElementById('signin-ask');
  const result = doc.getElementById('signin-result');
  const say = (text, isError) => {
    const p = doc.createElement('p');
    if (isError) { p.className = 'error'; p.setAttribute('role', 'alert'); }
    p.textContent = text;
    result.replaceChildren(p);
    result.focus();
  };
  if (token) {
    linkSection.hidden = false;
    askSection.hidden = true;
    const btn = doc.getElementById('signin-btn');
    btn.addEventListener('click', async () => {
      btn.setAttribute('disabled', '');
      const res = await callApi(win, 'POST', '/api/session', { token });
      if (res.status !== 0 && win.history && win.history.replaceState) win.history.replaceState(null, '', win.location.pathname);
      if (!res.ok) {
        btn.removeAttribute('disabled');
        if (res.status !== 0) {
          linkSection.hidden = true;
          askSection.hidden = false;
        }
        say(res.error, true);
        return;
      }
      win.location.assign('/manage');
    });
    return;
  }
  const form = doc.getElementById('signin-form');
  const email = doc.getElementById('signin-email');
  const err = doc.getElementById('signin-error');
  const btn = doc.getElementById('signin-ask-btn');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(err);
    const address = email.value.trim();
    if (!address || !address.includes('@')) { showError(err, 'Enter a valid email address, for example name@example.com.'); email.focus(); return; }
    btn.setAttribute('disabled', '');
    const res = await callApi(win, 'POST', '/api/signin', { email: address });
    btn.removeAttribute('disabled');
    if (!res.ok) {
      if (res.status === 400) { showError(err, res.error); email.focus(); } else say(res.error, true);
      return;
    }
    say(res.data.message, false);
  });
}
boot(init);
