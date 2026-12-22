// Row 6258: the agency view. Every client website of the account, the one needing work first at the top, the problems
// several clients share, and a client-ready PDF per site. One request loads the screen; nothing is checked from here
// except by the "Check now" button (the same re-scan as on the Projects page).
import { callApi } from '/lib/api.js';   // direct, not the /scan/lib alias (that one runs the Worker)

const API = '/projects/api';
const $ = (id) => document.getElementById(id);
let view = null;

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const link = (href, text, title) => { const a = el('a', { href, target: '_blank', rel: 'noopener', title }, text); return a; };

async function load() {
  $('status').textContent = 'Loading your client sites...';
  const r = await callApi(window, 'GET', `${API}/clients`);
  if (r.status === 401) { $('status').textContent = ''; $('signed-out').hidden = false; $('app').hidden = true; return; }
  if (!r.ok) { $('status').textContent = r.error; return; }
  view = r.data.view;
  $('signed-out').hidden = true;
  $('app').hidden = false;
  const n = view.sites.length;
  $('status').textContent = n ? `${n} client site${n === 1 ? '' : 's'}, from their last checks.${view.waiting ? ` ${view.waiting} not checked yet: the first checks come back one every 5 minutes.` : ''}` : 'No client sites yet. Paste their addresses below.';
  $('plan-line').textContent = `Your plan keeps up to ${r.data.saved_max} projects and checks ${r.data.watch_max} of them every week.`;
  $('limits-text').replaceChildren(...r.data.limits_text.map((t) => el('p', { class: 'small' }, t)));
  render();
}

function render() {
  const t = $('totals');
  const withWork = view.sites.filter((s) => s.todo.length).length;
  const stopped = view.sites.reduce((n, s) => n + s.todo.filter((x) => x.status === 'ended').length, 0);
  const holes = view.sites.reduce((n, s) => n + s.todo.filter((x) => x.holes).length, 0);
  t.replaceChildren(
    ...[[view.sites.length, 'client sites', 'Every website saved in your account'],
      [withWork, 'need work', 'Sites with at least one thing to fix'],
      [stopped, 'stopped or unsupported', 'Tags and links that stopped working, and software, certificates and plugins past their end'],
      [holes, 'security holes', 'Versions with known vulnerabilities'],
      [view.groups.length, 'shared problems', 'Problems found on two or more of your client sites']]
      .map(([n, label, title]) => { const d = el('div', { title }); d.append(el('span', { class: 'n' }, String(n)), el('span', { class: 'muted small' }, label)); return d; }),
  );
  $('groups-box').hidden = !view.groups.length;
  $('groups').replaceChildren(...view.groups.slice(0, 12).map((g) => {
    const d = el('div', { class: 'cl-group' });
    d.append(el('h3', {}, `${g.headline}: ${g.title}`));
    d.append(el('p', { class: 'small' }, g.sites.map((s) => `${s.name}${s.version ? ` (${s.version})` : ''}`).join(', ')));
    const what = [g.note, g.fix ? `What to do: ${g.fix}.` : ''].filter(Boolean).join(' ');
    if (what) d.append(el('p', { class: 'muted small' }, what));
    if (g.url) { const p = el('p', { class: 'small' }); p.append(link(g.url, 'Source', 'The dated source for this problem, in a new tab')); d.append(p); }
    return d;
  }));
  const only = $('only-todo').checked;
  const list = view.sites.filter((s) => !only || s.todo.length);
  $('sites').replaceChildren(...(list.length ? list.map(siteCard) : [el('p', { class: 'muted' }, only ? 'No site has anything to fix.' : 'No client sites yet.')]));
}

