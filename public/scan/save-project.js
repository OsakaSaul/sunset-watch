// Row 5919: "Save as project" under a scan result. Signed in (on this site's /projects/), it saves the repository, the
// website, or the dependency files' names with their package names and versions (never code); signed out, it links the
// Projects page to sign in.
import { callApi, cutShort, CUT_SHORT_SAVE } from '/scan/lib/api.js';

let me = null;
const signedIn = () => (me ||= callApi(window, 'GET', '/projects/api/me').then((r) => r.ok));

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

// body: { kind: 'repo', target } | { kind: 'site', target } | { kind: 'manifest', files, packages, runtimes }
export function saveBlock(body, label) {
  const box = el('p', { class: 'save-project' });
  signedIn().then((ok) => {
    if (!ok) {
      box.append(document.createTextNode('Keep this scan: '), el('a', { href: '/projects/', title: 'Sign in or create an account (no password), then save scans as projects' }, 'sign in to save it as a project'), document.createTextNode(', scan it again later, watch it and export a PDF, CSV or SBOM.'));
      return;
    }
    const btn = el('button', { type: 'button', class: 'btn-quiet', title: `Save ${label} as a project in your account`, 'aria-label': `Save ${label} as a project` }, 'Save as project');
    const out = el('span', { role: 'status' });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      out.textContent = ' Saving and checking...';
      const r = await callApi(window, 'POST', '/projects/api/projects', body);
      out.textContent = ' ';
      if (cutShort(r)) out.append(document.createTextNode(`${CUT_SHORT_SAVE} `), el('a', { href: '/projects/', title: 'Open your projects' }, 'Open your projects'));   // row 6436
      else if (r.ok) out.append(document.createTextNode('Saved. '), el('a', { href: '/projects/', title: 'Open your projects' }, 'Open your projects'));
      else { out.textContent = ` ${r.error}`; btn.disabled = false; }
    });
    box.append(btn, out);
  });
  return box;
}
