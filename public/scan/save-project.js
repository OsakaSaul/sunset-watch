// Row 5919: saving a scan as a project, under a scan result. Row 6847: the button is "Watch this, free". Signed in, it saves
// the repository, the website, or the dependency files' names with their package names and versions (never code) and watches
// it at once; signed out, the wish is kept in this browser (lib/kept-watch.js), the Projects page signs the visitor in, and
// the scan is saved there without a second scan.
import { callApi, cutShort, CUT_SHORT_SAVE } from '/scan/lib/api.js';
import { countKind, keepWatch, wishNext } from '/scan/lib/kept-watch.js';
import { sayResult, upgradeLine } from '/projects/upgrade.js';

let me = null;
const account = () => (me ||= callApi(window, 'GET', '/projects/api/me').then((r) => (r.ok ? r.data : null)));

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const projectsLink = (id) => el('a', { href: id ? `/projects/#p-${id}` : '/projects/', title: 'Open it on your Projects page' }, 'Open the project');

// A browser that refuses storage: the address goes along in the link instead (dependency files cannot, so they are chosen again there).
export function signInUrl(body, kept) {
  if (kept) return '/projects/';
  const next = wishNext(body) || '';
  const at = next.indexOf(':');
  return at > 0 ? `/projects/?watch_${next.slice(0, at)}=${encodeURIComponent(next.slice(at + 1))}` : '/projects/';
}

// body: { kind: 'repo', target } | { kind: 'site', target } | { kind: 'manifest', files, packages, runtimes }
// count(kind, step): one more in the scan counts of the page (never what was scanned)
export function saveBlock(body, label, count = () => {}, page = '/scan/') {
  const box = el('div', { class: 'save-project' });
  const files = body.kind === 'manifest';
  account().then((mine) => {
    const paid = mine && mine.plan && mine.plan !== 'free';
    const words = `${files ? 'Watch these packages' : 'Watch this'}${paid ? '' : ', free'}`;
    const p = el('p', {}, files ? '' : 'Get an email before something here stops working. ');
    const btn = el('button', { type: 'button', class: 'btn', title: mine ? `Save ${label} to your projects and email you when something in it changes` : `Keep this scan, sign in with an emailed link (no password), and get an email when something in ${label} changes` }, words);
    const out = el('p', { role: 'status', class: 'small' });
    p.append(btn);
    box.append(p);
    if (!paid) box.append(el('p', { class: 'muted small' }, 'Free: one project watched at a time, checked every week, at most one email a week.'));
    box.append(out);
    btn.addEventListener('click', async () => {
      if (!mine) {
        btn.disabled = true;
        const to = signInUrl(body, keepWatch(window, body, page));
        // leaving the page would cancel the count, so it gets up to half a second first
        await Promise.race([count(countKind(body), 'watch'), new Promise((r) => { setTimeout(r, 500); })]);
        btn.disabled = false;   // the browser may show this page again on Back
        location.assign(to);
        return;
      }
      btn.disabled = true;
      out.textContent = 'Saving and checking... this can take up to a minute.';
      count(countKind(body), 'watch_in');
      const r = await callApi(window, 'POST', '/projects/api/projects', { ...body, watch: true });
      out.textContent = '';
      if (cutShort(r)) out.append(`${CUT_SHORT_SAVE} `, projectsLink());   // row 6436
      else if (r.ok) {
        count(countKind(body), 'watch_saved');
        out.append(r.data.watch_note ? `${r.data.watch_note} ` : 'Saved, and watching it. ', projectsLink(r.data.project?.id));
        if (r.data.upgrade) out.append(' ', upgradeLine(window, '', r.data.upgrade));
      } else {
        sayResult(window, out, r);
        if (r.status === 409) out.append(' ', projectsLink()); else btn.disabled = false;
      }
    });
  });
  return box;
}
