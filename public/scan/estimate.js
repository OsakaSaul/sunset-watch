// Row 5950 (served at /scan/estimate.js): how much work an upgrade is, per finding and per project. Rules and counts only: no number here is guessed
// by a model. Each estimate carries the reasons it was built from, and "unknown" where we hold no data (a runtime's or a
// package's own breaking changes: we keep no changelogs for them). Used by the Scan page, the projects page and the PDF.

export const BANDS = [
  { id: 'lt1h', label: 'under 1 h', lo: 0, hi: 1 },
  { id: '1-4h', label: '1-4 h', lo: 1, hi: 4 },
  { id: '1-2d', label: '1-2 days', lo: 8, hi: 16 },
  { id: 'more', label: 'more', lo: 16, hi: null },
];
// The tooltip text: the rules, in full.
export const RULES = 'How the estimate is made (rules and counts, nothing guessed): an API starts at under 1 h when drop-in code or a "small change" replacement exists, at 1-4 h when the replacement is a rewrite or none is on record. A runtime starts at under 1 h within its release line, 1-4 h one major line behind, 1-2 days two to four behind, more beyond. A package starts at under 1 h (newer major) or 1-4 h (deprecated). Then one band more for 3+ call lines or 2+ files, two more for 10+ lines or 5+ files, and one more when fields the old API returned have no equivalent. Breaking changes are listed only from data we hold; otherwise they say unknown.';

const clampBand = (i) => BANDS[Math.max(0, Math.min(BANDS.length - 1, i))];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const major = (v) => { const m = /^v?(\d+)/.exec(String(v ?? '').trim()); return m ? Number(m[1]) : null; };

// Call sites -> extra bands. sites = { files, lines } or null when not counted.
function siteStep(sites, what = 'call') {
  if (!sites || !Number.isFinite(sites.lines)) return { step: 0, why: `${what} sites not counted` };
  const files = Math.max(1, Number(sites.files) || 1);
  const lines = Number(sites.lines);
  const where = `${plural(lines, `${what} line`)} in ${plural(files, 'file')}`;
  if (lines >= 10 || files >= 5) return { step: 2, why: `${where}: two bands more (10+ lines or 5+ files)` };
  if (lines >= 3 || files >= 2) return { step: 1, why: `${where}: one band more (3+ lines or 2+ files)` };
  return { step: 0, why: where };
}

const finish = (i, reasons, breaking, extra) => ({ band: clampBand(i).label, bandId: clampBand(i).id, reasons, breaking, ...extra });

// An API call. options: the replacement options on record for the API ([{ kind, name, effort, effort_why, missing }]).
export function estimateApi({ status, date, sites = null, options = [], dropIn = false }, todayIso) {
  const reasons = [];
  let i;
  const best = options.find((o) => o.effort === 'small change') || options.find((o) => o.effort) || null;
  if (dropIn) { i = 0; reasons.push('drop-in replacement code exists for the call found'); }
  else if (best && best.effort === 'small change') { i = 0; reasons.push(`${best.name}: small change${best.effort_why ? ` (${best.effort_why})` : ''}`); }
  else if (best) { i = 1; reasons.push(`${best.name}: ${best.effort}${best.effort_why ? ` (${best.effort_why})` : ''}`); }
  else { i = 1; reasons.push('no replacement on record: the vendor notice names the way forward'); }
  const s = siteStep(sites);
  i += s.step;
  reasons.push(s.why);
  let breaking = null;
  const missing = best && Array.isArray(best.missing) ? best.missing.map((m) => (typeof m === 'string' ? m : m.field)).filter(Boolean) : [];
  if (best) {
    breaking = [];
    if (missing.length) {
      breaking.push(`${plural(missing.length, 'field')} the old API returned ${missing.length === 1 ? 'has' : 'have'} no equivalent: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ', ...' : ''}`);
      i += 1;
      reasons.push('one band more: code that reads those fields must change');
    }
    if (best.effort_why) breaking.push(best.effort_why);
  }
  const ended = status === 'ended' || (date && todayIso && date <= todayIso);
  const note = ended ? 'Already stopped: calls fail now. Upgrade now.' : status === 'moved' ? 'Still answers for now at the old address; move before the vendor removes it.' : `Still answers today${date ? `; it ends ${date}` : ''}. Nothing breaks before then: upgrade before that date.`;
  return finish(i, reasons, breaking, { sites, oldButWorking: !ended, note, until: ended ? null : date || null });
}

// A runtime or framework version. latestCycle: the newest release line (from endoflife.date).
export function estimateRuntime({ product, version, latestCycle, status, eol }, todayIso) {
  const reasons = [];
  const a = major(version);
  const b = major(latestCycle);
  let i;
  if (a === null || b === null) { i = 1; reasons.push('release lines are not numbered, so the distance is not counted: 1-4 h to start'); }
  else {
    const d = Math.max(0, b - a);
    i = d === 0 ? 0 : d === 1 ? 1 : d <= 4 ? 2 : 3;
    reasons.push(d === 0 ? `already on the newest release line (${latestCycle})` : `${plural(d, 'major release line')} behind (${version} to ${latestCycle})`);
  }
  const breaking = null;   // unknown: no changelog held
  const ended = status === 'ended' || (eol && todayIso && eol <= todayIso);
  const note = ended
    ? `Past its end of life${eol ? ` (${eol})` : ''}: no more security fixes. Upgrade now.`
    : `Still supported${eol ? ` until ${eol}` : ''}. It works today: upgrading now is optional; plan it before that date.`;
  return finish(i, reasons, breaking, { sites: null, oldButWorking: !ended, note, until: ended ? null : eol || null, product });
}

