// Row 7189: the two answers every message about something ending gives a person, next to what is ending and when:
//   WHERE YOU USE IT  the places the last check of their own saved projects found (file and line, script, package), each
//                     with a link and one plain sentence on what the service does there
//   WHAT TO DO        one link to the advice
// Used by the alert, the project email, the early warning, the Slack and webhook text and the Projects page, so they
// cannot disagree. Pure functions on stored check results: only what a check showed is said, and never any code (a check
// keeps a path, a line number and the name that matched).
import { isAzureTarget, isBitbucketTarget, isGitLabTarget, repoWebUrl } from './repo-host.js';
import { DOES, DOES_MODEL, searchWords } from './service-does.js';
import { PACKAGE_REPLACEMENTS } from '../generated/package-replacements.js';

export const PLACES_KEPT = 3;        // per item, in the stored result and in a message
export const RESULT_VERSION = 2;     // a check result with `v` 2 or more kept its places and looked for calls in a website's scripts
export const SITE = 'https://scriptsold.com';
export const WATCH = 'https://watch.scriptsold.com';
export const ADVICE_ANCHOR = 'replace-with';

const RUNTIME_WORDS = { nodejs: 'Node.js', python: 'Python', ruby: 'Ruby', php: 'PHP', go: 'Go', 'eclipse-temurin': 'Java', django: 'Django', rails: 'Rails', laravel: 'Laravel', react: 'React', angularjs: 'AngularJS', nextjs: 'Next.js' };
export const itemName = (i) => `${i.kind === 'runtime' ? RUNTIME_WORDS[i.name] || i.name : i.name}${i.version ? ` ${i.version}` : ''}`;
const isHttps = (u) => /^https?:\/\//.test(String(u || ''));
const dateOf = (iso) => String(iso || '').slice(0, 10);
export const projectUrl = (p) => `${SITE}/projects/#p-${p.id}`;

