// /signin: the form behind the header's links when scripts are off, and the landing place of older sign-in links
// (/signin#<token>), which are sent on to /manage, where the one Sign in button now lives.
import { boot, callApi, clearError, showError } from './lib/api.js';
import { initHeader } from './lib/header.js';
import { cameFrom } from './scan/lib/came-from.js';   // row 6617: where the visitor came from, kept with a new account
export function init(doc, win) {
  const hash = ((win.location && win.location.hash) || '').replace(/^#/, '');
  if (/^\d+\.[A-Za-z0-9_-]{43}$/.test(hash)) { win.location.replace(`/manage#signin=${hash}`); return; }
  initHeader(doc, win);
  const form = doc.getElementById('page-signin-form');
  const email = doc.getElementById('page-signin-email');
  const err = doc.getElementById('page-signin-error');
  const btn = doc.getElementById('page-signin-btn');
  const result = doc.getElementById('page-signin-result');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(err);
    const address = email.value.trim();
    if (!address || !address.includes('@')) { showError(err, 'Enter a valid email address, for example name@example.com.'); email.focus(); return; }
    btn.setAttribute('disabled', '');
    const source = cameFrom(win);
    const res = await callApi(win, 'POST', '/api/signin', Object.keys(source).length ? { email: address, source } : { email: address });
    btn.removeAttribute('disabled');
    if (!res.ok) {
      if (res.status === 400) { showError(err, res.error); email.focus(); } else { result.textContent = res.error; result.focus(); }
      return;
    }
    result.textContent = res.data.message;
    result.focus();
  });
}
boot(init);
