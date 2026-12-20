// Row 6067: the "Futures" view, three lanes (Dies for sure / Likely / Safe for now), drawn the same way on the project
// page, the fleet page and /prescience. Input: { today, model, project, quiet, lanes: { sure|likely|safe: { total, items } } }
// (src/lib/project-futures.js shape; lanesOf() turns a forecast() result into it).
import { LANES, pct, reasonText } from './forecast.js';

const PER_LANE = { sure: 30, likely: 30, safe: 15 };
export function lanesOf(f) {
  const lanes = {};
  for (const k of Object.keys(PER_LANE)) lanes[k] = { total: f.lanes[k].length, items: f.lanes[k].slice(0, PER_LANE[k]) };
  return { today: f.today, model: f.model, project: f.project, quiet: f.quiet, lanes };
}

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const chance = (x) => `${pct(x.m6)} · ${pct(x.m12)} · ${pct(x.m24)}`;
const CHANCE_TIP = 'Chance it stops working or stops being supported within 6, 12 and 24 months';

function bar(x) {
  const b = el('span', { class: 'fbar', title: `${pct(x.m24)} within 24 months`, 'aria-hidden': 'true' });
  const fill = el('span', { class: 'fbar-fill' });
  fill.style.width = `${Math.round(x.m24 * 100)}%`;   // CSSOM, which the style-src 'self' policy allows (a style attribute it blocks)
  b.append(fill);
  return b;
}

// -> <section class="futures-view">
export function renderFutures(fu, { heading = 'Futures', level = 'h4', moreHref = null } = {}) {
  const sec = el('section', { class: 'futures-view', 'aria-label': heading });
  if (!fu) return sec;
  sec.append(el(level, { title: 'How likely each thing is to stop working or stop being supported, and when' }, heading));
  const head = el('p', { class: 'futures-head' });
  head.append(document.createTextNode('Chance something here stops working or stops being supported: '), el('strong', { title: CHANCE_TIP }, `${pct(fu.project.m6)} in 6 months, ${pct(fu.project.m12)} in 12, ${pct(fu.project.m24)} in 24`), document.createTextNode('.'));
  if (fu.quiet) head.append(document.createTextNode(` ${fu.quiet} more item${fu.quiet === 1 ? '' : 's'} show no sign.`));
  sec.append(head);
  const grid = el('div', { class: 'futures' });
  for (const k of ['sure', 'likely', 'safe']) {
    const L = fu.lanes[k];
    const lane = el('div', { class: `lane lane-${k}` });
    lane.append(el('h5', { title: LANES[k].tip }, `${LANES[k].title} (${L.total})`));
    if (!L.items.length) lane.append(el('p', { class: 'muted small' }, 'Nothing here.'));
    const ul = el('ul');
    for (const i of L.items) {
      const li = el('li');
      const top = el('p', { class: 'f-top' });
      top.append(el('strong', {}, `${i.name}${i.version ? ` ${i.version}` : ''}`), document.createTextNode(' '), el('span', { class: 'chance', title: CHANCE_TIP }, chance(i)));
      if (i.where) top.append(el('span', { class: 'muted small', title: 'Where it was found' }, ` in ${i.where}`));
      if (i.breaks_on) top.append(el('span', { class: 'muted small', title: 'The published date it ends' }, ` breaks ${i.breaks_on}`));
      li.append(top, bar(i));
      const why = el('p', { class: 'small f-why' });
      i.reasons.forEach((r, n) => {
        if (n) why.append(document.createTextNode('; '));
        why.append(document.createTextNode(reasonText(r)));
        if (r.url) { why.append(document.createTextNode(' ')); why.append(el('a', { href: r.url, rel: 'noopener nofollow', target: '_blank', title: 'Open the dated source for this reason in a new tab' }, 'Source')); }
      });
      li.append(why);
      if (i.fix) li.append(el('p', { class: 'small f-fix', title: 'What to move to' }, `Fix: ${i.fix}`));
      if (i.estimate) li.append(el('p', { class: 'small muted', title: 'Estimated work, from rules and counts' }, `Estimated work: ${i.estimate.effort}`));
      ul.append(li);
    }
    lane.append(ul);
    if (L.total > L.items.length) lane.append(el('p', { class: 'muted small' }, `And ${L.total - L.items.length} more.`));
    grid.append(lane);
  }
  sec.append(grid);
  const foot = el('p', { class: 'muted small' }, `${fu.model}, as of ${fu.today}. Every percentage comes from published rules and the dated signs shown. `);
  foot.append(el('a', { href: moreHref || '/prescience#method', title: 'How the forecast works, and how it did on APIs that really died' }, 'How it works'));
  sec.append(foot);
  return sec;
}

export const FUTURES_CSS = `.futures-view{margin:1rem 0}.futures{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:.8rem}.futures .lane{border:1px solid var(--line,#d8dbe3);border-radius:10px;padding:.7rem .8rem;border-top:5px solid #9aa3b5}.futures .lane-sure{border-top-color:#d93025}.futures .lane-likely{border-top-color:#e8a100}.futures .lane-safe{border-top-color:#1e8e3e}.futures ul{list-style:none;margin:0;padding:0}.futures li{padding:.45rem 0;border-bottom:1px solid var(--line,#eceef3)}.futures li:last-child{border-bottom:0}.futures .f-top{margin:0}.futures .chance{font-variant-numeric:tabular-nums;font-weight:600}.fbar{display:block;height:6px;background:#eceef3;border-radius:3px;margin:.3rem 0;overflow:hidden}.fbar-fill{display:block;height:100%;background:linear-gradient(90deg,#e8a100,#d93025)}.lane-safe .fbar-fill{background:#1e8e3e}.f-why,.f-fix{margin:.15rem 0}.futures-head{margin:.3rem 0 .7rem}`;
