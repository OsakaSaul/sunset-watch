// Row 6260: the move tracker (Team plan). Pick something that is ending, from a finding in the team's projects or from the
// calendar, and follow every project of the team that uses it until the scans no longer find it.
//   GET    /projects/api/moves                    the team's moves with every project's state, and what could be moved
//   GET    /projects/api/moves/calendar?q=        APIs on the calendar (scheduled or ended) whose name or id matches q
//   POST   /projects/api/moves                    { key, end_date? } start a move (key from the list, or api:<id> from the calendar)
//   POST   /projects/api/moves/<id>/share         { on } a read-only link to this one move; off stops it at once
//   DELETE /projects/api/moves/<id>               stop tracking it (the owner of the team or whoever started it)
//   GET    /projects/api/moves/export.csv         every move, a line per project;  /projects/api/moves/<id>/export.csv one move
//   GET    /projects/share/move/<token>           the read-only page;  /projects/share/move/<token>/export.csv its CSV
// The state of a project is read, never set by hand: its last scan, and the Fix-it pull requests (fixit_prs).
// One page view is one request to the Worker (the page and its script are static files); nothing polls.
import { apiError, htmlResponse, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { randomToken, sha256Hex } from '../lib/crypto.js';
import { isoDate, nowIso } from '../lib/time.js';
import { esc } from '../emails/common.js';
import { upgradeError } from '../lib/plan.js';
import { MAX_OPEN_MOVES, MOVES_PAGE, STATE_TIPS, STATE_WORDS, moveRecord, moveRows, movesCsv, shortOwner, subjectKey, subjectOfItem, subjectOfService } from '../lib/moves.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^(api|runtime|package|library):[^\s]{1,250}$/;
const noStore = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' };
const TEAM_ONLY = 'Tracking a move across every project of a team comes with Team.';

// ---- the team -------------------------------------------------------------------------------------------------------

/** The team a signed-in person belongs to: its owner id and the people in it (owner first), or null. */
export async function teamOf(ctx, sub) {
  if (!sub) return null;
  let ownerId = sub.plan === 'team' ? sub.id : null;
  if (!ownerId) {
    const o = await ctx.db.prepare("SELECT o.id FROM team_members m JOIN subscribers o ON o.id = m.owner_id AND o.plan = 'team' WHERE m.email = ? ORDER BY o.id LIMIT 1").bind(String(sub.email || '').toLowerCase()).first();
    ownerId = o ? o.id : null;
  }
  return ownerId ? teamById(ctx, ownerId) : null;
}

export async function teamById(ctx, ownerId) {
  const people = (await ctx.db.prepare('SELECT id, email, plan FROM subscribers WHERE id = ? OR email IN (SELECT email FROM team_members WHERE owner_id = ?) ORDER BY id = ? DESC, id').bind(ownerId, ownerId, ownerId).all()).results;
  const owner = people.find((p) => p.id === ownerId);
  return { ownerId, active: Boolean(owner && owner.plan === 'team'), people };
}

/** Every repository, website and dependency-file project of the team, with its owner's address. */
export async function teamProjects(ctx, team) {
  const ids = team.people.map((p) => p.id);
  if (!ids.length) return [];
  const emailOf = new Map(team.people.map((p) => [p.id, p.email]));
  const rows = (await ctx.db.prepare(`SELECT id, subscriber_id, kind, name, target, result_json, checked_at, watched, fixit_enabled FROM projects WHERE subscriber_id IN (${ids.map(() => '?').join(',')}) AND kind NOT IN ('vendor', 'game') ORDER BY id`).bind(...ids).all()).results;
  return rows.map((p) => ({ ...p, owner: emailOf.get(p.subscriber_id) || '' }));
}

/** Fix-it pull requests of the team's repositories. */
export async function teamPrs(ctx, team) {
  const ids = team.people.map((p) => p.id);
  if (!ids.length) return [];
  return (await ctx.db.prepare(`SELECT repo, api_id, number, state FROM fixit_prs WHERE repo IN (SELECT lower(target) FROM projects WHERE kind = 'repo' AND subscriber_id IN (${ids.map(() => '?').join(',')}))`).bind(...ids).all()).results;
}

// ---- moves ----------------------------------------------------------------------------------------------------------

const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
export const moveOf = (row) => ({ ...row, subject: parse(row.subject_json, {}), track: parse(row.track_json, {}), reminded: parse(row.reminded_json, []) });

/**
 * Reads a move against the team's projects, saves what changed (the tracking, a finish, a project found again) and
 * returns its view. A move is finished once every project in it is checked gone; that writes its dated record.
 */
export async function refreshMove(ctx, move, projects, prs) {
  const today = isoDate(ctx);
  const iso = nowIso(ctx);
  const res = moveRows(move, projects, prs, { today });
  const stmts = [];
  let finishedAt = move.finished_at || null;
  if (res.changed) stmts.push(ctx.db.prepare('UPDATE moves SET track_json = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(res.track), iso, move.id));
  if (res.finished && !move.finished_at) {
    // The day of the last scan that found it gone: the record is dated by the evidence, not by when this ran.
    finishedAt = res.rows.map((r) => r.gone_at || '').sort().pop() || iso;
    const prev = await ctx.db.prepare('SELECT hash FROM move_records WHERE subscriber_id = ? ORDER BY id DESC LIMIT 1').bind(move.subscriber_id).first();
    const record = moveRecord({ ...move, track: res.track }, res, { finishedAt, prevHash: prev?.hash || null });
    const text = JSON.stringify(record);
    const hash = await sha256Hex(`${prev?.hash || ''}${text}`);
    stmts.push(ctx.db.prepare('UPDATE moves SET finished_at = ?, updated_at = ? WHERE id = ?').bind(finishedAt, iso, move.id));
    stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO move_records (subscriber_id, move_id, record_json, hash, prev_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(move.subscriber_id, move.id, text, hash, prev?.hash || null, iso));
  } else if (!res.finished && move.finished_at && res.rows.some((r) => r.state !== 'gone' && r.state !== 'removed')) {
    // Found again after it finished: the move opens again. The dated record of the finish stays as it was.
    finishedAt = null;
    stmts.push(ctx.db.prepare('UPDATE moves SET finished_at = NULL, updated_at = ? WHERE id = ?').bind(iso, move.id));
  }
  if (stmts.length) await ctx.db.batch(stmts);
  return { ...res, finished_at: finishedAt };
}

const viewOf = (m, res, { share = false } = {}) => ({
  id: m.id, title: m.title, subject: m.subject, end_date: m.end_date || null, end_date_source: m.subject.date_source || (m.end_date ? 'announced' : null),
  days_left: res.days_left, reminder: res.reminder, totals: res.totals, places_left: res.places_left,
  finished_at: res.finished_at || null, created_at: m.created_at, started_by: share ? shortOwner(m.started_by) : m.started_by,
  share_url: !share && m.share_token ? `https://scriptsold.com/projects/share/move/${m.share_token}` : null,
  rows: res.rows.map((r) => ({ ...r, owner: share ? shortOwner(r.owner) : r.owner, state_words: STATE_WORDS[r.state] })),
});

/** What the team could start a move on: every ending thing its projects' last scans found, grouped. */
export function candidatesOf(projects, openKeys) {
  const by = new Map();
  for (const p of projects) {
    let list = [];
    try { list = p.result_json ? JSON.parse(p.result_json).items || [] : []; } catch { list = []; }
    for (const it of list) {
      const s = subjectOfItem(it);
      if (!s) continue;
      const key = subjectKey(s);
      const c = by.get(key) || { key, subject: s, title: s.name, end_date: s.date || null, projects: new Set(), status: it.status };
      c.projects.add(p.id);
      by.set(key, c);
    }
  }
  return [...by.values()].map((c) => ({ key: c.key, kind: c.subject.kind, title: c.title, end_date: c.end_date, status: c.status, projects: c.projects.size, move_id: openKeys.get(c.key) || null }))
    .sort((a, b) => (a.end_date || '9999') .localeCompare(b.end_date || '9999') || b.projects - a.projects || a.title.localeCompare(b.title));
}

async function signedTeam(ctx, request, { write = false } = {}) {
  if (write && !sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const sub = await sessionSubscriber(ctx, request);
  if (!sub) return { response: apiError(401, 'Sign in to see your team\'s moves.') };
  const team = await teamOf(ctx, sub);
  if (!team || !team.active) return { response: json(upgradeError(TEAM_ONLY, 'team'), 403) };
  return { sub, team };
}

async function teamMoves(ctx, team) {
  return (await ctx.db.prepare('SELECT * FROM moves WHERE subscriber_id = ? ORDER BY finished_at IS NOT NULL, end_date IS NULL, end_date, id').bind(team.ownerId).all()).results.map(moveOf);
}

async function listMoves(ctx, request) {
  const t = await signedTeam(ctx, request);
  if (t.response) return t.response;
  const [projects, prs, moves] = await Promise.all([teamProjects(ctx, t.team), teamPrs(ctx, t.team), teamMoves(ctx, t.team)]);
  const views = [];
  for (const m of moves) views.push(viewOf(m, await refreshMove(ctx, m, projects, prs)));
  const openKeys = new Map(moves.filter((m) => !m.finished_at).map((m) => [subjectKey(m.subject), m.id]));
  const owner = t.team.people.find((p) => p.id === t.team.ownerId);
  return json({
    ok: true, email: t.sub.email, team: { owner: owner?.email || '', people: t.team.people.length, projects: projects.length },
    can_stop_all: t.sub.id === t.team.ownerId, moves: views, candidates: candidatesOf(projects, openKeys), page: MOVES_PAGE,
  }, 200, noStore);
}

async function searchCalendar(ctx, request, url) {
  const t = await signedTeam(ctx, request);
  if (t.response) return t.response;
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 60);
  if (q.length < 2) return apiError(400, 'Type at least 2 letters of the API\'s name.');
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const rows = (await ctx.db.prepare("SELECT id, name, status, date FROM services WHERE status IN ('scheduled', 'ended') AND (lower(name) LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\') ORDER BY date IS NULL, date, name LIMIT 20").bind(like, like).all()).results;
  return json({ ok: true, results: rows.map((s) => ({ key: `api:${s.id}`, title: subjectOfService(s).name, status: s.status, end_date: s.date || null })) }, 200, noStore);
}

async function startMove(ctx, request) {
  const t = await signedTeam(ctx, request, { write: true });
  if (t.response) return t.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const key = String(body.value.key || '');
  if (!KEY_RE.test(key)) return apiError(400, 'Pick something that is ending from the list or the calendar.');
  const yourDate = body.value.end_date ? String(body.value.end_date) : '';
  const today = isoDate(ctx);
  if (yourDate && (!DATE_RE.test(yourDate) || Number.isNaN(Date.parse(yourDate)) || yourDate < '2000-01-01' || yourDate > '2099-12-31')) return apiError(400, 'Give the end date as a date, like 2027-06-30.');
  const [projects, prs, moves] = await Promise.all([teamProjects(ctx, t.team), teamPrs(ctx, t.team), teamMoves(ctx, t.team)]);
  const open = moves.filter((m) => !m.finished_at);
  const same = open.find((m) => subjectKey(m.subject) === key);
  if (same) return json({ error: 'This move is already being tracked.', move_id: same.id }, 409);
  if (open.length >= MAX_OPEN_MOVES) return apiError(429, `A team tracks up to ${MAX_OPEN_MOVES} open moves at a time. Stop one that no longer matters first.`);
  // From a finding in the team's projects, or (an API) from the calendar.
  let subject = null;
  for (const p of projects) {
    let list = [];
    try { list = p.result_json ? JSON.parse(p.result_json).items || [] : []; } catch { list = []; }
    for (const it of list) { const s = subjectOfItem(it); if (s && subjectKey(s) === key) { subject = { ...s, source: 'finding' }; break; } }
    if (subject) break;
  }
  if (!subject && key.startsWith('api:')) {
    const s = await ctx.db.prepare("SELECT id, name, status, date FROM services WHERE id = ? AND status IN ('scheduled', 'ended', 'moved')").bind(key.slice(4)).first();
    if (s) subject = { ...subjectOfService(s), source: 'calendar' };
  }
  if (!subject) return apiError(404, 'None of your team\'s projects has that at its last scan, and it is not on the calendar.');
  // The announced date wins; a date of your own is kept only when none is announced (a deprecated package has none).
  const endDate = subject.date || yourDate || null;
  subject.date_source = subject.date ? 'announced' : yourDate ? 'yours' : null;
  const iso = nowIso(ctx);
  const ins = await ctx.db.prepare('INSERT INTO moves (subscriber_id, started_by, subject_json, title, end_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *').bind(t.team.ownerId, t.sub.email, JSON.stringify(subject), `Move off ${subject.name}`.slice(0, 200), endDate, iso, iso).first();
  const m = moveOf(ins);
  const res = await refreshMove(ctx, m, projects, prs);
  return json({ ok: true, move: viewOf(m, res), not_used: res.rows.length === 0, today }, 201, noStore);
}

async function teamMove(ctx, t, id) {
  const row = await ctx.db.prepare('SELECT * FROM moves WHERE id = ? AND subscriber_id = ?').bind(Number(id), t.team.ownerId).first();
  return row ? moveOf(row) : null;
}

async function shareMove(ctx, request, id) {
  const t = await signedTeam(ctx, request, { write: true });
  if (t.response) return t.response;
  const body = await readJson(request);
  if (body.response) return body.response;
  const m = await teamMove(ctx, t, id);
  if (!m) return apiError(404, 'There is no such move in your team.');
  const token = body.value.on === true ? m.share_token || randomToken() : null;
  await ctx.db.prepare('UPDATE moves SET share_token = ?, updated_at = ? WHERE id = ?').bind(token, nowIso(ctx), m.id).run();
  return json({ ok: true, share_url: token ? `https://scriptsold.com/projects/share/move/${token}` : null }, 200, noStore);
}

async function stopMove(ctx, request, id) {
  const t = await signedTeam(ctx, request, { write: true });
  if (t.response) return t.response;
  const m = await teamMove(ctx, t, id);
  if (!m) return apiError(404, 'There is no such move in your team.');
  if (t.sub.id !== t.team.ownerId && t.sub.email !== m.started_by) return apiError(403, 'Only the team\'s owner or whoever started this move can stop it.');
  // A finished move's dated record stays in move_records (and in the evidence packs); only the tracking goes.
  await ctx.db.prepare('DELETE FROM moves WHERE id = ?').bind(m.id).run();
  return json({ ok: true }, 200, noStore);
}

const csvResponse = (csv, name) => new Response(csv, { headers: { ...noStore, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'move';

async function exportMoves(ctx, request, id) {
  const t = await signedTeam(ctx, request);
  if (t.response) return t.response;
  const [projects, prs] = await Promise.all([teamProjects(ctx, t.team), teamPrs(ctx, t.team)]);
  const moves = id ? [await teamMove(ctx, t, id)].filter(Boolean) : await teamMoves(ctx, t.team);
  if (id && !moves.length) return apiError(404, 'There is no such move in your team.');
  const list = [];
  for (const m of moves) list.push(viewOf(m, await refreshMove(ctx, m, projects, prs)));
  return csvResponse(movesCsv(list, { generatedAt: nowIso(ctx) }), id ? `scriptsold-${slug(moves[0].title)}-${isoDate(ctx)}.csv` : `scriptsold-moves-${isoDate(ctx)}.csv`);
}

// ---- the read-only link -----------------------------------------------------------------------------------------------

const gone = () => htmlResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not shared</title></head><body><p>This link is not shared any more, or never was.</p></body></html>', 404, noStore);

export function renderMovePage(v, { base }) {
  const days = v.days_left === null ? 'No end date' : v.days_left < 0 ? `Ended ${-v.days_left} day${v.days_left === -1 ? '' : 's'} ago` : `${v.days_left} day${v.days_left === 1 ? '' : 's'} left`;
  const rows = v.rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.owner)}</td><td><span class="mv-state mv-${esc(r.state)}" title="${esc(STATE_TIPS[r.state])}">${esc(STATE_WORDS[r.state])}</span></td><td class="num">${r.state === 'gone' || r.state === 'removed' ? 0 : r.places}</td><td>${r.pr?.url ? `<a href="${esc(r.pr.url)}" rel="noopener nofollow" target="_blank" title="Open the pull request on GitHub">#${esc(r.pr.number)}</a>` : r.pr ? `#${esc(r.pr.number)}` : ''}</td><td>${r.checked_at ? esc(r.checked_at.slice(0, 10)) : ''}</td></tr>`).join('');
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(v.title)}: move tracker</title>
<link rel="stylesheet" href="/scan/styles.css"><link rel="stylesheet" href="/projects/projects.css"><link rel="stylesheet" href="/projects/moves/moves.css"></head>
<body class="moves-page"><main id="main-content">
<h1>${esc(v.title)}</h1>
<p class="muted">${v.end_date ? `Ends ${esc(v.end_date)}${v.end_date_source === 'yours' ? ' (a date the team set)' : ''}. ` : ''}${esc(days)}. ${v.finished_at ? `Finished on ${esc(v.finished_at.slice(0, 10))}: every project was checked gone.` : `${v.totals.gone} of ${v.rows.filter((r) => r.state !== 'removed').length} project${v.rows.length === 1 ? '' : 's'} moved, ${v.places_left} place${v.places_left === 1 ? '' : 's'} left in the code.`}</p>
${v.rows.length ? `<div class="tablewrap"><table class="mv-table"><caption>Every project of the team that uses it</caption><thead><tr><th scope="col">Project</th><th scope="col">Owner</th><th scope="col">State</th><th scope="col" title="Places in the code the last scan found">Places left</th><th scope="col">Pull request</th><th scope="col">Last scan</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p>No project of the team used it at its last scan.</p>'}
<p class="small"><a href="${esc(base)}/export.csv" download title="Download this move as a CSV file">Download CSV</a></p>
<p class="muted small">A read-only page. The state of each project comes from its last Scriptsold scan and from Fix-it pull requests, never from someone ticking a box. Owners are shown by the part of their address before the @. Started ${esc((v.created_at || '').slice(0, 10))}. The team can turn this link off at any time.</p>
<p class="small"><a href="https://scriptsold.com/" title="Scriptsold home page">Made with Scriptsold</a></p>
</main></body></html>`;
  return htmlResponse(body, 200, noStore);
}

async function sharedMove(ctx, token, rest) {
  if (!TOKEN_RE.test(token)) return gone();
  const row = await ctx.db.prepare('SELECT * FROM moves WHERE share_token = ?').bind(token).first();
  if (!row) return gone();
  const team = await teamById(ctx, row.subscriber_id);
  if (!team.active) return gone();
  const m = moveOf(row);
  const [projects, prs] = await Promise.all([teamProjects(ctx, team), teamPrs(ctx, team)]);
  const v = viewOf(m, await refreshMove(ctx, m, projects, prs), { share: true });
  if (rest === 'export.csv') return csvResponse(movesCsv([v], { generatedAt: nowIso(ctx) }), `scriptsold-${slug(m.title)}.csv`);
  if (rest) return gone();
  return renderMovePage(v, { base: `/projects/share/move/${token}` });
}

// ---- the evidence pack ------------------------------------------------------------------------------------------------

/** moves.json for a project's exit-plan evidence pack: the dated records of the finished moves it was part of. */
export async function moveFilesFor(ctx, p) {
  const owner = await ctx.db.prepare("SELECT s.id FROM subscribers s WHERE s.id = ? AND s.plan = 'team' UNION SELECT m.owner_id FROM team_members m JOIN subscribers me ON me.email = m.email WHERE me.id = ?").bind(p.subscriber_id, p.subscriber_id).all();
  const ids = owner.results.map((r) => r.id);
  if (!ids.length) return [];
  const rows = (await ctx.db.prepare(`SELECT record_json, hash, prev_hash, created_at FROM move_records WHERE subscriber_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).bind(...ids).all()).results;
  const records = [];
  for (const r of rows) {
    const rec = parse(r.record_json, null);
    if (rec && (rec.projects || []).some((x) => x.project_id === p.id)) records.push({ ...rec, record_hash: r.hash, recorded_at: r.created_at });
  }
  if (!records.length) return [];
  return [{ name: 'moves.json', data: `${JSON.stringify({ schema: 'scriptsold-move-records', version: 1, project: p.name, note: 'Each record is SHA-256 hash-chained to the team\'s previous one: record_hash = SHA-256(prev_hash + the record as JSON, without record_hash and recorded_at).', records }, null, 2)}\n` }];
}

// ---- routes -----------------------------------------------------------------------------------------------------------

export async function routeMoves(ctx, request, path) {
  const m = request.method;
  if (path === '/projects/api/moves' && m === 'GET') return listMoves(ctx, request);
  if (path === '/projects/api/moves' && m === 'POST') return startMove(ctx, request);
  if (path === '/projects/api/moves/calendar' && m === 'GET') return searchCalendar(ctx, request, new URL(request.url));
  if (path === '/projects/api/moves/export.csv' && m === 'GET') return exportMoves(ctx, request, null);
  let x = /^\/projects\/api\/moves\/(\d{1,12})(?:\/(share|export\.csv))?$/.exec(path);
  if (x) {
    if (!x[2] && m === 'DELETE') return stopMove(ctx, request, x[1]);
    if (x[2] === 'share' && m === 'POST') return shareMove(ctx, request, x[1]);
    if (x[2] === 'export.csv' && m === 'GET') return exportMoves(ctx, request, x[1]);
    return apiError(405, 'That method is not allowed here.');
  }
  x = /^\/projects\/share\/move\/([^/]+)(?:\/(export\.csv))?\/?$/.exec(path);
  if (x && (m === 'GET' || m === 'HEAD')) return sharedMove(ctx, x[1], x[2] || null);
  if (path.startsWith('/projects/api/moves')) return apiError(404, 'There is no such address.');
  return null;
}