// A package. status: deprecated | behind. sites = { files, lines } of its imports when counted.
export function estimatePackage({ status, version, latest, replacement = null, sites = null }) {
  const reasons = [];
  let i;
  if (status === 'deprecated') { i = 1; reasons.push(replacement ? `deprecated; the maintainer names ${replacement} instead` : 'deprecated; no replacement named by the maintainer'); }
  else {
    const a = major(version);
    const b = major(latest);
    const d = a !== null && b !== null ? Math.max(0, b - a) : null;
    i = d !== null && d >= 2 ? 1 : 0;
    reasons.push(d === null ? 'newer major available' : `${plural(d, 'major version')} behind (${version} to ${latest})`);
  }
  const s = siteStep(sites, 'import');
  i += s.step;
  reasons.push(s.why);
  const note = status === 'deprecated'
    ? 'Deprecated, but this version still installs and runs; it gets no more fixes. Upgrading now is optional unless it breaks.'
    : 'Works today; the newer major has changes you have not taken. Upgrading now is optional.';
  return finish(i, reasons, null, { sites, oldButWorking: true, note, until: null });
}

// A stored project item (src/lib/project-check.js) -> an estimate, or null for items that need no work.
// replacements: { apis: { id: [options] } }.
export function estimateItem(item, replacements, todayIso) {
  if (!item) return null;
  if (item.kind === 'api' && ['ended', 'scheduled', 'moved'].includes(item.status)) {
    return estimateApi({ status: item.status, date: item.date || null, sites: item.sites || null, options: replacements?.apis?.[item.key.replace(/^api:/, '')] || [] }, todayIso);
  }
  if (item.kind === 'runtime' && ['ended', 'scheduled'].includes(item.status)) {
    const latest = /newest is ([^.;]+)/.exec(item.note || '')?.[1] || null;
    return estimateRuntime({ product: item.name, version: item.version, latestCycle: latest || item.version, status: item.status, eol: item.date || null }, todayIso);
  }
  if (item.kind === 'package' && ['deprecated', 'behind'].includes(item.status)) {
    return estimatePackage({ status: item.status, version: item.version, latest: item.latest || null, replacement: /^use (.+)$/.exec(item.fix || '')?.[1] || null, sites: item.sites || null });
  }
  return null;
}

// The project total: summed hour ranges, and how many must move now versus can wait.
export function projectTotal(estimates) {
  const list = estimates.filter(Boolean);
  if (!list.length) return null;
  let lo = 0;
  let hi = 0;
  let open = false;
  for (const e of list) {
    const b = BANDS.find((x) => x.id === e.bandId);
    lo += b.lo;
    if (b.hi === null) open = true; else hi += b.hi;
  }
  const now = list.filter((e) => !e.oldButWorking).length;
  const wait = list.length - now;
  const dates = list.map((e) => e.until).filter(Boolean).sort();
  const hours = (h) => (h >= 8 ? `${Math.round(h / 8 * 10) / 10} days` : `${h} h`);
  const range = open ? `${hours(lo)} or more` : lo === hi ? `about ${hours(hi)}` : `${hours(lo)} to ${hours(hi)}`;
  const verdict = now
    ? `${plural(now, 'item')} must move now (already stopped or past end of life)${wait ? `; ${plural(wait, 'other')} ${wait === 1 ? 'is' : 'are'} old but working and can wait` : ''}.`
    : `Nothing here has stopped working: upgrading now is optional${dates.length ? `; plan it before ${dates[0]}` : ''}.`;
  return { lo, hi: open ? null : hi, text: `Estimated work in all: ${range} for ${plural(list.length, 'finding')}. ${verdict}`, now, wait };
}

// One line for text, tooltips and the PDF.
export const estimateLine = (e) => (e ? `Estimated work: ${e.band}. ${e.reasons.join('; ')}. Breaking changes: ${e.breaking === null ? 'unknown (no changelog held)' : e.breaking.length ? e.breaking.join('; ') : 'none on record'}. ${e.note}` : '');

// The estimate as a small block for a result card: the band, and the reasons in a tooltip and a line that opens.
export function estimateBlock(e, doc = globalThis.document) {
  if (!e || !doc) return null;
  const d = doc.createElement('details');
  d.className = 'estimate';
  const why = `${e.reasons.join('; ')}. Breaking changes: ${e.breaking === null ? 'unknown (no changelog held)' : e.breaking.length ? e.breaking.join('; ') : 'none on record'}.`;
  const s = doc.createElement('summary');
  s.title = `Why: ${why} ${RULES}`;
  s.textContent = `Estimated work: ${e.band}`;
  const p = doc.createElement('p');
  p.className = 'small';
  p.textContent = `${why} ${e.note}`;
  d.append(s, p);
  return d;
}

// Distinct files and lines from a list of { path, line } places.
export function sitesOf(locs) {
  const files = new Set();
  const lines = new Set();
  for (const l of locs || []) { files.add(l.path || ''); lines.add(`${l.path || ''}:${l.line || 0}`); }
  return { files: files.size, lines: lines.size };
}
