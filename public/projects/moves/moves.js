// Row 6260: the Moves page (Team). One API request when the page opens (GET /projects/api/moves); nothing polls. Every
// control carries a tooltip. States come from the server, which reads them from scans and Fix-it pull requests.
import { callApi } from '/scan/lib/api.js';

const API = '/projects/api/moves';
const $ = (id) => document.getElementById(id);
const STATE_TIPS = {
  not_started: 'The last scan of this project still finds it, and no Fix-it pull request for it is open.',
  pr_open: 'A Fix-it pull request that makes the change is open in this repository.',
  merged: 'The Fix-it pull request was merged. The next scan of the project confirms the old code is gone.',
  gone: 'The last scan of this project no longer finds it.',
  removed: 'This project was part of the move and was deleted from Scriptsold since; it no longer counts.',
};
const STATE_SHORT = { not_started: 'Not started', pr_open: 'Pull request open', merged: 'Merged', gone: 'Gone', removed: 'Deleted' };
const KIND_WORDS = { api: 'API', runtime: 'Runtime', package: 'Package', library: 'Library' };

const call = (method, path, body) => callApi(window, method, path, body);

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false && k !== '') n.append(k.nodeType ? k : String(k));
  return n;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const daysText = (d) => (d === null || d === undefined ? 'No end date' : d < 0 ? `Ended ${plural(-d, 'day')} ago` : d === 0 ? 'Ends today' : `${plural(d, 'day')} left`);

let state = null;

function gate(text, actions = []) {
  $('status').hidden = true;
  $('app').hidden = true;
  $('gate').hidden = false;
  $('gate-text').textContent = text;
  $('gate-actions').replaceChildren(...actions);
}

async function load() {
  const r = await call('GET', API);
  if (r.status === 401) return gate('Sign in on the Projects page first, then come back here.', [el('a', { class: 'btn', href: '/projects/', title: 'Open the Projects page to sign in with your email' }, 'Sign in on Projects')]);
  if (r.status === 403 && r.data.upgrade) return gate(`${r.data.error} Team is for up to 5 people who share their projects; a move follows every project of the team.`, [el('a', { class: 'btn', href: r.data.upgrade.pricing, title: 'See the plans and what each one includes' }, 'See the Team plan')]);
  if (!r.ok) { $('status').textContent = r.error; return; }
  state = r.data;
  $('status').hidden = true;
  $('gate').hidden = true;
  $('app').hidden = false;
  render();
}

function render() {
  const d = state;
  $('team-line').textContent = `Team of ${d.team.people === 1 ? '1 person' : `${d.team.people} people`}, ${plural(d.team.projects, 'project')} (repositories, websites and dependency files). Signed in as ${d.email}.`;
  renderPick();
  renderReminders();
  const box = $('moves');
  box.replaceChildren();
  if (!d.moves.length) box.append(el('p', { class: 'muted' }, 'No moves yet. Start one above: everything your projects use that is ending is in the list.'));
  for (const m of d.moves) box.append(moveCard(m));
}

function renderPick() {
  const sel = $('pick');
  const open = state.candidates.filter((c) => !c.move_id);
  sel.replaceChildren();
  if (!open.length) sel.append(el('option', { value: '' }, state.candidates.length ? 'Every ending thing is already being tracked' : 'Nothing ending in your projects at their last scans'));
  for (const c of open) sel.append(el('option', { value: c.key, 'data-date': c.end_date || '' }, `${c.title} (${KIND_WORDS[c.kind] || c.kind}${c.end_date ? `, ends ${c.end_date}` : ', no end date'}), in ${plural(c.projects, 'project')}`));
  sel.disabled = !open.length;
  dateRow();
}

function chosen() {
  const from = document.querySelector('input[name="from"]:checked').value;
  const sel = from === 'calendar' ? $('cal-pick') : $('pick');
  const opt = sel.selectedOptions[0];
  return opt && opt.value ? { key: opt.value, date: opt.getAttribute('data-date') || '' } : null;
}
function dateRow() {
  const c = chosen();
  $('date-row').hidden = !c || Boolean(c.date);
}

function renderReminders() {
  const box = $('reminders');
  box.replaceChildren();
  for (const m of state.moves) {
    if (m.finished_at || !m.reminder || m.days_left === null) continue;
    const left = m.rows.filter((r) => r.state !== 'gone' && r.state !== 'removed').length;
    if (!left) continue;
    box.append(el('p', { class: `mv-remind mv-remind-${m.reminder}`, role: 'note' }, el('strong', {}, daysText(m.days_left)), ` for ${m.title}: ${plural(left, 'project')} still ${left === 1 ? 'has' : 'have'} it. `, el('a', { href: `#move-${m.id}`, title: 'Jump to this move' }, 'See which')));
  }
}

