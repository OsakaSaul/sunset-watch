// Row 6067: Prescience for a saved project: the "Futures" view (Dies for sure / Likely / Safe for now), from the stored
// check, its vendor health and its Runtime Watch signals. Dated by the check, like the estimates, so a stored result
// reads the same every time. The model is public/scan/forecast.js; this file only shapes it for projects, the share
// page and the PDF.
import { forecast, fromProject, LANES, pct, METHOD, reasonText } from '../../public/scan/forecast.js';
import { estimateLine } from './project-estimate.js';

const PER_LANE = { sure: 30, likely: 30, safe: 15 };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// items: the full stored items (with estimates); -> null before the first check
export function projectFutures(items, { checked_at, vendors = null, signals = null } = {}) {
  if (!checked_at) return null;
  const today = String(checked_at).slice(0, 10);
  return lanesOfForecast(forecast(fromProject({ items, vendors, runtime: signals ? { signals } : null, checked_at }), { today }));
}

// A forecast() result -> the stored shape, at most PER_LANE items per lane (the count stays whole).
export function lanesOfForecast(f) {
  const lanes = {};
  for (const k of Object.keys(PER_LANE)) lanes[k] = { total: f.lanes[k].length, items: f.lanes[k].slice(0, PER_LANE[k]) };
  return { today: f.today, model: f.model, project: f.project, quiet: f.quiet, lanes };
}

export const chanceText = (x) => `${pct(x.m6)} in 6 months, ${pct(x.m12)} in 12, ${pct(x.m24)} in 24`;

// Share page block.
export function futuresHtml(fu) {
  if (!fu) return '';
  const lane = (k) => {
    const L = fu.lanes[k];
    const li = L.items.map((i) => `<li><strong>${esc(i.name)}${i.version ? ` ${esc(i.version)}` : ''}</strong> <span class="chance" title="Chance it stops working or stops being supported">${esc(chanceText(i))}</span>${i.breaks_on ? ` <span class="muted">breaks ${esc(i.breaks_on)}</span>` : ''}<br><span class="small">${i.reasons.map((r) => `${esc(reasonText(r))}${r.url ? ` <a href="${esc(r.url)}" rel="noopener nofollow" title="The dated source for this reason">Source</a>` : ''}`).join('; ')}</span>${i.fix ? `<br><span class="small">Fix: ${esc(i.fix)}</span>` : ''}${i.estimate ? `<br><span class="small muted">${esc(estimateLine(i.estimate))}</span>` : ''}</li>`).join('');
    return `<section class="lane lane-${k}"><h3 title="${esc(LANES[k].tip)}">${esc(LANES[k].title)} (${L.total})</h3>${L.items.length ? `<ul>${li}</ul>` : '<p class="muted small">Nothing here.</p>'}${L.total > L.items.length ? `<p class="muted small">And ${L.total - L.items.length} more.</p>` : ''}</section>`;
  };
  return `<h2 id="futures" title="How likely each thing is to stop working or stop being supported, and when">Futures</h2>
<p class="futures-head">Chance something in this project stops working or stops being supported: <strong>${esc(chanceText(fu.project))}</strong>.${fu.quiet ? ` ${fu.quiet} more item${fu.quiet === 1 ? '' : 's'} show no sign.` : ''}</p>
<div class="futures">${lane('sure')}${lane('likely')}${lane('safe')}</div>
<p class="muted small">${esc(fu.model)}, as of ${esc(fu.today)}. ${esc(METHOD)} <a href="https://scriptsold.com/prescience#method" title="How the forecast works and how it did on APIs that really died">How it works</a>.</p>`;
}

// PDF blocks.
export function futuresBlocks(fu) {
  if (!fu) return [];
  const out = [{ text: 'Futures', size: 13, bold: true, gap: 4 }, { text: `Chance something in this project stops working or stops being supported: ${chanceText(fu.project)}.${fu.quiet ? ` ${fu.quiet} more items show no sign.` : ''}`, size: 10, gap: 6 }];
  for (const k of ['sure', 'likely', 'safe']) {
    const L = fu.lanes[k];
    out.push({ text: `${LANES[k].title} (${L.total})`, size: 11, bold: true, gap: 2 });
    if (!L.items.length) out.push({ text: 'Nothing here.', size: 9, gap: 4 });
    for (const i of L.items) {
      out.push({ text: `${i.name}${i.version ? ` ${i.version}` : ''}${i.where ? ` (${i.where})` : ''}: ${chanceText(i)}${i.breaks_on ? `, breaks ${i.breaks_on}` : ''}`, size: 9, bold: true, gap: 1 });
      out.push({ text: [i.reasons.map((r) => `${reasonText(r)}${r.url ? ` ${r.url}` : ''}`).join('; '), i.fix ? `Fix: ${i.fix}.` : '', estimateLine(i.estimate)].filter(Boolean).join(' '), size: 8, gap: 4 });
    }
    if (L.total > L.items.length) out.push({ text: `And ${L.total - L.items.length} more.`, size: 8, gap: 4 });
  }
  out.push({ text: `${fu.model}, as of ${fu.today}. ${METHOD}`, size: 7, gap: 8 });
  return out;
}
