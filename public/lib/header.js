// The header of every page: "Sign in" and "Sign up" open small dialogs that send a link by email (no passwords);
// when signed in, the header shows the address and "Sign out" instead. Without scripts, both links go to /signin.
import { callApi, clearError, showError } from './api.js';
import { cameFrom, carry } from '../scan/lib/came-from.js';   // row 6617
export function openDialog(doc, id) {
  const d = doc.getElementById(id);
  if (!d) return null;
  if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else d.setAttribute('open', '');
  return d;
}
export function closeDialog(doc, id) {
  const d = doc.getElementById(id);
  if (!d) return;
  if (typeof d.close === 'function') d.close(); else d.removeAttribute('open');
}
// options.services(): the ids ticked on the page, sent with a sign-up (none on most pages).
// Returns { whoami: Promise<string|null>, refresh(), openSignup(note?) }.
export function initHeader(doc, win, options = {}) {
  const services = options.services || (() => []);
  const $ = (id) => doc.getElementById(id);
  const out = $('acct-out');
  const inn = $('acct-in');
  const emailLink = $('acct-email');
  for (const b of doc.querySelectorAll('button[data-close]')) b.addEventListener('click', () => closeDialog(doc, b.getAttribute('data-close')));
  function wire(kind, path, body) {
    const form = $(`${kind}-form`);
    if (!form) return;
    const email = $(`${kind}-email`);
    const err = $(`${kind}-error`);
    const result = $(`${kind}-result`);
    const send = $(`${kind}-send`);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError(err);
      result.textContent = '';
      const address = email.value.trim();
      if (!address || !address.includes('@')) { showError(err, 'Enter a valid email address, for example name@example.com.'); email.focus(); return; }
      send.setAttribute('disabled', '');
      const res = await callApi(win, 'POST', path, body(address));
      send.removeAttribute('disabled');
      if (!res.ok) {
        if (res.status === 400 && /email/i.test(res.error)) { showError(err, res.error); email.focus(); } else { result.textContent = res.error; result.focus(); }
        return;
      }
      result.textContent = res.data.message;
      result.focus();
    });
  }
  // Row 6617: where the visitor came from rides with a sign-up or sign-in (kept only on a new account), and sign-up links carry it.
  const src = () => { const s = cameFrom(win); return Object.keys(s).length ? { source: s } : {}; };
  carry(doc, win);
  wire('signup', '/api/subscribe', (email) => ({ email, services: services(), ...src() }));
  wire('signin', '/api/signin', (email) => ({ email, ...src() }));
  const opener = (id, dialogId, before) => {
    const a = $(id);
    if (!a) return;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (before) before();
      openDialog(doc, dialogId);
      const field = $(`${dialogId.replace('dlg-', '')}-email`);
      if (field) field.focus();
    });
  };
  const intro = $('signup-intro');
  const defaultIntro = intro ? intro.textContent : '';
  function openSignup(note) {
    if (intro) intro.textContent = note || defaultIntro;
    const r = $('signup-result');
    if (r) r.textContent = '';
    openDialog(doc, 'dlg-signup');
    const f = $('signup-email');
    if (f) f.focus();
  }
  opener('open-signin', 'dlg-signin', () => { const r = $('signin-result'); if (r) r.textContent = ''; });
  const up = $('open-signup');
  if (up) up.addEventListener('click', (e) => { e.preventDefault(); openSignup(); });
  function show(email) {
    if (email) {
      emailLink.textContent = email;
      emailLink.setAttribute('aria-label', `${email}: see and change the APIs you watch`);
      out.hidden = true;
      inn.hidden = false;
      doc.body && doc.body.setAttribute('data-signed-in', '1');
    } else {
      out.hidden = false;
      inn.hidden = true;
      doc.body && doc.body.removeAttribute('data-signed-in');
    }
  }
  async function refresh() {
    const res = await callApi(win, 'GET', '/api/whoami');
    const email = res.ok ? res.data.email : null;
    show(email);
    return email;
  }
  const signOut = $('sign-out');
  if (signOut) {
    signOut.addEventListener('click', async () => {
      await callApi(win, 'POST', '/api/logout', {});
      show(null);
      if (options.onSignOut) options.onSignOut();
    });
  }
  return { whoami: refresh(), refresh, openSignup };
}
