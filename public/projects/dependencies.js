// Row 6256: "Everything you depend on" for one project (?id=N). One GET draws the page; each change is one POST that
// answers with the whole list again, so the page never asks twice. No other site is called from here.
import { callApi } from '/scan/lib/api.js';

const $ = (id) => document.getElementById(id);
const API = '/projects/api';
const id = (new URLSearchParams(location.search).get('id') || '').replace(/\D/g, '');
let state = null;
let when = 'all';

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const FROM_TIP = { code: 'Found in the code or dependency files of this project', website: 'Found on the website', you: 'You added it', watch: 'A company you watch on Scriptsold' };
const WHEN_CLASS = { past: 'st-ended', soon: 'st-scheduled', later: '', unknown: 'st-unknown' };

function link(url, text, title) {
  const a = el('a', { href: url, rel: 'noopener nofollow', target: '_blank', title }, text);
  return a;
}

function endText(l) {
  if (!l.end) return el('span', { class: 'muted', title: 'No end date is published for it, so we do not show one' }, 'unknown');
  const span = el('span', {});
  const d = l.days_left;
  span.append(el('strong', {}, l.end.date), document.createTextNode(d < 0 ? ` (${-d} days ago) ` : ` (in ${d} days) `));
  if (l.end.source) span.append(link(l.end.source, `source: ${l.end.label}`, 'Open the page that gives this date'));
  else span.append(el('span', { class: 'muted', title: 'You typed this date without a web page; it shows as your entry' }, 'source: your entry'));
  return span;
}

function lineCard(l) {
  const card = el('article', { class: `dp-line dp-${l.when}`, 'data-id': l.id });
  const head = el('div', { class: 'dp-head' });
  head.append(el('h3', {}, l.name + (l.versions.length ? ` ${l.versions.join(', ')}` : '')), el('span', { class: 'muted small' }, l.what));
  card.append(head);
  const dl = el('dl', { class: 'dp-facts' });
  const row = (k, v, tip) => { dl.append(el('dt', { title: tip }, k)); const dd = el('dd'); if (typeof v === 'string') dd.textContent = v; else dd.append(v); dl.append(dd); };
  const where = el('span');
  l.places.forEach((p, i) => { if (i) where.append(document.createTextNode('; ')); where.append(el('span', { title: FROM_TIP[p.from] || '' }, p.text)); });
  row('Seen', where, 'Where it was found. Two places means the same thing was found twice and is shown once');
  row('Health', el('span', { class: WHEN_CLASS[l.when] || '' }, l.health), 'How it is doing at the last check');
  row('Ends', endText(l), 'Its end date and the page that says so');
  if (l.renewal) row('Renews', l.renewal, 'The renewal date you entered');
  if (l.cost !== null) row('Per month', money(l.cost), 'The monthly cost you entered');
  if (l.switch_to.length) {
    const s = el('span');
    l.switch_to.forEach((x, i) => { if (i) s.append(document.createTextNode(', ')); s.append(x.url ? link(x.url, x.name, `Open ${x.name}`) : el('span', {}, x.name)); });
    row('Switch to', s, 'Replacements on record: from the maker\'s notice, the package registry or our list of alternatives');
  }
  // Row 6259: a price or plan change on its pricing page, read twice before and twice after
  if (l.price_changes?.length) {
    const s = el('span');
    l.price_changes.forEach((c, i) => { if (i) s.append(el('br')); s.append(document.createTextNode(`${c.text} (was so on ${c.before}, changed by ${c.after}) `)); s.append(link(c.page, 'pricing page', 'Open the vendor\'s pricing page')); });
    row('Price or plan', s, 'A change on the vendor\'s own pricing page, read the same twice before and twice after');
  }
  if (l.notes.length) row('Note', l.notes.join(' '), 'What the check or the notice says');
  card.append(dl);
  const tools = el('div', { class: 'dp-tools' });
  const oid = `owner-${l.id.replace(/[^A-Za-z0-9]/g, '_')}`;
  tools.append(el('label', { for: oid, class: 'small' }, 'Owner'));
  const owner = el('input', { type: 'text', id: oid, value: l.owner || '', maxlength: '80', title: 'Who looks after this; saved when you leave the box' });
  owner.addEventListener('change', () => saveOwner(l, owner.value));
  tools.append(owner);
  if (l.tool_id) {
    const rm = el('button', { type: 'button', class: 'btn-quiet', title: `Remove ${l.name} from the tools you added` }, 'Remove');
    rm.addEventListener('click', () => removeTool(l.tool_id));
    tools.append(rm);
  }
  card.append(tools);
  return card;
}