function moveCard(m) {
  const counted = m.rows.filter((r) => r.state !== 'removed');
  const card = el('section', { class: 'mv-card', id: `move-${m.id}`, 'aria-labelledby': `move-h-${m.id}` });
  card.append(el('h2', { id: `move-h-${m.id}` }, m.title));
  const dateBits = m.end_date ? `Ends ${m.end_date}${m.end_date_source === 'yours' ? ' (your team\'s own date)' : ''}. ` : 'No end date is announced. ';
  card.append(el('p', { class: 'mv-line' }, dateBits, el('strong', { class: m.days_left !== null && m.days_left <= 7 ? 'mv-urgent' : '' }, daysText(m.days_left)), '.', m.finished_at ? el('span', { class: 'mv-done', title: 'Every project in this move was checked gone; a dated record is in their evidence packs' }, ` Finished on ${m.finished_at.slice(0, 10)}.`) : ''));
  const chips = el('p', { class: 'mv-counts' });
  for (const k of ['not_started', 'pr_open', 'merged', 'gone']) chips.append(el('span', { class: `mv-chip mv-${k}`, title: STATE_TIPS[k] }, `${STATE_SHORT[k]}: ${m.totals[k] || 0}`));
  card.append(chips);
  card.append(el('p', { class: 'small' }, counted.length ? `${m.totals.gone || 0} of ${plural(counted.length, 'project')} moved, ${plural(m.places_left, 'place')} left in the code. ` : 'No project of the team used it at its last scan. Projects saved later that use it join the move by themselves. ', `Started ${m.created_at.slice(0, 10)} by ${m.started_by}.`));
  if (m.rows.length) {
    const t = el('table', { class: 'mv-table' }, el('caption', { class: 'vh' }, `Projects in ${m.title}`),
      el('thead', {}, el('tr', {}, ...['Project', 'Owner', 'State', 'Places left', 'Pull request', 'Last scan'].map((h) => el('th', { scope: 'col', title: h === 'Places left' ? 'Places in the code the last scan found: the lines that call it, or one per file that pins it' : undefined }, h)))));
    const tb = el('tbody');
    for (const r of m.rows) tb.append(rowOf(r));
    t.append(tb);
    card.append(el('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': `Projects in ${m.title}`, title: 'Scroll sideways on a small screen' }, t));
  }
  const tools = el('p', { class: 'actions mv-tools' });
  tools.append(el('a', { class: 'btn-quiet', href: `${API}/${m.id}/export.csv`, download: true, title: 'Download this move, one line per project, as a CSV file' }, 'Download CSV'));
  const share = el('button', { type: 'button', class: 'btn-quiet', title: m.share_url ? 'Turn the read-only link off: it stops working at once' : 'Make a private read-only link to this one move for a colleague; nobody can change anything through it' }, m.share_url ? 'Turn link off' : 'Make read-only link');
  share.addEventListener('click', () => toggleShare(m, share));
  tools.append(share);
  if (state.can_stop_all || m.started_by === state.email) {
    const stop = el('button', { type: 'button', class: 'btn-quiet', title: 'Stop tracking this move. A finished move keeps its dated record in the evidence packs.' }, 'Stop tracking');
    stop.addEventListener('click', () => stopMove(m, stop));
    tools.append(stop);
  }
  card.append(tools);
  if (m.share_url) card.append(el('p', { class: 'small' }, 'Read-only link: ', el('a', { class: 'share-url', href: m.share_url, target: '_blank', rel: 'noopener', title: 'Open the read-only page in a new tab. It is not listed anywhere and shows owners by the part of their address before the @.' }, m.share_url)));
  card.append(el('p', { class: 'small error', role: 'alert', id: `move-err-${m.id}`, hidden: true }));
  return card;
}

function rowOf(r) {
  const pr = r.pr ? (r.pr.url ? el('a', { href: r.pr.url, target: '_blank', rel: 'noopener', title: `Open pull request #${r.pr.number} on GitHub (${r.pr.state})` }, `#${r.pr.number}`) : `#${r.pr.number}`) : '';
  let hint = '';
  if (r.state === 'not_started' && r.fixit === false) hint = 'Fix-it is off for this repository: turn it on in Projects to get a pull request.';
  else if (r.state === 'not_started' && r.fixit === true) hint = 'Fix-it opens a pull request at a check when it can make the change itself.';
  else if (r.state === 'not_started' && r.kind === 'site') hint = 'A website: it counts as moved once the next weekly scan no longer finds it.';
  const where = r.where && r.where.length ? `Found in ${r.where.join(', ')}${r.places > r.where.length ? ' and more' : ''}.` : '';
  const name = el('td', {}, el('span', { class: 'mv-name' }, r.name), hint || where ? el('span', { class: 'mv-hint' }, [where, hint].filter(Boolean).join(' ')) : '');
  // The address may break after its @, never inside a word.
  const at = r.owner.indexOf('@');
  const owner = at > 0 ? [r.owner.slice(0, at + 1), el('wbr'), r.owner.slice(at + 1)] : r.owner;
  return el('tr', {}, name, el('td', { class: 'mv-owner' }, owner), el('td', {}, el('span', { class: `mv-state mv-${r.state}`, title: STATE_TIPS[r.state] }, r.state_words)),
    el('td', { class: 'num' }, r.state === 'gone' || r.state === 'removed' ? '0' : String(r.places)), el('td', {}, pr), el('td', { class: 'mv-date' }, r.checked_at ? r.checked_at.slice(0, 10) : r.state === 'removed' ? '' : 'Not yet'));
}