function siteCard(s) {
  const d = el('article', { class: 'cl-site', 'aria-label': s.name });
  const h = el('h3');
  h.append(el('span', {}, s.name));
  if (s.risk_score !== null) h.append(el('span', { class: `cl-score ${s.risk_score < 50 ? 'bad' : s.risk_score < 80 ? 'mid' : ''}`, title: 'Health score: 100 minus points for each problem (100 = nothing to fix)' }, `${s.risk_score}/100`));
  d.append(h);
  const meta = s.check_error ? `Last check failed: ${s.check_error}` : s.checked_at ? `Checked ${s.checked_at.slice(0, 10)}.${s.watched ? ' Checked again every week.' : ' Not checked every week.'}` : 'Waiting for its first check.';
  d.append(el('p', { class: `muted small${s.check_error ? ' error' : ''}` }, meta));
  if (s.checked_at && !s.check_error && !s.todo.length) d.append(el('p', {}, 'Nothing to fix among what was checked.'));
  if (s.fix_first.length) {
    d.append(el('p', { class: 'small' }, `Fix first${s.estimate ? ` (rough time for everything: ${s.estimate})` : ''}:`));
    const ol = el('ol');
    for (const x of s.fix_first) ol.append(todoItem(x));
    d.append(ol);
  }
  if (s.todo.length > 3) {
    const more = el('details');
    more.append(el('summary', { title: 'Show the other things found on this site' }, `${s.todo.length - 3} more`));
    const ol = el('ol', { start: '4' });
    for (const x of s.todo.slice(3)) ol.append(todoItem(x));
    more.append(ol);
    d.append(more);
  }
  if (s.changes.length) {
    const ch = el('details');
    ch.append(el('summary', { title: 'What changed on this site in the last month' }, `Changed this month (${s.changes.length})`));
    const ul = el('ul', { class: 'small' });
    for (const c of s.changes) ul.append(el('li', {}, `${c.on}: ${c.what}${c.type === 'gone' ? ' is fixed or gone' : c.type === 'version' ? ` went from ${c.from_version || '?'} to ${c.version || '?'}` : ' is new'}`));
    ch.append(ul);
    d.append(ch);
  }
  const tools = el('p', { class: 'tools' });
  tools.append(el('a', { class: 'btn', href: `${API}/clients/${s.id}/report.pdf`, download: '', title: `Download ${s.name}'s report as a PDF under your own name and logo, to send to the client yourself` }, 'Client report (PDF)'));
  const b = el('button', { type: 'button', class: 'btn-quiet', title: `Check ${s.name} again now (the same outside check as every week)` }, 'Check now');
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Checking...';
    const r = await callApi(window, 'POST', `${API}/projects/${s.id}/rescan`, {});
    if (!r.ok) { b.textContent = 'Check now'; b.disabled = false; $('status').textContent = r.error; return; }
    await load();
  });
  tools.append(b);
  tools.append(link(s.target, 'Open site', `Open ${s.name} in a new tab`));
  d.append(tools);
  return d;
}
function todoItem(x) {
  const li = el('li');
  li.append(el('strong', {}, x.what), document.createTextNode(`: ${x.status_words}${x.date ? ` (${x.date})` : ''}. `));
  const rest = [x.note ? x.note.replace(/\.?$/, '.') : '', x.fix ? `What to do: ${x.fix}.` : '', x.hours ? `Rough time: ${x.hours}.` : ''].filter(Boolean).join(' ');
  if (rest) li.append(el('span', { class: 'small' }, `${rest} `));
  if (x.url) li.append(link(x.url, 'Source', 'The dated source, in a new tab'));
  return li;
}

$('add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('site-list').value.trim();
  if (!text) { $('add-result').textContent = 'Paste at least one website address.'; return; }
  $('add-btn').disabled = true;
  $('add-result').textContent = 'Adding...';
  const r = await callApi(window, 'POST', `${API}/clients/bulk`, { text, watch: $('watch').checked });
  $('add-btn').disabled = false;
  if (!r.ok) { $('add-result').textContent = r.error; return; }
  const d = r.data;
  const bits = [d.note, d.already ? `${d.already} already saved.` : '', d.invalid.length ? `Not a website address: ${d.invalid.map((i) => i.input).join(', ')}.` : ''].filter(Boolean);
  $('add-result').textContent = bits.join(' ') || 'Nothing new to add.';
  if (d.upgrade && d.upgrade.pricing) { const a = link(d.upgrade.pricing, ` See the ${d.upgrade.name} plan`, 'Compare the plans, in a new tab'); $('add-result').append(a); }
  if (d.added) $('site-list').value = '';
  await load();
});
$('only-todo').addEventListener('change', () => { if (view) render(); });
load();