function render() {
  const { list, project } = state;
  $('title').textContent = `Everything ${project.name} depends on`;
  for (const k of ['all', 'past', 'soon', 'unknown']) document.querySelector(`[data-count="${k}"]`).textContent = `(${list.counts[k]})`;
  const src = [];
  if (list.sources.code) src.push(`code checked ${list.sources.code.checked_at ? list.sources.code.checked_at.slice(0, 10) : 'not yet'}`);
  if (list.sources.website) src.push(`website ${list.sources.website.name} checked ${list.sources.website.checked_at ? list.sources.website.checked_at.slice(0, 10) : 'not yet'}`);
  src.push(`${list.sources.hand} tool${list.sources.hand === 1 ? '' : 's'} you added`);
  $('sources').textContent = `${list.counts.all} line${list.counts.all === 1 ? '' : 's'} from: ${src.join(', ')}.`;
  $('cost').textContent = list.monthly_total !== null ? `Monthly cost of the tools with a cost entered: ${money(list.monthly_total)}.` : '';
  $('csv').href = `${API}/projects/${id}/export.dependencies.csv`;
  for (const b of document.querySelectorAll('[data-when]')) b.setAttribute('aria-pressed', String(b.dataset.when === when));

  const tl = $('timeline'); tl.textContent = '';
  for (const m of list.timeline) {
    const li = el('li', { class: m.events.length ? '' : 'dp-empty' });
    li.append(el('h3', {}, monthName(m.month)));
    if (!m.events.length) li.append(el('p', { class: 'muted small' }, 'Nothing dated'));
    const ul = el('ul');
    for (const e of m.events) {
      const it = el('li', { class: e.type === 'end' ? 'st-scheduled' : '' });
      it.append(document.createTextNode(`${e.date.slice(8)} ${e.type === 'end' ? 'ends' : 'renews'}: ${e.name} `));
      if (e.source) it.append(link(e.source, `(${e.label})`, 'Open the page that gives this date'));
      else it.append(el('span', { class: 'muted' }, '(your entry)'));
      ul.append(it);
    }
    if (m.events.length) li.append(ul);
    tl.append(li);
  }

  const box = $('list'); box.textContent = '';
  const shown = list.lines.filter((l) => when === 'all' || l.when === when);
  $('list-title').textContent = when === 'all' ? 'The list' : `${document.querySelector(`[data-when="${when}"]`).firstChild.textContent.trim()} (${shown.length})`;
  if (!shown.length) box.append(el('p', { class: 'muted' }, list.lines.length ? 'Nothing here.' : 'Nothing yet: check the project, link its website or add a tool below.'));
  for (const l of shown) box.append(lineCard(l));

  if (project.kind !== 'site') {
    const sel = $('site'); sel.textContent = '';
    sel.append(el('option', { value: '' }, '(none)'));
    for (const s of state.sites) { const o = el('option', { value: String(s.id) }, s.name); if (s.id === state.site_id) o.selected = true; sel.append(o); }
    $('site-box').hidden = false;
  }
  for (const k of ['summary-box', 'timeline-box', 'list-box', 'tools-box']) $(k).hidden = false;
}

async function post(body, done) {
  $('status').textContent = 'Saving...';
  const r = await callApi(window, 'POST', `${API}/projects/${id}/dependencies`, body);
  if (!r.ok) { $('status').textContent = r.error; return false; }
  state = r.data;
  const errs = r.data.errors || [];
  $('status').textContent = [done(r.data), errs.length ? `Not added: ${errs.slice(0, 3).join(' ')}${errs.length > 3 ? ` and ${errs.length - 3} more.` : ''}` : ''].filter(Boolean).join(' ');
  render();
  return true;
}
const saveOwner = (l, v) => (l.tool_id
  ? post({ tools: state.tools.map((t) => (t.id === l.tool_id ? { ...t, owner: v } : t)) }, () => 'Owner saved.')
  : post({ owners: { [l.id]: v } }, () => 'Owner saved.'));
const removeTool = (tid) => post({ tools: state.tools.filter((t) => t.id !== tid) }, () => 'Removed.');

async function load() {
  if (!id) { $('status').textContent = 'Open this page from a project on the Projects page.'; return; }
  $('status').textContent = 'Loading...';
  const r = await callApi(window, 'GET', `${API}/projects/${id}/dependencies`);
  if (!r.ok) { $('status').textContent = r.status === 401 ? 'Sign in on the Projects page first.' : r.error; return; }
  state = r.data;
  const cat = $('category');
  for (const [k, v] of Object.entries(state.categories)) cat.append(el('option', { value: k }, v));
  $('status').textContent = '';
  render();
}

for (const b of document.querySelectorAll('[data-when]')) b.addEventListener('click', () => { when = b.dataset.when; render(); });
$('save-site').addEventListener('click', () => post({ site_id: $('site').value ? Number($('site').value) : null }, (d) => (d.site_id ? 'Website joined.' : 'Website removed from the list.')));
$('add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData($('add-form'));
  const t = {};
  for (const [k, v] of f.entries()) if (String(v).trim()) t[k] = String(v).trim();
  post({ tools: [...state.tools, t] }, () => `${t.name} added.`).then((ok) => { if (ok) $('add-form').reset(); });
});
$('file').addEventListener('change', async () => {
  const f = $('file').files[0];
  if (!f) return;
  if (f.size > 100000) { $('status').textContent = 'That file is too big: at most 200 tools.'; return; }
  $('paste').value = await f.text();
});
$('paste-add').addEventListener('click', () => {
  const text = $('paste').value;
  if (!text.trim()) { $('status').textContent = 'The box is empty.'; return; }
  post({ paste: text }, (d) => `${d.added} tool${d.added === 1 ? '' : 's'} added.`).then((ok) => { if (ok) $('paste').value = ''; });
});
load();
