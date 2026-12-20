// Row 5950 (served at /scan/estimate.js): how much work an upgrade is, per finding and per project. Rules and counts only: no number here is guessed
// by a model. Each estimate carries the reasons it was built from, and "unknown" where we hold no data. Used by the Scan
// page, the projects page, the PDF, the MCP scan_repository answer and the Fix-it pull requests.
// Row 6041: every estimate also says its size (small, medium, large) with the hours, the files it touches, the breaking
// changes with links to the runtime's or package's own release notes (breaking.js), and one plain line: "Upgrade now" or
// "Can wait until <date>", driven by the end-of-life or shutdown date.
import { breakingBetween, notesUrl } from './breaking.js';

export const BANDS = [
  { id: 'lt1h', label: 'under 1 h', lo: 0, hi: 1 },
  { id: '1-4h', label: '1-4 h', lo: 1, hi: 4 },
  { id: '1-2d', label: '1-2 days', lo: 8, hi: 16 },
  { id: 'more', label: 'more', lo: 16, hi: null },
];
// The tooltip text: the rules, in full.
export const RULES = 'How the estimate is made (rules and counts, nothing guessed): an API starts at under 1 h when drop-in code or a "small change" replacement exists, at 1-4 h when the replacement is a rewrite or none is on record. A runtime starts at under 1 h on its newest line, 1-4 h one major line behind, 1-2 days two to four behind, more beyond; when only the minor line differs (Python 3.8 to 3.15), under 1 h for one or two lines, 1-4 h for three to six, 1-2 days beyond. A package starts at under 1 h (one major behind; for 0.x versions a minor step counts as a major) or 1-4 h (two or more behind, or deprecated). Then one band more for 3+ call lines or 2+ files, two more for 10+ lines or 5+ files, and one more when fields the old API returned have no equivalent. Breaking changes come only from the runtime or package release notes, linked; otherwise they say unknown. "Upgrade now" means it already stopped or is past end of life; "Can wait until" gives the date it does.';

const SIZE = { lt1h: 'small', '1-4h': 'medium', '1-2d': 'large', more: 'large' };
const clampBand = (i) => BANDS[Math.max(0, Math.min(BANDS.length - 1, i))];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const parts = (v) => { const m = /^v?(\d+)(?:\.(\d+))?/.exec(String(v ?? '').trim()); return m ? [Number(m[1]), m[2] === undefined ? null : Number(m[2])] : null; };
// The distance between two versions: in major lines, or in minor lines when the major is the same (Python 3.8 to 3.15;
// 0.x packages, where a minor step is a breaking one). null when either is not numbered.
export function distance(from, to) {
  const a = parts(from);
  const b = parts(to);
  if (!a || !b) return null;
  if (b[0] !== a[0]) return { n: Math.max(0, b[0] - a[0]), unit: 'major' };
  if (a[1] === null || b[1] === null) return { n: 0, unit: 'major' };
  return { n: Math.max(0, b[1] - a[1]), unit: 'minor' };
}
const lines = (d, what) => `${plural(d.n, `${d.unit} ${what}`)} behind`;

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

// verdict: the plain "upgrade now / can wait" line. until: the date it can wait until (null = now, or no date on record).
const verdictOf = (oldButWorking, until) => (!oldButWorking ? 'Upgrade now' : until ? `Can wait until ${until}` : 'Can wait');
const finish = (i, reasons, breaking, extra) => {
  const b = clampBand(i);
  const files = Array.isArray(extra.files) ? [...new Set(extra.files.filter(Boolean))] : [];
  return { band: b.label, bandId: b.id, size: SIZE[b.id], effort: `${SIZE[b.id]} (${b.label})`, reasons, breaking, links: [], ...extra, files, verdict: verdictOf(extra.oldButWorking, extra.until) };
};

// An API call. options: the replacement options on record for the API ([{ kind, name, effort, effort_why, missing }]).
export function estimateApi({ status, date, sites = null, options = [], dropIn = false, files = [] }, todayIso) {
  const reasons = [];
  let i;
  const best = options.find((o) => o.effort === 'small change') || options.find((o) => o.effort) || null;
  if (dropIn) { i = 0; reasons.push('drop-in replacement code exists for the call found'); }
  else if (best && best.effort === 'small change') { i = 0; reasons.push(`${best.name}: small change`); }
  else if (best) { i = 1; reasons.push(`${best.name}: ${best.effort}`); }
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
  return finish(i, reasons, breaking, { sites, oldButWorking: !ended, note, until: ended ? null : date || null, files });
}

