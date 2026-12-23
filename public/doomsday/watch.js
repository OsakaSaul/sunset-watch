// Row 6177 (v0.1, 2026-12-21): "Watch <company>" on a Doomsday result, without leaving the page.
// Signed in: the company is saved as a watched project right here; at the free limit the answer carries the upgrade
// prompt, shown under the button (payment opens in a new tab). Signed out: an email box right here; the emailed sign-in
// link keeps the wish (next "company:<domain>"), and the Projects page saves it on arrival, so the person lands on it.
// Without scripts the link still works: it opens Projects in a new tab with ?watch_company=<domain>.
import { callApi } from '/scan/lib/api.js';
import { cameFrom, carry } from '/scan/lib/came-from.js';   // row 6617
carry(document, window);
import { upgradeLine } from '/projects/upgrade.js';

const a = document.querySelector('a[data-watch]');
const box = document.getElementById('watch-box');
if (a && box) {
  const domain = a.getAttribute('data-watch');
  const name = a.getAttribute('data-name') || domain;
  const node = (tag, attrs = {}, text) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const projectsLink = () => node('a', { href: '/projects/', target: '_blank', rel: 'noopener', title: 'Your projects and watched companies (opens in a new tab)' }, 'Open your projects');

  function signInForm() {
    box.replaceChildren();
    const f = node('form', { class: 'box', novalidate: '' });
    const lab = node('label', { for: 'watch-email', style: 'position:absolute;left:-9999px' }, 'Your email');
    const inp = node('input', { id: 'watch-email', type: 'email', autocomplete: 'email', placeholder: 'you@example.com', title: 'We email you a sign-in link. No password.', required: '' });
    const go = node('button', { type: 'submit', title: `Email me a sign-in link; ${name} is watched as soon as I open it` }, 'Email me the link');
    const st = node('p', { role: 'status', class: 'small' });
    f.append(lab, inp, go);
    box.append(node('p', {}, `Free account, no password. Type your email and open the link we send: ${name} is watched as soon as you do, and we email you when its count goes up.`), f, st);
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = inp.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { st.textContent = 'Enter a valid email address, for example name@example.com.'; return; }
      go.disabled = true;
      st.textContent = 'Sending...';
      const source = cameFrom(window);   // row 6617
      const r = await callApi(window, 'POST', '/projects/api/signin', { email, next: `company:${domain}`, ...(Object.keys(source).length ? { source } : {}) });
      go.disabled = false;
      st.textContent = r.ok ? r.data.message : r.error;
    });
    box.hidden = false;
    inp.focus();
  }

  const watching = () => {
    a.textContent = `Watching ${name}`;
    a.setAttribute('aria-disabled', 'true');
  };
  // Already saved (for example at the free limit, saved but not watched): turn Watch on for it, or show the upgrade.
  async function watchSaved(st) {
    const me = await callApi(window, 'GET', '/projects/api/me');
    const p = me.ok && (me.data.projects || []).find((x) => x.kind === 'vendor' && x.target === domain);
    if (!p) { st.append(`${name} is already one of your projects. `, projectsLink()); return; }
    if (p.watched) { st.append(`You already watch ${name}. `, projectsLink()); watching(); return; }
    const w = await callApi(window, 'POST', `/projects/api/projects/${p.id}/watch`, { on: true });
    if (w.ok) { st.append(`Watching ${name}. We email you when its warning signs go up. `, projectsLink()); watching(); return; }
    if (w.data && w.data.upgrade) st.append(upgradeLine(window, w.error, w.data.upgrade));
    else st.textContent = w.error;
  }

  async function save() {
    box.replaceChildren(node('p', { role: 'status', class: 'small' }, `Adding ${name}...`));
    box.hidden = false;
    const r = await callApi(window, 'POST', '/projects/api/projects', { kind: 'vendor', target: domain, watch: true });
    const st = box.firstChild;
    st.textContent = '';
    if (r.status === 401) { signInForm(); return; }
    if (r.status === 409) { await watchSaved(st); return; }
    if (!r.ok) {
      if (r.data && r.data.upgrade) st.append(upgradeLine(window, r.error, r.data.upgrade));
      else st.textContent = r.error;
      return;
    }
    if (r.data.watch_note) {
      st.append(`${r.data.watch_note} `);
      if (r.data.upgrade) st.append(upgradeLine(window, '', r.data.upgrade));
      return;
    }
    st.append(`Watching ${name}. We email you when its warning signs go up. `, projectsLink());
    watching();
  }

  a.addEventListener('click', async (ev) => {
    ev.preventDefault();
    if (a.getAttribute('aria-disabled') === 'true') return;
    const me = await callApi(window, 'GET', '/projects/api/me');
    if (me.status === 401) signInForm();
    else if (!me.ok) { box.replaceChildren(node('p', { role: 'status', class: 'small' }, me.error)); box.hidden = false; }
    else save();
  });
}
