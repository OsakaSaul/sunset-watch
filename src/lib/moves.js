// Row 6260: the move tracker (Team plan). Pure logic, no database: what a move is about, which items of a project's last
// scan still belong to it, the state of each project, the reminder due, the CSV, and the dated record of a finished move.
// A project's state comes from its scans and from Fix-it pull requests (fixit_prs), never from a box someone ticks:
//   not_started   the last scan still finds it, and no Fix-it pull request is open or merged for it
//   pr_open       a Fix-it pull request for it is open
//   merged        the Fix-it pull request was merged; the next scan confirms it is gone
//   gone          the project was in the move and its last scan no longer finds it ("checked gone")
//   removed       the project was in the move and has since been deleted from Scriptsold
export const STATES = ['not_started', 'pr_open', 'merged', 'gone', 'removed'];
export const STATE_WORDS = {
  not_started: 'Not started',
  pr_open: 'Pull request open',
  merged: 'Merged, waiting for the next scan',
  gone: 'Checked: gone',
  removed: 'Project deleted',
};
export const STATE_TIPS = {
  not_started: 'The last scan of this project still finds it, and no Fix-it pull request for it is open.',
  pr_open: 'A Fix-it pull request that makes the change is open in this repository.',
  merged: 'The Fix-it pull request was merged. The next scan of the project confirms the old code is gone.',
  gone: 'The last scan of this project no longer finds it.',
  removed: 'This project was part of the move and was deleted from Scriptsold since; it no longer counts.',
};
export const THRESHOLDS = [60, 30, 7];
export const MAX_OPEN_MOVES = 50;
export const MOVES_PAGE = 'https://scriptsold.com/projects/moves/';
const LIB_ATTENTION = new Set(['ended', 'scheduled', 'deprecated', 'vulnerable']);
const RUNTIME_NAMES = { nodejs: 'Node.js', python: 'Python', php: 'PHP', ruby: 'Ruby', go: 'Go', java: 'Java', dotnet: '.NET', django: 'Django', rails: 'Ruby on Rails', laravel: 'Laravel', react: 'React', angular: 'Angular', vue: 'Vue', 'spring-boot': 'Spring Boot' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const runtimeName = (product) => RUNTIME_NAMES[product] || product;
const libId = (key) => String(key || '').replace(/^(lib|plugin):/, '').replace(/@[^@]*$/, '');
const cycleOf = (it) => (/Release line ([^;.\s]+)/.exec(it.note || '') || [])[1] || String(it.version || '').replace(/^[^0-9]*/, '').split('.')[0] || '';
export const pkgFixitId = (eco, name) => `pkg-${eco}-${String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`.slice(0, 60);

/** The move a finding stands for, or null when it is not something that ends. */
export function subjectOfItem(it) {
  if (!it || !it.kind) return null;
  if (it.kind === 'api' && /^api:/.test(it.key || '') && ['ended', 'scheduled', 'moved'].includes(it.status)) {
    const id = it.key.slice(4);
    return { kind: 'api', id, name: it.name, fixit_id: id, date: DATE_RE.test(it.date || '') ? it.date : null };
  }
  if (it.kind === 'runtime' && (it.status === 'ended' || it.status === 'scheduled') && DATE_RE.test(it.date || '')) {
    const cycle = cycleOf(it);
    return { kind: 'runtime', product: it.name, cycle, name: `${runtimeName(it.name)} ${cycle}`.trim(), date: it.date, fixit_id: `runtime-${it.name}` };
  }
  if (it.kind === 'package' && it.status === 'deprecated' && it.eco && it.name) {
    return { kind: 'package', eco: it.eco, id: it.name, name: `${it.name} (${it.eco})`, fixit_id: pkgFixitId(it.eco, it.name), date: null };
  }
  if (it.kind === 'library' && LIB_ATTENTION.has(it.status) && /^(lib|plugin):/.test(it.key || '')) {
    return { kind: 'library', id: libId(it.key), name: String(it.name || libId(it.key)).replace(/\s+[0-9][^ ]*$/, ''), date: DATE_RE.test(it.date || '') && it.status !== 'vulnerable' ? it.date : null, fixit_id: null };
  }
  return null;
}

/** The move for an API from the calendar (a services row). */
export const subjectOfService = (s) => ({ kind: 'api', id: s.id, name: /\bAPIs?\b/.test(s.name) ? s.name : `${s.name} API`, fixit_id: s.id, date: DATE_RE.test(s.date || '') ? s.date : null });

/** One key per move subject: the same ending thing started twice is the same move. */
export function subjectKey(s) {
  if (s.kind === 'api') return `api:${s.id}`;
  if (s.kind === 'runtime') return `runtime:${s.product}@${s.date}`;
  if (s.kind === 'package') return `package:${s.eco}:${s.id}`;
  return `library:${s.id}`;
}

/** True when this item of a scan still belongs to the move. A runtime counts while a release line ending on or before
 *  the move's date is pinned, so moving from Node.js 18 to 22 takes the project out of the move. */
export function itemMatches(s, it) {
  if (!it) return false;
  if (s.kind === 'api') return it.key === `api:${s.id}`;
  if (s.kind === 'runtime') return it.kind === 'runtime' && it.name === s.product && (it.status === 'ended' || it.status === 'scheduled') && DATE_RE.test(it.date || '') && it.date <= s.date;
  if (s.kind === 'package') return it.kind === 'package' && it.eco === s.eco && it.name === s.id && it.status === 'deprecated';
  if (s.kind === 'library') return it.kind === 'library' && libId(it.key) === s.id && LIB_ATTENTION.has(it.status);
  return false;
}

/** Places left in the code: the lines that call an API when the scan counted them, else one per matching item. */
export function placesOf(hits) {
  let lines = 0;
  let files = 0;
  for (const h of hits) {
    if (h.sites && Number.isFinite(h.sites.lines) && h.sites.lines > 0) { lines += h.sites.lines; files += h.sites.files || 0; } else { lines += 1; files += 1; }
  }
  return { places: lines, files };
}

export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** The reminder threshold crossed for this end date today (the nearest one only), or null. */
export function thresholdDue(endDate, today) {
  if (!DATE_RE.test(endDate || '')) return null;
  const left = daysBetween(today, endDate);
  if (left < 0) return null;
  return [...THRESHOLDS].sort((a, b) => a - b).find((n) => left <= n) || null;
}

const items = (p) => {
  if (!p.result_json) return [];
  try { return JSON.parse(p.result_json).items || []; } catch { return []; }
};
const prKey = (repo, id) => `${String(repo || '').toLowerCase()}|${id}`;
const prUrl = (repo, n) => (/^[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(repo) && n ? `https://github.com/${repo}/pull/${n}` : null);

/**
 * Every project's row in a move, and the move's updated tracking.
 * projects: the team's projects ({ id, name, kind, target, result_json, checked_at, owner, fixit_enabled }).
 * prs: fixit_prs rows of the team's repositories.
 */
export function moveRows(move, projects, prs, { today }) {
  const s = move.subject;
  const track = { ...(move.track || {}) };
  const byPr = new Map(prs.map((r) => [prKey(r.repo, r.api_id), r]));
  const rows = [];
  let changed = false;
  for (const p of projects) {
    const hits = items(p).filter((it) => itemMatches(s, it));
    const t = track[p.id];
    if (!hits.length && !t) continue;
    const { places, files } = placesOf(hits);
    const pr = p.kind === 'repo' && s.fixit_id ? byPr.get(prKey(p.target, s.fixit_id)) : null;
    let state;
    if (!hits.length) state = 'gone';
    else if (pr && pr.state === 'merged') state = 'merged';
    else if (pr && pr.state === 'open') state = 'pr_open';
    else state = 'not_started';
    if (!t) { track[p.id] = { name: p.name, first_seen: p.checked_at || null, places_at_start: places, gone_at: null }; changed = true; }
    const tr = track[p.id];
    if (state === 'gone' && !tr.gone_at) { tr.gone_at = p.checked_at || today; changed = true; }
    if (state !== 'gone' && tr.gone_at) { tr.gone_at = null; tr.came_back = p.checked_at || today; changed = true; }
    if (tr.name !== p.name) { tr.name = p.name; changed = true; }
    rows.push({
      project_id: p.id, name: p.name, kind: p.kind, owner: p.owner || '', state, places, files, places_at_start: tr.places_at_start ?? places,
      pr: pr ? { number: pr.number, state: pr.state, url: prUrl(p.target, pr.number) } : null,
      fixit: p.kind === 'repo' ? Boolean(p.fixit_enabled) : null,
      checked_at: p.checked_at || null, gone_at: tr.gone_at || null, first_seen: tr.first_seen || null,
      where: hits.map((h) => h.where).filter(Boolean).slice(0, 3),
    });
  }
  const live = new Set(projects.map((p) => String(p.id)));
  for (const [id, tr] of Object.entries(track)) if (!live.has(String(id))) rows.push({ project_id: Number(id), name: tr.name || `Project ${id}`, kind: '', owner: '', state: 'removed', places: 0, files: 0, places_at_start: tr.places_at_start || 0, pr: null, fixit: null, checked_at: null, gone_at: tr.gone_at || null, first_seen: tr.first_seen || null, where: [] });
  rows.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.places - a.places || a.name.localeCompare(b.name));
  const counted = rows.filter((r) => r.state !== 'removed');
  const totals = Object.fromEntries(STATES.map((k) => [k, rows.filter((r) => r.state === k).length]));
  const finished = counted.length > 0 && counted.every((r) => r.state === 'gone');
  const days_left = DATE_RE.test(move.end_date || '') ? daysBetween(today, move.end_date) : null;
  return {
    rows, track, changed, totals, finished,
    places_left: counted.reduce((n, r) => n + (r.state === 'gone' ? 0 : r.places), 0),
    days_left, reminder: thresholdDue(move.end_date, today),
  };
}

const csvCell = (v) => { let x = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(x)) x = `'${x}`; return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };

