// Row 6258: the agency view. Every client website of one account on one screen, sorted by what needs doing first, with
// "3 clients have the same problem" groups, and a client-ready PDF per site with the agency's name and logo. Built only
// from the stored weekly checks (src/lib/project-check.js, site kind); nothing is looked up here. Pure functions.
import { checkAddress } from '../api/site-scan.js';
import { withEstimates } from './project-estimate.js';
import { projectRisk } from './project-risk.js';
import { categoryOf, CATEGORIES } from './fleet.js';
import { textPdf } from './pdf.js';

export const MAX_PASTE = 300;
const DAY = 86400000;
const STATUS = { ended: 'Stopped working', scheduled: 'Ending soon', moved: 'Moved', deprecated: 'Abandoned or deprecated', vulnerable: 'Has known security holes', behind: 'Out of date', ok: 'OK' };
const label = (i) => `${i.name}${i.version ? ` ${i.version}` : ''}`;

// Rough time to fix one thing on a website, for planning (hours, low and high). Updating a plugin or theme from the
// dashboard is short; replacing an abandoned one, or a server version, takes longer; an API with a notice is estimated by
// the Scan page's rules (public/scan/estimate.js) instead.
export function siteHours(i) {
  const k = String(i.key || '');
  const s = i.status;
  if (k.startsWith('api:tag-')) return [0.5, 1];
  if (k.startsWith('api:store:')) return [0.25, 0.5];
  if (k.startsWith('cert:')) return [0.5, 1];
  if (k.startsWith('plugin:') || k.startsWith('theme:')) return s === 'behind' ? [0.25, 0.5] : s === 'vulnerable' ? [0.5, 1] : [2, 4];
  if (/^lib:(wordpress|drupal)@/.test(k)) return [1, 2];
  if (/^lib:(php|nginx|apache)@/.test(k)) return [2, 8];
  if (k.startsWith('lib:')) return s === 'behind' ? [0.5, 2] : [1, 4];
  if (i.estimate && /(\d+)-(\d+) h/.test(i.estimate.band || '')) { const m = /(\d+)-(\d+) h/.exec(i.estimate.band); return [Number(m[1]), Number(m[2])]; }
  return [1, 4];
}
// A failed check in plain words: a site behind bot protection turns any outside check away.
export function plainError(e) {
  const t = String(e || '');
  if (/answered (429|403)\b/.test(t)) return 'The site\'s bot protection turned the check away, so nothing could be read. Ask the host or the firewall settings to let ScriptsoldScan read the home page, or check this site by hand.';
  if (/answered 5\d\d/.test(t)) return `${t} The site may be down; it is tried again next week.`;
  return t;
}
const hText = ([lo, hi]) => { const f = (n) => (n < 1 ? `${Math.round(n * 60)} min` : `${n} h`); return lo === hi ? f(lo) : `${f(lo)} to ${f(hi)}`; };

// What can and cannot be seen from outside: on the screen, on every PDF and in the report.
export const LIMITS_TEXT = [
  'Everything here is read from the outside, the way any visitor sees the site: the home page, the files it loads, the addresses its forms send to (opened, never sent to), the public WordPress.org directory, the public certificate logs and the domain registry. We never log in, never test for break-ins and obey robots.txt.',
  'A plugin that leaves no trace on the page (no script, no stylesheet, no visible mark) cannot be seen, so it is not checked. Premium and custom plugins and themes are listed but cannot be judged against WordPress.org.',
  'Each check reads the first 5 plugins seen on the page against WordPress.org, at most 2 themes and 3 app store links.',
];

