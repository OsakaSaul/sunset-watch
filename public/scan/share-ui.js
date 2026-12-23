// Scriptsold report card sharing v0.1.0 (row 6588): an opt-in "Share this report" box under the website report.
// Nothing is made public until the visitor presses the button. The card shows the date, a grade and the top three
// findings; exposed keys are counted, never shown. Listing in search needs the badge on the site's own home page.
import { callApi } from '/scan/lib/api.js';

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

export function shareBox(address, domain) {
  const box = el('div', { class: 'r-share', id: 'share-report' });
  box.append(el('h3', {}, 'Share this report'));
  box.append(el('p', { class: 'muted' }, `Makes a public, read-only card for ${domain}: the scan date, a grade and the top three findings. Exposed keys are counted and never shown. The card is hidden from search engines unless the site's owner lists it.`));
  const btn = el('button', { type: 'button', class: 'btn', title: 'Make the public report card for this site and show its link and badge' }, 'Share this report');
  const status = el('p', { class: 'muted', role: 'status' });
  const result = el('div');
  box.append(btn, status, result);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    status.textContent = 'Making the card...';
    const r = await callApi(window, 'POST', '/scan/api/report-card', { url: address });
    btn.disabled = false;
    if (!r.ok) { status.textContent = `Not shared: ${r.error}`; return; }
    status.textContent = `Card ready: grade ${r.data.grade}.`;
    result.replaceChildren();
    const link = el('p');
    link.append(el('a', { href: r.data.page, target: '_blank', rel: 'noopener', title: 'Open the public report card in a new tab' }, r.data.page));
    result.append(link);
    result.append(el('p', { class: 'small' }, 'Badge for your site (it links the card):'));
    const code = el('textarea', { class: 'mono small', rows: '3', readonly: '', 'aria-label': 'Badge HTML', title: 'Badge HTML to paste into your site' });
    code.value = r.data.badge_html;
    const copy = el('button', { type: 'button', class: 'btn-quiet', title: 'Copy the badge HTML' }, 'Copy badge HTML');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(code.value); copy.textContent = 'Copied'; } catch { code.select(); } });
    result.append(code, copy);
    const list = el('button', { type: 'button', class: 'btn-quiet', title: 'Checks that the home page of this site links its card, then lets search engines show the card' }, r.data.listed ? 'Listed in search' : 'List it in search');
    if (r.data.listed) list.disabled = true;
    const listMsg = el('p', { class: 'muted small', role: 'status' }, r.data.listed ? '' : 'Run this site and want the card in search? Add the badge to its home page, publish, then press "List it in search".');
    list.addEventListener('click', async () => {
      list.disabled = true;
      listMsg.textContent = 'Reading the home page...';
      const l = await callApi(window, 'POST', '/scan/api/report-card/list', { url: address });
      listMsg.textContent = l.ok ? l.data.message : `Not listed: ${l.error}`;
      if (l.ok && l.data.listed) list.textContent = 'Listed in search'; else list.disabled = false;
    });
    result.append(list, listMsg);
  });
  return box;
}