/** One CSV over the given moves: a line per project per move. */
export function movesCsv(list, { generatedAt }) {
  const lines = [['move', 'ends', 'days_left', 'project', 'owner', 'state', 'places_left', 'places_at_start', 'pull_request', 'last_scan', 'checked_gone_on', 'started_on', 'finished_on']];
  for (const m of list) {
    if (!m.rows.length) lines.push([m.title, m.end_date || '', m.days_left ?? '', '', '', 'no project uses it at the last scan', 0, 0, '', '', '', (m.created_at || '').slice(0, 10), (m.finished_at || '').slice(0, 10)]);
    for (const r of m.rows) lines.push([m.title, m.end_date || '', m.days_left ?? '', r.name, r.owner, STATE_WORDS[r.state], r.places, r.places_at_start, r.pr?.url || (r.pr ? `#${r.pr.number}` : ''), (r.checked_at || '').slice(0, 10), (r.gone_at || '').slice(0, 10), (m.created_at || '').slice(0, 10), (m.finished_at || '').slice(0, 10)]);
  }
  lines.push([`Generated ${generatedAt} by Scriptsold (${MOVES_PAGE}). States come from each project's last scan and from Fix-it pull requests.`]);
  return `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** The dated record of a finished move, for the evidence pack. */
export function moveRecord(move, result, { finishedAt, prevHash }) {
  return {
    schema: 'scriptsold-move-record', version: 1,
    move: { title: move.title, subject: move.subject, end_date: move.end_date || null, started_on: move.created_at, started_by: move.started_by },
    finished_at: finishedAt,
    projects: result.rows.filter((r) => r.state !== 'removed').map((r) => ({ project_id: r.project_id, name: r.name, first_seen: r.first_seen, places_at_start: r.places_at_start, checked_gone_on: r.gone_at, pull_request: r.pr?.url || null })),
    removed_projects: result.rows.filter((r) => r.state === 'removed').map((r) => r.name),
    prev_hash: prevHash || null,
    note: 'Finished means the last scan of every project in the move no longer found it. Scriptsold reads dependency files and code; a call it cannot see (built at run time, or in a file it does not read) is not counted.',
  };
}

/** Only the part of an address before the @, for the read-only link. */
export const shortOwner = (email) => String(email || '').split('@')[0];
