// Row 6043: the Fleet report. Every project of one account (repositories, websites, dependency files) on one page:
// a risk score per project, totals by kind of finding, the 10 riskiest findings across the fleet, the dates that fall
// in the next 12 months, and the upgrade estimate per project. Built only from the stored checks (nothing is looked up).
import { withEstimates } from './project-estimate.js';
import { projectRisk, openFindings } from './project-risk.js';
import { RULES as SCORE_RULES } from '../../public/scan/score.js';
import { forecast, fromProject } from '../../public/scan/forecast.js';   // row 6067: Prescience across the fleet
import { lanesOfForecast } from './project-futures.js';

// [key, column title, tooltip]. Each finding counts in one column only.
export const CATEGORIES = [
  ['dead', 'Dead API', 'An API the code calls has already shut down.'],
  ['ending', 'Shutting down', 'An API, runtime or library with an end date still ahead, or an API that moved to a new address.'],
  ['eol', 'End of life', 'A runtime, framework or library past its end of life.'],
  ['vulnerable', 'Vulnerable', 'A version with known vulnerabilities (OSV.dev; the ones on the CISA list of exploited vulnerabilities count most).'],
  ['abandoned', 'Deprecated or abandoned', 'A package or library its maintainers mark deprecated or abandoned.'],
  ['behind', 'Just behind', 'Still supported, but a major version or more behind its latest release.'],
];
const WHY = Object.fromEntries(SCORE_RULES.map(([r, , w]) => [r, w]));

export function categoryOf(i) {
  if (i.kind === 'api') return i.status === 'ended' ? 'dead' : i.status === 'scheduled' || i.status === 'moved' ? 'ending' : null;
  if (i.status === 'ended') return 'eol';
  if (i.status === 'scheduled') return 'ending';
  if (i.status === 'vulnerable') return 'vulnerable';
  if (i.status === 'deprecated') return 'abandoned';
  if (i.status === 'behind') return 'behind';
  return null;
}

const KIND = { repo: 'Repository', site: 'Website', manifest: 'Dependency files' };
const label = (i) => `${i.name}${i.version ? ` ${i.version}` : ''}`;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// projects: rows of the projects table. today: 'YYYY-MM-DD'. -> the report, as plain data (the page, the drawer and the PDF
// all read this one shape).
export function fleetReport(projects, today) {
  const until = addDays(today, 365);
  const rows = [];
  const totals = Object.fromEntries(CATEGORIES.map(([k]) => [k, 0]));
  const findings = [];
  const timeline = [];
  let lo = 0;
  let hi = 0;
  let open = false;
  let anyEstimate = false;
  const futureItems = [];   // row 6067
  for (const p of projects) {
    const r = p.result_json ? JSON.parse(p.result_json) : null;
    const est = withEstimates(r ? r.items : [], r?.checked_at);
    const items = est.items;
    const cats = Object.fromEntries(CATEGORIES.map(([k]) => [k, 0]));
    for (const i of items) {
      const c = categoryOf(i);
      if (!c) continue;
      cats[c] += 1;
      totals[c] += 1;
      const risk = projectRisk([i]);
      const line = risk.lines[0];
      findings.push({ project: p.name, project_id: p.id, category: c, status: i.status, what: label(i), date: i.date || '', url: i.url || '', note: i.note || '', fix: i.fix || '', points: risk.points, why: line ? WHY[line.rule] || line.why : '' });
      if (i.date && /^\d{4}-\d{2}-\d{2}$/.test(i.date) && i.date >= today && i.date <= until) timeline.push({ date: i.date, project: p.name, project_id: p.id, what: label(i), status: i.status, url: i.url || '', fix: i.fix || '' });
    }
    if (r) for (const it of fromProject({ items, checked_at: r.checked_at || p.checked_at })) futureItems.push({ ...it, key: `${p.id}:${it.key}`, name: `${it.name}`, where: p.name });
    if (est.total) { anyEstimate = true; lo += est.total.lo; if (est.total.hi === null) open = true; else hi += est.total.hi; }
    rows.push({
      id: p.id, name: p.name, kind: p.kind, kind_label: KIND[p.kind] || p.kind, target: p.target,
      checked_at: p.checked_at || null,
      risk_score: r ? projectRisk(items).score : null,
      open_findings: r ? openFindings(items) : null,
      categories: cats,
      estimate: est.total ? { lo: est.total.lo, hi: est.total.hi, text: est.total.text } : null,
    });
  }
  // The riskiest first: most points, then the nearest date, then the name.
  findings.sort((a, b) => b.points - a.points || (a.date || '9999').localeCompare(b.date || '9999') || a.what.localeCompare(b.what));
  timeline.sort((a, b) => a.date.localeCompare(b.date) || a.what.localeCompare(b.what));
  rows.sort((a, b) => (a.risk_score ?? 101) - (b.risk_score ?? 101) || a.name.localeCompare(b.name));
  const scored = rows.filter((x) => x.risk_score !== null);
  return {
    generated_on: today,
    projects: rows,
    totals,
    fleet_score: scored.length ? Math.round(scored.reduce((s, x) => s + x.risk_score, 0) / scored.length) : null,
    top: findings.filter((f) => f.points > 0).slice(0, 10),
    timeline,
    // Row 6067: the chance each thing across the fleet stops working within 6, 12 and 24 months, in three lanes.
    futures: futureItems.length ? lanesOfForecast(forecast(futureItems, { today })) : null,
    // Only when at least one project has an estimate (row 6041); otherwise the column is left out.
    estimate: anyEstimate ? { lo, hi: open ? null : hi, text: hoursRange(lo, open ? null : hi) } : null,
  };
}

export function hoursRange(lo, hi) {
  const h = (n) => { if (n < 8) return `${n} h`; const d = Math.round((n / 8) * 10) / 10; return `${d} day${d === 1 ? '' : 's'}`; };
  if (hi === null) return `${h(lo)} or more`;
  if (lo === hi) return `about ${h(hi)}`;
  return `${h(lo)} to ${h(hi)}`;
}