// A runtime or framework version. latestCycle: the newest release line (from endoflife.date). target: the line an upgrade
// moves to (Fix-it picks the lowest one still supported; see src/lib/fixit-upgrade.js), else the newest. files: where the
// version is pinned (".nvmrc", "engines.node in package.json", ...).
export function estimateRuntime({ product, version, latestCycle, target = null, status, eol, files = [] }, todayIso) {
  const reasons = [];
  const to = target || latestCycle;
  const d = distance(version, to);
  let i;
  if (!d) { i = 1; reasons.push('release lines are not numbered, so the distance is not counted: 1-4 h to start'); }
  else if (d.n === 0) { i = 0; reasons.push(target ? `the release line to move to is ${to}` : `already on the newest release line (${latestCycle})`); }
  else {
    i = d.unit === 'major' ? (d.n === 1 ? 1 : d.n <= 4 ? 2 : 3) : d.n <= 2 ? 0 : d.n <= 6 ? 1 : 2;
    reasons.push(`${lines(d, 'release line')} (${version} to ${to})`);
  }
  // Breaking changes: the removals on record (breaking.js) in every release line crossed, each with its release notes, and
  // the target line's own release notes. Unknown when the runtime's notes are not on record.
  const cyc = (v) => { const m = /^v?(\d+)(?:\.(\d+))?/.exec(String(v || '')); return m ? (m[2] === undefined || ['nodejs'].includes(product) ? m[1] : `${m[1]}.${m[2]}`) : null; };
  const fromLine = cyc(version);
  const toLine = cyc(to);
  const crossed = fromLine && toLine ? breakingBetween(product, fromLine, toLine) : [];
  const targetNotes = toLine ? notesUrl(product, toLine) : null;
  const breaking = crossed.length || targetNotes ? crossed.map((b) => `${b.what} (since ${b.in}: ${notesUrl(product, b.in) || 'release notes'})`) : null;
  const links = [...new Set([...crossed.map((b) => notesUrl(product, b.in)), targetNotes].filter(Boolean))];
  const ended = status === 'ended' || (eol && todayIso && eol <= todayIso);
  const note = ended
    ? `Past its end of life${eol ? ` (${eol})` : ''}: no more security fixes. Upgrade now.`
    : `Still supported${eol ? ` until ${eol}` : ''}. It works today: upgrading now is optional; plan it before that date.`;
  return finish(i, reasons, breaking, { sites: null, oldButWorking: !ended, note, until: ended ? null : eol || null, product, links, files, target: to || null });
}

// A package. status: deprecated | behind. sites = { files, lines } of its imports when counted.
// notes: the package's own changelog or release notes page (from its registry record), when it names one.
export function estimatePackage({ status, version, latest, replacement = null, sites = null, notes = null, files = [], target = null }) {
  const reasons = [];
  let i;
  let majors = 0;
  if (status === 'deprecated') { i = 1; reasons.push(replacement ? `deprecated; the maintainer names ${replacement} instead` : 'deprecated; no replacement named by the maintainer'); }
  else {
    const d = distance(version, latest);
    const n = d ? (d.unit === 'major' || parts(version)[0] === 0 ? d.n : 0) : null;
    i = n !== null && n >= 2 ? 1 : 0;
    majors = n || 0;
    reasons.push(!d ? 'newer major available' : `${lines(d, 'version')} (${version} to ${latest})`);
  }
  const s = siteStep(sites, 'import');
  i += s.step;
  reasons.push(s.why);
  const note = status === 'deprecated'
    ? 'Deprecated, but this version still installs and runs; it gets no more fixes. Upgrading now is optional unless it breaks.'
    : 'Works today; the newer major has changes you have not taken. Upgrading now is optional.';
  // The breaking changes are the package's own: linked, never summarised from memory. Unknown without a notes page.
  const breaking = notes ? [status === 'deprecated' ? `the maintainer's notes say what changes: ${notes}` : `${plural(Math.max(1, majors), 'major version')} to cross; each one's breaking changes are in the package's release notes: ${notes}`] : null;
  return finish(i, reasons, breaking, { sites, oldButWorking: true, note, until: null, links: notes ? [notes] : [], files, target: target || latest || null });
}

// A stored project item (src/lib/project-check.js) -> an estimate, or null for items that need no work.
// replacements: { apis: { id: [options] } }.
export function estimateItem(item, replacements, todayIso) {
  if (!item) return null;
  if (item.kind === 'api' && ['ended', 'scheduled', 'moved'].includes(item.status)) {
    return estimateApi({ status: item.status, date: item.date || null, sites: item.sites || null, options: replacements?.apis?.[item.key.replace(/^api:/, '')] || [], files: item.where ? [String(item.where).replace(/:\d+$/, '')] : [] }, todayIso);
  }
  if (item.kind === 'runtime' && ['ended', 'scheduled'].includes(item.status)) {
    const latest = /newest is ([^.;]+)/.exec(item.note || '')?.[1] || null;
    return estimateRuntime({ product: item.name, version: item.version, latestCycle: latest || item.version, target: item.target || null, status: item.status, eol: item.date || null, files: item.where ? [item.where] : [] }, todayIso);
  }
  if (item.kind === 'package' && ['deprecated', 'behind'].includes(item.status)) {
    return estimatePackage({ status: item.status, version: item.version, latest: item.latest || null, replacement: /^use (.+)$/.exec(item.fix || '')?.[1] || null, sites: item.sites || null, notes: item.notes || null, files: item.where ? [item.where] : [] });
  }
  return null;
}

