// Scriptsold website report view v0.1.0 (row 6556): draws public/scan/report-model.js. The to-do list comes first
// (most harm first, cheapest fix first within the same harm), then the four sections. Redrawn in place when the
// AI-search check and its extra checks arrive.
import { buildReport, harmWord } from '/scan/report-model.js?v=0.3.4';   // the query: the edge kept a 404 for the bare path from before the deploy

const HARM_CLASS = { Broken: 'st-ended', Soon: 'st-scheduled', 'Could be better': 'st-behind' };
const COST = { 1: 'a quick fix', 2: 'an update or a setting', 3: 'a bigger move' };

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function out(url, text, title) {
  return el('a', { href: url, target: '_blank', rel: 'noopener nofollow', title: title || `${text} (opens in a new tab)` }, text);
}

function line(i, { withSection = false } = {}) {
  const li = el('li', { class: 'r-item' });
  const word = harmWord(i), cls = HARM_CLASS[word];
  const head = el('div');
  head.append(el('span', { class: `st ${cls}`, title: `How much harm: ${word.toLowerCase()}. The fix is ${COST[i.cost] || 'an update'}.` }, word), document.createTextNode(' '), el('b', {}, i.title));
  if (withSection) head.append(document.createTextNode(' '), el('span', { class: 'muted' }, `(${i.sectionTitle})`));
  li.append(head);
  if (i.seen) { const p = el('p', { class: 'r-seen' }); p.append(el('span', { class: 'muted' }, 'What we saw: '), el('code', {}, i.seen)); li.append(p); }
  if (i.why || i.why_url) {
    const p = el('p', { class: 'r-why' });
    p.append(el('span', { class: 'muted' }, 'Why it matters: '), document.createTextNode(`${i.why || ''} `));
    if (i.why_url) p.append(out(i.why_url, 'source', 'The source for this, in a new tab'));
    li.append(p);
  }
  if (i.fix) {
    const p = el('p', { class: 'r-fix' });
    p.append(el('span', { class: 'muted' }, 'Fix: '), document.createTextNode(`${i.fix} `));
    const links = i.links || [];
    const tip = (l) => l.tip || `${l.text}'s own pricing page, in a new tab`;
    if (links.some((l) => l.note)) {
      // row 6596: with a dated price, one option a line: the name links its pricing page, the price follows
      li.append(p);
      const ul = el('ul', { class: 'r-options' });
      for (const l of links) { const o = el('li'); o.append(out(l.url, l.text, tip(l))); if (l.note) o.append(document.createTextNode(`: ${l.note}`)); ul.append(o); }
      li.append(ul);
      return li;
    }
    links.forEach((l, n) => { if (n) p.append(document.createTextNode(' · ')); p.append(out(l.url, l.text, tip(l))); });
    li.append(p);
  }
  return li;
}

// -> the report element; call .update(geo, extra) to redraw it with the later results
export function reportView(scan, { pack = '', pricing = '/pricing' } = {}) {
  const root = el('section', { class: 'report', 'aria-labelledby': 'report-h' });
  let state = { geo: null, extra: null, geoFailed: false };
  function draw() {
    const r = buildReport(scan, state.geo, state.extra, state.links);
    const titles = Object.fromEntries(r.sections.map((s) => [s.id, s.title]));
    root.replaceChildren();
    root.append(el('h2', { id: 'report-h' }, `Your report: ${r.counts.todo ? `${r.counts.todo} thing${r.counts.todo === 1 ? '' : 's'} to fix` : 'nothing to fix found'}${r.pending.geo && !state.geoFailed ? ' so far' : ''}`));
    const intro = el('p', { class: 'status-line' }, 'Most harm first, and the cheapest fix first among equals. No score: each line says what we saw, why it matters and the fix.');
    root.append(intro);
    if (r.pending.geo && !state.geoFailed) root.append(el('p', { class: 'muted', role: 'status' }, 'Still checking: AI search readiness, outside tools, tags, store links and the certificate (up to a minute).'));
    if (r.todo.length) {
      const ol = el('ol', { class: 'r-todo' });
      for (const i of r.todo) ol.append(line({ ...i, sectionTitle: titles[i.section] }, { withSection: true }));
      root.append(ol);
    }
    for (const s of r.sections) {
      const det = el('details', { class: 'r-section', id: `report-${s.id}` });
      if (s.items.length) det.setAttribute('open', '');
      det.append(el('summary', {}, `${s.title}: ${s.items.length || 'nothing found'}${s.id === 'ai' && s.more ? `, and ${s.more} more in the pack` : ''}`));
      det.append(el('p', { class: 'muted' }, s.blurb));
      // Row 6568: say what the key check read, so "nothing found" is not read as "not checked".
      if (s.id === 'broken' && r.keys_checked && !r.keys_checked.found) {
        const n = Math.max(0, r.keys_checked.scripts - 1);
        det.append(el('p', { class: 'muted', title: 'Known secret key formats (payment, email, cloud, code hosting, AI and database keys) in the page and the scripts it serves from its own address. Scripts from other addresses are not read.' }, `No secret keys found in the page and ${n} of its own script${n === 1 ? '' : 's'} and stylesheets.`));
      }
      if (s.items.length) { const ul = el('ul', { class: 'r-list' }); for (const i of s.items) ul.append(line(i)); det.append(ul); }
      else if ((s.id === 'ai' && r.pending.geo) || (s.id !== 'ai' && s.id !== 'broken' && r.pending.extra)) det.append(el('p', { class: 'muted' }, state.geoFailed ? 'Not checked this time.' : 'Still checking.'));
      root.append(det);
    }
    if (!r.pending.extra && !r.extra_read) root.append(el('p', { class: 'muted' }, 'The page could not be read a second time, so dead tags, store links and the certificate were not checked.'));
    const buy = el('p', { class: 'r-buy' });
    if (pack) { buy.append(document.createTextNode('Every item, with the page, the line seen and the files to paste, is in the ')); buy.append(el('a', { href: pack, title: 'The exit-plan pack for this site' }, 'exit-plan pack')); buy.append(document.createTextNode('. ')); }
    buy.append(el('a', { href: pricing, title: 'Plans, including Pro, which checks a saved website every week' }, 'Pro'), document.createTextNode(' checks a saved website every week, so a new end date or vulnerability shows up without another scan.'));
    root.append(buy);
  }
  draw();
  root.update = (geo, extra) => { state = { ...state, geo: geo || null, extra: extra || null }; draw(); };
  root.links = (links) => { state = { ...state, links: links || null }; draw(); };   // row 6597
  root.failed = () => { state = { ...state, geoFailed: true }; draw(); };
  return root;
}