// A pasted list (one per line, or separated by commas or spaces) -> the sites to add, the lines that are not a website
// address, and how many repeats were dropped.
export function parseSiteList(text) {
  const parts = String(text || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const sites = [];
  const invalid = [];
  const seen = new Set();
  let repeats = 0;
  for (const p of parts.slice(0, MAX_PASTE)) {
    const a = checkAddress(p);
    if (a.error) { invalid.push({ input: p.slice(0, 200), error: a.error }); continue; }
    if (seen.has(a.domain)) { repeats += 1; continue; }
    seen.add(a.domain);
    sites.push({ input: p, url: a.url.toString(), domain: a.domain });
  }
  return { sites, invalid, repeats, over: Math.max(0, parts.length - MAX_PASTE) };
}

// The same problem on several sites: a plugin or theme by its slug and state (whatever the version), a library by its
// name and state, a dead tag by its tag, an ending certificate by its state.
export function problemKey(i) {
  if (String(i.key || '').startsWith('cert:')) return `cert|${i.status}`;
  if (String(i.key || '').startsWith('api:store:')) return `store|${i.status}`;
  const base = String(i.key || '').replace(/@.*$/, '');
  return `${base}|${i.status}`;
}
function problemTitle(i) {
  if (String(i.key || '').startsWith('cert:')) return i.status === 'ended' ? 'Certificate has ended' : 'Certificate ends within 30 days';
  if (String(i.key || '').startsWith('api:store:')) return 'App store link leads nowhere';
  return `${i.name}: ${(STATUS[i.status] || i.status).toLowerCase()}`;
}

// projects: rows of the projects table (only sites are used). changes: rows of project_changes from the last 31 days.
// today: 'YYYY-MM-DD'. -> { generated_on, sites, groups, totals, waiting }
export function clientsView(projects, changes, today) {
  const sites = [];
  const byProblem = new Map();
  const changed = new Map();
  for (const c of changes || []) {
    let j;
    try { j = JSON.parse(c.change_json); } catch { continue; }
    const list = changed.get(c.project_id) || [];
    for (const x of j.changes || []) list.push({ ...x, on: String(c.created_at).slice(0, 10) });
    changed.set(c.project_id, list);
  }
  for (const p of projects.filter((x) => x.kind === 'site')) {
    const r = p.result_json ? JSON.parse(p.result_json) : null;
    const est = withEstimates(r ? r.items : [], r?.checked_at);
    const items = est.items;
    const scored = items.map((i) => ({ i, points: projectRisk([i]).points })).filter((x) => x.points > 0 || ['ended', 'vulnerable'].includes(x.i.status));
    scored.sort((a, b) => b.points - a.points || label(a.i).localeCompare(label(b.i)));
    const cats = Object.fromEntries(CATEGORIES.map(([k]) => [k, 0]));
    for (const { i } of scored) { const c = categoryOf(i); if (c) cats[c] += 1; }
    const todo = scored.map(({ i, points }) => ({ key: i.key, what: label(i), status: i.status, status_words: i.status === 'ended' && i.kind !== 'api' ? 'No longer supported' : STATUS[i.status] || i.status, holes: i.status === 'vulnerable' || /known vulnerabilit/.test(i.note || ''), date: i.date || '', note: i.note || '', fix: i.fix || '', url: i.url || '', points, hours: hText(siteHours(i)), lo: siteHours(i)[0], hi: siteHours(i)[1] }));
    const lo = todo.reduce((n, t) => n + t.lo, 0);
    const hi = todo.reduce((n, t) => n + t.hi, 0);
    const site = {
      id: p.id, name: p.name, target: p.target, watched: Boolean(p.watched),
      checked_at: p.checked_at || null, check_error: p.check_error ? plainError(p.check_error) : null,
      risk_score: r ? projectRisk(items).score : null,
      todo, fix_first: todo.slice(0, 3), categories: cats,
      estimate: todo.length ? hText([Math.round(lo * 4) / 4, Math.round(hi * 4) / 4]) : null,
      notes: r?.notes || [],
      changes: (changed.get(p.id) || []).slice(0, 30),
    };
    sites.push(site);
    for (const { i } of scored) {
      const k = problemKey(i);
      const g = byProblem.get(k) || { key: k, title: problemTitle(i), status: i.status, fix: i.fix || '', url: i.url || '', note: i.note || '', points: 0, sites: [] };
      if (!g.sites.some((s) => s.id === p.id)) g.sites.push({ id: p.id, name: p.name, version: i.version || '' });
      g.points = Math.max(g.points, projectRisk([i]).points);
      byProblem.set(k, g);
    }
  }
  // What needs doing first: the lowest risk score first (100 = nothing to fix); sites never checked go last.
  sites.sort((a, b) => (a.risk_score ?? 101) - (b.risk_score ?? 101) || b.todo.length - a.todo.length || a.name.localeCompare(b.name));
  const groups = [...byProblem.values()].filter((g) => g.sites.length >= 2)
    .sort((a, b) => b.sites.length * b.points - a.sites.length * a.points || a.title.localeCompare(b.title))
    .map((g) => ({ ...g, headline: `${g.sites.length} clients have the same problem` }));
  const totals = Object.fromEntries(CATEGORIES.map(([k]) => [k, sites.reduce((n, s) => n + s.categories[k], 0)]));
  return { generated_on: today, sites, groups, totals, waiting: sites.filter((s) => !s.checked_at).length };
}

const CHANGE_WORDS = { new: 'New', status: 'Changed', date: 'New date', version: 'Updated', gone: 'Fixed or gone', setting: 'Setting changed' };
function changeLine(c) {
  const to = STATUS[c.to] || c.to || '';
  if (c.type === 'version') return `${c.on}: ${c.what} went from ${c.from_version || 'an unknown version'} to ${c.version || 'an unknown version'}${c.to && c.to !== 'ok' ? ` (${to.toLowerCase()})` : ''}.`;
  if (c.type === 'setting') return `${c.on}: ${c.what} changed from ${c.from_version || 'not set'} to ${c.version || 'not set'}. Check that someone on the team made this change.`;   // row 6589
  if (c.type === 'gone') return `${c.on}: ${c.what} is no longer a problem (fixed or removed).`;
  if (c.type === 'status') return `${c.on}: ${c.what} changed from ${(STATUS[c.from] || c.from || '').toLowerCase()} to ${to.toLowerCase()}.`;
  if (c.type === 'date') return `${c.on}: ${c.what} has a new date, ${c.date}.`;
  return `${c.on}: ${CHANGE_WORDS[c.type] || 'New'}: ${c.what}${to ? `, ${to.toLowerCase()}` : ''}${c.date ? ` (${c.date})` : ''}.`;
}

// One client's report, white-label: the agency's name, logo and colour; never our prices.
export function sitePdf(site, brand, today, { sample = false } = {}) {
  const title = `Website check: ${site.name}${sample ? ' (sample)' : ''}`;
  const who = brand && brand.company ? brand.company : '';
  const cover = {
    title,
    lines: [
      who ? `Prepared by ${who} on ${today}.` : `Prepared on ${today}.`,
      site.check_error ? `The last check could not read the site: ${site.check_error}` : site.checked_at ? `Last checked on ${site.checked_at.slice(0, 10)}.` : 'Not checked yet: the first check runs within a few hours of adding the site.',
      site.risk_score === null ? '' : `Health score: ${site.risk_score}/100 (100 = nothing to fix).`,
      site.todo.length ? `${site.todo.length} thing${site.todo.length === 1 ? '' : 's'} to look at.${site.estimate ? ` Rough time to fix everything: ${site.estimate} (a day is 8 hours).` : ''}` : (site.checked_at && !site.check_error ? 'Nothing to fix among what was checked.' : ''),
      sample ? 'SAMPLE: this site and its findings are made up.' : '',
    ].filter(Boolean),
  };
  const blocks = [];
  const h = (text) => blocks.push({ text, size: 14, bold: true, gap: 6, accent: true });
  h('Fix first');
  if (!site.fix_first.length) blocks.push({ text: site.check_error ? 'The site could not be read this time, so nothing could be judged.' : site.checked_at ? 'Nothing urgent was found.' : 'The site has not been checked yet.', size: 10, gap: 8 });
  site.fix_first.forEach((t, n) => {
    blocks.push({ text: `${n + 1}. ${t.what}: ${t.status_words}${t.date ? ` (${t.date})` : ''}`, size: 11, bold: true, gap: 1 });
    blocks.push({ text: [t.note ? t.note.replace(/\.?$/, '.') : '', t.fix ? `What to do: ${t.fix}.` : '', t.hours ? `Rough time: ${t.hours}.` : '', t.url ? `Source: ${t.url}` : ''].filter(Boolean).join(' '), size: 9, gap: 6 });
  });
  const rest = site.todo.slice(3);
  if (rest.length) {
    h('Everything else found');
    for (const t of rest) blocks.push({ text: `${t.what}: ${t.status_words}${t.date ? ` (${t.date})` : ''}.${t.fix ? ` What to do: ${t.fix}.` : ''}${t.hours ? ` Rough time: ${t.hours}.` : ''}${t.url ? ` Source: ${t.url}` : ''}`, size: 9, gap: 3 });
  }
  h('What changed since last month');
  if (!site.changes.length) blocks.push({ text: site.checked_at ? 'Nothing changed in the last 31 days, or this is the first month: this report is the starting point.' : 'This is the first report: the next ones will list what changed.', size: 10, gap: 8 });
  for (const c of site.changes) blocks.push({ text: changeLine(c), size: 9, gap: 3 });
  h('What this check can and cannot see');
  for (const t of LIMITS_TEXT) blocks.push({ text: t, size: 8, gap: 3 });
  if (site.notes && site.notes.length) blocks.push({ text: site.notes.join(' '), size: 8, gap: 3 });
  return textPdf({ title, blocks, brand: brand || { company: '', accent: '#0969da', logo: null }, cover });
}

// The sample client report on scriptsold.com/for-agencies: a made-up site run through clientsView, the same way as a
// real one (its findings are real, dated records; the site and its plugin are made up).
export function sampleSite(today) {
  const d = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const at = `${today}T06:00:00.000Z`;
  const items = [
    { key: 'api:tag-universal-analytics', kind: 'api', name: 'Universal Analytics tag', version: '', status: 'ended', date: '2023-07-01', note: 'Google stopped collecting data for Universal Analytics properties on July 1, 2023 (360 properties: July 1, 2024). The tag on this page sends visits nowhere. Replace it with a Google Analytics 4 tag.', url: 'https://developers.google.com/analytics/legacy/universal-analytics?hl=en', fix: 'remove it' },
    { key: 'plugin:sample-slider@2.1.0', kind: 'library', name: 'WordPress plugin sample-slider', version: '2.1.0', status: 'deprecated', date: '', note: 'Abandoned: no update on WordPress.org since 2022-03-14, over two years ago.', url: 'https://wordpress.org/plugins/', fix: 'replace it with a maintained plugin' },
    { key: 'lib:jquery@1.12.4', kind: 'library', name: 'jQuery', version: '1.12.4', status: 'vulnerable', date: '', note: '4 known vulnerabilities', url: 'https://osv.dev/vulnerability/GHSA-gxr4-xjj5-5px2', fix: 'update to 3.5.0' },
    { key: 'cert:sample-bakery.example', kind: 'library', name: 'Certificate for sample-bakery.example', version: '', status: 'scheduled', date: d(12), note: `The certificate ends on ${d(12)}, in 12 days. Check that it renews automatically.`, url: 'https://crt.sh/', fix: 'renew the certificate' },
    { key: 'plugin:contact-form-7@6.1', kind: 'library', name: 'WordPress plugin contact-form-7', version: '6.1', status: 'ok', date: '', note: '', url: 'https://wordpress.org/plugins/contact-form-7/', fix: '' },
  ];
  const project = { id: 1, kind: 'site', name: 'sample-bakery.example', target: 'https://sample-bakery.example/', watched: 1, checked_at: at, result_json: JSON.stringify({ checked_at: at, items, notes: [] }) };
  const changes = [
    { project_id: 1, created_at: `${d(-6)}T06:00:00.000Z`, change_json: JSON.stringify({ changes: [{ type: 'new', what: 'Certificate for sample-bakery.example', to: 'scheduled', date: d(12) }] }) },
    { project_id: 1, created_at: `${d(-20)}T06:00:00.000Z`, change_json: JSON.stringify({ changes: [{ type: 'version', what: 'WordPress plugin contact-form-7', from_version: '5.7', version: '6.1', from: 'behind', to: 'ok' }] }) },
  ];
  return clientsView([project], changes, today).sites[0];
}