// The project total: summed hour ranges, and how many must move now versus can wait.
export function projectTotal(estimates) {
  const list = estimates.filter(Boolean);
  if (!list.length) return null;
  const sum = (xs) => {
    let lo = 0;
    let hi = 0;
    let open = false;
    for (const e of xs) { const b = BANDS.find((x) => x.id === e.bandId); lo += b.lo; if (b.hi === null) open = true; else hi += b.hi; }
    return { lo, hi: open ? null : hi };
  };
  const hours = (h) => { if (h < 8) return `${h} h`; const d = Math.round((h / 8) * 10) / 10; return `${d} day${d === 1 ? '' : 's'}`; };
  const range = ({ lo, hi }) => (hi === null ? `${hours(lo)} or more` : lo === 0 && hi <= 1 ? 'under 1 h' : lo === hi ? `about ${hours(hi)}` : `${hours(lo)} to ${hours(hi)}`);
  const nowList = list.filter((e) => !e.oldButWorking);
  const waitList = list.filter((e) => e.oldButWorking);
  const all = sum(list);
  const dates = waitList.map((e) => e.until).filter(Boolean).sort();
  const parts = [`Estimated work in all: ${range(all)} for ${plural(list.length, 'finding')} (a day is 8 hours).`];
  if (nowList.length) parts.push(`Upgrade now: ${plural(nowList.length, 'item')}, ${range(sum(nowList))} (already stopped or past end of life).`);
  if (waitList.length) parts.push(`${nowList.length ? 'Can wait' : 'Nothing here has stopped working, so upgrading now is optional'}: ${plural(waitList.length, 'item')}, ${range(sum(waitList))}, old but working${dates.length ? `; plan it before ${dates[0]}` : ''}.`);
  return { lo: all.lo, hi: all.hi, text: parts.join(' '), now: nowList.length, wait: waitList.length };
}

const breakingText = (e) => (e.breaking === null ? 'unknown (no release notes on record)' : e.breaking.length ? e.breaking.join('; ') : `none on our list${e.links?.length ? `; read the release notes: ${e.links.join(' ')}` : ''}`);
const filesText = (e) => (e.files?.length ? ` Files touched: ${e.files.join(', ')}.` : '');

// One line for text, tooltips and the PDF.
export const estimateLine = (e) => (e ? `${e.verdict}. Estimated work: ${e.effort}. ${e.reasons.join('; ')}.${filesText(e)} Breaking changes: ${breakingText(e)}. ${e.note}` : '');

// The same as structured fields, for the MCP answer and the JSON a project page reads.
export const estimateFields = (e) => (e ? { verdict: e.verdict, effort: e.size, hours: e.band, files_touched: e.files, breaking_changes: e.breaking, release_notes: e.links, why: e.reasons, note: e.note } : null);

// The estimate as a small block for a result card: the band, and the reasons in a tooltip and a line that opens.
export function estimateBlock(e, doc = globalThis.document) {
  if (!e || !doc) return null;
  const d = doc.createElement('details');
  d.className = 'estimate';
  const why = `${e.reasons.join('; ')}.${filesText(e)} Breaking changes: ${breakingText(e)}.`;
  const s = doc.createElement('summary');
  s.title = `Why: ${why} ${RULES}`;
  s.textContent = `${e.verdict} · Estimated work: ${e.effort}`;
  const p = doc.createElement('p');
  p.className = 'small';
  p.textContent = `${why} ${e.note}`;
  d.append(s, p);
  if (e.links?.length) {
    const ul = doc.createElement('ul');
    ul.className = 'small estimate-links';
    for (const u of e.links) {
      const li = doc.createElement('li');
      const a = doc.createElement('a');
      a.href = u;
      a.rel = 'noopener';
      a.target = '_blank';
      a.title = 'The release notes this breaking-change list comes from, on the publisher\'s own site.';
      a.textContent = `Release notes: ${u.replace(/^https:\/\//, '')}`;
      li.append(a);
      ul.append(li);
    }
    d.append(ul);
  }
  return d;
}

// Distinct files and lines from a list of { path, line } places.
export function sitesOf(locs) {
  const files = new Set();
  const lines = new Set();
  for (const l of locs || []) { files.add(l.path || ''); lines.add(`${l.path || ''}:${l.line || 0}`); }
  return { files: files.size, lines: lines.size };
}