function showErr(m, text) { const e = $(`move-err-${m.id}`); e.textContent = text; e.hidden = !text; }

async function toggleShare(m, btn) {
  btn.disabled = true;
  const r = await call('POST', `${API}/${m.id}/share`, { on: !m.share_url });
  btn.disabled = false;
  if (!r.ok) return showErr(m, r.error);
  m.share_url = r.data.share_url;
  render();
  $(`move-${m.id}`).querySelector('button').focus();
}

const armed = new WeakMap();
async function stopMove(m, btn) {
  if (!armed.get(btn)) {
    armed.set(btn, true);
    btn.textContent = 'Press again to stop';
    setTimeout(() => { if (btn.isConnected) { armed.delete(btn); btn.textContent = 'Stop tracking'; } }, 5000);
    return;
  }
  btn.disabled = true;
  const r = await call('DELETE', `${API}/${m.id}`);
  if (!r.ok) { btn.disabled = false; return showErr(m, r.error); }
  state.moves = state.moves.filter((x) => x.id !== m.id);
  for (const c of state.candidates) if (c.move_id === m.id) c.move_id = null;
  render();
  $('status').hidden = false;
  $('status').textContent = `Stopped tracking ${m.title}.`;
}

async function findCalendar() {
  const q = $('cal-q').value.trim();
  const sel = $('cal-pick');
  if (q.length < 2) { $('start-result').textContent = 'Type at least 2 letters of the API\'s name.'; return; }
  $('cal-find').disabled = true;
  const r = await call('GET', `${API}/calendar?q=${encodeURIComponent(q)}`);
  $('cal-find').disabled = false;
  sel.replaceChildren();
  if (!r.ok) { $('start-result').textContent = r.error; sel.disabled = true; return; }
  if (!r.data.results.length) { sel.append(el('option', { value: '' }, 'No API on the calendar matches')); sel.disabled = true; }
  for (const c of r.data.results) sel.append(el('option', { value: c.key, 'data-date': c.end_date || '' }, `${c.title}${c.end_date ? ` (${c.status === 'ended' ? 'ended' : 'ends'} ${c.end_date})` : ''}`));
  sel.disabled = !r.data.results.length;
  $('start-result').textContent = r.data.results.length ? `${plural(r.data.results.length, 'match')} on the calendar.` : '';
  dateRow();
}

async function start(e) {
  e.preventDefault();
  const c = chosen();
  const out = $('start-result');
  if (!c) { out.textContent = 'Pick something that is ending first.'; return; }
  const body = { key: c.key };
  if (!c.date && $('end-date').value) body.end_date = $('end-date').value;
  $('start-btn').disabled = true;
  out.textContent = 'Starting...';
  const r = await call('POST', API, body);
  $('start-btn').disabled = false;
  if (r.status === 409 && r.data.move_id) { out.textContent = 'This move is already being tracked: it is below.'; location.hash = `move-${r.data.move_id}`; return; }
  if (!r.ok) { out.textContent = r.error; return; }
  const m = r.data.move;
  out.textContent = r.data.not_used ? `Started. No project of the team uses it at its last scan; a project that does will join by itself.` : `Started: ${plural(m.rows.length, 'project')} of the team use it.`;
  await load();
  const card = $(`move-${m.id}`);
  if (card) { card.scrollIntoView({ block: 'start' }); card.querySelector('h2').setAttribute('tabindex', '-1'); card.querySelector('h2').focus({ preventScroll: true }); }
}

function wire() {
  for (const r of document.querySelectorAll('input[name="from"]')) r.addEventListener('change', () => {
    const cal = document.querySelector('input[name="from"]:checked').value === 'calendar';
    $('calendar-row').hidden = !cal;
    $('finding-row').hidden = cal;
    $('start-result').textContent = '';
    dateRow();
  });
  $('pick').addEventListener('change', dateRow);
  $('cal-pick').addEventListener('change', dateRow);
  $('cal-find').addEventListener('click', findCalendar);
  $('cal-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); findCalendar(); } });
  $('start-form').addEventListener('submit', start);
}

wire();
load();