// ---- what a check keeps ----
// A guard finding ({ file, line, reason }) -> { file, line, match, how }. finding.call can hold a line of code: never read.
export function placeOfFinding(f) {
  const reason = String(f.reason || '');
  const host = /^host ([^\s,]+)/.exec(reason);
  const model = /^model id ([^\s,]+)/.exec(reason);
  const alias = /^text "([^"]+)"/.exec(reason);
  return { file: String(f.file || ''), line: Number(f.line) || 0, match: (host || model || alias || [])[1] || '', how: host ? 'call' : model ? 'model' : 'name' };
}
// findings of one scan -> Map(api id -> up to PLACES_KEPT places)
export function placesByApi(findings) {
  const by = new Map();
  for (const f of findings || []) {
    const list = by.get(f.id) || [];
    const p = placeOfFinding(f);
    if (list.length < PLACES_KEPT && !list.some((x) => x.file === p.file && x.line === p.line)) list.push(p);
    by.set(f.id, list);
  }
  return by;
}
// The script address in a website scan's evidence text ("https://x.com/a.js (version comment in the file)"), without its
// query (a query can hold a key), or null when the evidence is not an address (a server header, a meta tag).
export function scriptOf(evidence) {
  for (const e of Array.isArray(evidence) ? evidence : [evidence]) {
    const m = /^(https?:\/\/[^\s?#]+)/.exec(String(e || ''));
    if (m) return m[1];
  }
  return null;
}

// ---- links ----
const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
export function lineUrl(target, file, line = 0) {
  const web = repoWebUrl(target);
  if (isGitLabTarget(target)) return `${web}/-/blob/HEAD/${encPath(file)}${line ? `#L${line}` : ''}`;
  if (isBitbucketTarget(target)) return `${web}/src/HEAD/${encPath(file)}${line ? `#lines-${line}` : ''}`;
  if (isAzureTarget(target)) return `${web}?path=${encodeURIComponent(`/${file}`)}${line ? `&line=${line}&lineEnd=${line + 1}&lineStartColumn=1&lineEndColumn=1` : ''}`;
  return `${web}/blob/HEAD/${encPath(file)}${line ? `#L${line}` : ''}`;
}

// ---- where ----
const at = (file, line) => `${file}${line ? `, line ${line}` : ''}`;
// project: a projects row or summary ({ id, kind, name, target }). -> { places: [{ text, href }], more }
export function placesOf(item, project) {
  const kept = item.places || [];
  let places = [];
  if (project.kind === 'repo') {
    const raw = kept.length ? kept : (() => { const m = /^(.+):(\d+)$/.exec(item.where || ''); return m ? [{ file: m[1], line: Number(m[2]) }] : []; })();
    places = raw.map((p) => ({ text: at(p.file, p.line), href: lineUrl(project.target, p.file, p.line) }));
    if (!places.length && /^package /.test(item.where || '')) places = [{ text: `the ${item.where}${item.installed ? ` ${item.installed}` : ''}`, href: '' }];
    else if (!places.length && item.where) places = [{ text: item.where, href: lineUrl(project.target, item.where) }];
  } else if (project.kind === 'site') {
    const page = String(project.target || '');
    places = kept.map((p) => (p.script ? { text: at(p.script, p.line), href: p.script } : { text: at('the page itself', p.line), href: page }));
    if (!places.length) places = [{ text: page, href: page }];
  } else if (project.kind === 'manifest' && item.where) places = [{ text: /^package /.test(item.where) ? `the ${item.where}${item.installed ? ` ${item.installed}` : ''}` : item.where, href: '' }];
  const total = Math.max(places.length, item.sites?.lines || 0);
  places = places.slice(0, PLACES_KEPT);
  return { places, more: places.length ? total - places.length : 0 };
}

const apiIdOf = (item) => (/^api:(?!store:|tag-)/.test(item.key || '') ? String(item.key).slice(4) : null);
const doesOf = (id, api) => (api?.retirement ? DOES_MODEL : DOES[id] || '');
// One plain sentence on what the thing does there. '' when the check does not show it.
export function useLine(item, project, api = null) {
  const id = apiIdOf(item);
  if (id) {
    const does = doesOf(id, api);
    if (!does) return '';
    const how = (item.places || [])[0]?.how;
    if (project.kind === 'site') return `This is the call that ${does} on your page.`;
    if (/^package /.test(item.where || '')) return `Your project installs this package. It ${does}.`;
    if (how === 'call') return `This is the call that ${does}.`;
    if (how === 'model') return 'This is the AI model your code asks for an answer.';
    return `This part of your code ${does}.`;
  }
  if (/^form:/.test(item.key || '')) return 'This is where your page sends what people type into the form.';
  if (/^(cert|domain):/.test(item.key || '')) return /^cert:/.test(item.key) ? 'Browsers check this certificate each time somebody opens your site.' : 'This is the registration of your web address.';
  if (/^api:store:/.test(item.key || '')) return 'Your page links to this app.';
  if (/^api:tag-/.test(item.key || '')) return 'Your page still carries this tag.';
  if (item.kind === 'package') return 'Your project installs this package.';
  if (item.kind === 'runtime') return `This is the version of ${RUNTIME_WORDS[item.name] || item.name} your code asks for.`;
  if (item.kind === 'library' && project.kind === 'site') {
    if (/^plugin:/.test(item.key || '')) return 'Your WordPress site loads files from this plugin.';
    if (/^theme:/.test(item.key || '')) return 'Your WordPress site uses this theme.';
    if ((item.places || []).some((p) => p.script)) return (item.places || []).some((p) => /\.css$/.test(p.script || '')) ? 'Your page loads this file.' : 'Your page loads this script.';
    if (/^lib:(nginx|apache|php)@/.test(item.key || '')) return 'Your web server says it runs this version.';
  }
  return '';
}

// ---- what to do ----
// The official notice, or its copy in the web archive when the vendor took the page down after the service ended (the entry
// then names the day of the copy its quote was read in).
export function noticeOf(source) {
  const day = /taken down[\s\S]*Wayback Machine copy of (\d{4})-(\d{2})-(\d{2})/.exec(source.override_reason || '');
  return day ? { href: `https://web.archive.org/web/${day[1]}${day[2]}${day[3]}/${source.url}`, label: 'Read the official notice (the vendor took the page down; this is its archived copy)' } : { href: source.url, label: 'Read the official notice' };
}
const hasCalendar = (api) => api.status === 'scheduled' && api.date;
// One link per API: its own page at the "Replace it with" part when we hold advice, else the vendor's notice.
// optionsOf: the replacement options recorded for this API (public/scan/replacements.json). -> { text, href, label, recorded }
export function apiAdvice(api, options) {
  if (api.retirement) {
    const to = (api.retirement.replacement || [])[0];
    const first = api.retirement.firstNamed;   // row 7532
    const text = to ? `Change the model name to ${to}.${first ? ` ${first}` : ''}` : first || 'No replacement is recorded yet.';
    return hasCalendar(api) ? { text, href: `${WATCH}/calendar/${api.id}/`, label: 'What to do before the date', recorded: Boolean(to) } : { text, href: api.source.url, label: 'Read the official notice', recorded: Boolean(to) };
  }
  if (options?.length) return { text: '', href: `${WATCH}/service/${api.id}/#${ADVICE_ANCHOR}`, label: `See what to use instead of ${api.name}`, recorded: true };
  return { text: 'No replacement is recorded yet.', ...noticeOf(api.source), recorded: false };
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const UPGRADE_ECOS = ['npm', 'pypi'];
// The advice for any item of a project check. api: its registry entry when it is a listed service.
export function adviceOf(item, project, api, options) {
  if (api) return apiAdvice(api, options);
  const url = isHttps(item.url) ? item.url : '';
  let fix = item.fix ? `${cap(item.fix)}.` : '';
  if (item.kind === 'runtime') fix = item.fix ? `${cap(item.fix.replace(item.name, RUNTIME_WORDS[item.name] || item.name))}.` : '';
  let up = null;
  if (item.kind === 'runtime' && ['ended', 'scheduled'].includes(item.status) && ['nodejs', 'python'].includes(item.name) && item.target) up = { kind: 'runtime', name: item.name, from: item.version, to: item.target };
  if (item.kind === 'package' && item.status === 'behind' && UPGRADE_ECOS.includes(item.eco) && item.latest) up = { kind: item.eco, name: item.name, from: item.version, to: item.latest };
  if (up) {
    if (up.kind === 'runtime') fix = `Move to ${RUNTIME_WORDS[item.name]} ${item.target} or newer.`;   // the version the link checks
    const q = new URLSearchParams({ ...(project.kind === 'repo' ? { repo: project.target } : {}), ...up });
    return { text: fix, href: `${SITE}/scan/upgrade/?${q}`, label: 'See which lines the upgrade touches', recorded: true };
  }
  const known = item.kind === 'package' && !item.fix ? PACKAGE_REPLACEMENTS[`${item.eco}:${item.name}`] : null;
  if (known) return { text: `Its makers name these instead: ${known.names.slice(0, 3).join(', ')}.`, href: known.source, label: 'Read their list', recorded: true };
  if (!fix && !url) return null;
  return { text: fix || 'No replacement is recorded yet.', href: url, label: item.kind === 'package' ? 'Read its page' : 'Read the source', recorded: Boolean(fix) };
}

// Everything a surface shows for one item of one project. -> { places, more, does, advice }
export function answersOf(item, project, ctxData) {
  const id = apiIdOf(item);
  const api = id ? ctxData.api(id) : null;
  return { title: itemName(item), ...placesOf(item, project), does: useLine(item, project, api), advice: adviceOf(item, project, api, api ? ctxData.options(id) : null) };
}
// registry: the scan registry (past model retirements too); options: the replacement table ({ apis }) or null.
export function lookups(registry, options) {
  return { api: (id) => (registry?.apis || []).find((a) => a.id === id) || null, options: (id) => options?.apis?.[id] || [] };
}

// ---- a watched service, across all of a person's projects ----
export const scanFor = (id) => `${SITE}/scan/?service=${encodeURIComponent(id)}`;

// Could a check of this project have seen this service at all? A website shows only calls its scripts make to a known
// address; dependency files show only packages.
function canSee(project, result, api) {
  if (project.kind === 'site') return (result.v || 0) >= RESULT_VERSION && !api.retirement && ['ended', 'scheduled'].includes(api.status) && (api.hosts || []).length > 0 && (api.endpoints || []).length > 0;
  if (project.kind === 'manifest') return Object.values(api.packages || {}).flat().length > 0;
  return project.kind === 'repo';
}
// projects: the person's projects rows. since: when the service got on our list or its record was made (a check from before
// cannot have looked for it). -> { used: [{ project, places, more, does }], clear: [project], unseen: n (projects no check could judge) }
export function whereUsed(api, projects, { since = '' } = {}) {
  const used = [];
  const clear = [];
  let unseen = 0;
  for (const p of projects || []) {
    if (!['repo', 'site', 'manifest'].includes(p.kind)) continue;
    let r = p.result || null;
    try { if (!r) r = p.result_json ? JSON.parse(p.result_json) : null; } catch { r = null; }
    const project = { id: p.id, kind: p.kind, name: p.name, target: p.target, checked_on: dateOf(p.checked_at), partial: Boolean(r?.partial) };
    const item = (r?.items || []).find((i) => i.key === `api:${api.id}`);
    if (item) used.push({ project, ...placesOf(item, p), does: useLine(item, p, api) });
    else if (r && p.checked_at && !p.check_error && canSee(p, r, api) && !(since && p.checked_at < since)) clear.push(project);
    else unseen += 1;
  }
  return { used, clear, unseen };
}

const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const reads = (p) => (p.kind === 'site' ? ', reading the scripts its page loads' : p.kind === 'manifest' ? ', reading package names only' : p.partial ? ', reading the first part of its code' : '');
// The sentences when no project shows it.
export function notFoundLines(api, { clear, unseen }) {
  const find = `To look yourself, search your code for: ${searchWords(api)}`;
  if (clear.length) {
    const shown = clear.slice(0, PLACES_KEPT);
    const same = shown.every((p) => p.checked_on === shown[0].checked_on && !reads(p));
    const lines = same ? [`We checked ${list(shown.map((p) => p.name))} on ${shown[0].checked_on} and did not find it there.`] : shown.map((p) => `We checked ${p.name} on ${p.checked_on}${reads(p) ? `${reads(p)},` : ''} and did not find it there.`);
    if (clear.length > shown.length) lines.push(`The same goes for ${clear.length - shown.length} more of your projects.`);
    if (unseen) lines.push(`${unseen} of your projects could not be checked for it.`);
    return { lines, find, scan: 'Scan other code for it' };
  }
  if (unseen) return { lines: ['Our last check of your saved projects could not look for this one, so we cannot say where you use it.'], find, scan: 'Scan your code for it' };
  return { lines: ['We have not seen your code, so we cannot say where you use it.'], find, scan: 'Scan your code for it' };
}

// ---- email blocks (src/emails/common.js render) ----
const placeParts = (pl) => (pl.href ? { href: pl.href, label: pl.text } : pl.text);
export function placeLines({ places, more }, project) {
  const out = places.map((pl) => [placeParts(pl)]);
  if (more > 0) out.push([`and ${more} more in `, { href: projectUrl(project), label: project.name }]);
  return out;
}
export function whereBlocks(api, w) {
  if (!w.used.length) {
    const n = notFoundLines(api, w);
    return [{ p: `Where you use it: ${n.lines.join(' ')}` }, { p: [{ href: scanFor(api.id), label: n.scan }, `. ${n.find}`] }];
  }
  const out = [];
  let left = PLACES_KEPT;
  for (const u of w.used.slice(0, PLACES_KEPT)) {
    const show = Math.max(1, left);
    const cut = { places: u.places.slice(0, show), more: u.more + Math.max(0, u.places.length - show) };
    left -= cut.places.length;
    out.push({ p: ['Where you use it: ', { href: projectUrl(u.project), label: u.project.name }, u.project.kind === 'site' ? ', in the scripts its page loads.' : '.', u.does ? ` ${u.does}` : ''] });
    if (cut.places.length) out.push({ ul: placeLines(cut, u.project) });
  }
  if (w.used.length > PLACES_KEPT) out.push({ p: [`It is also in ${w.used.length - PLACES_KEPT} more of your `, { href: `${SITE}/projects/`, label: 'projects' }, '.'] });
  return out;
}
export function adviceParts(a) {
  if (!a) return [];
  return ['What to do: ', ...(a.text ? [`${a.text} `] : []), ...(a.href ? [{ href: a.href, label: a.label }, '.'] : [])];
}
