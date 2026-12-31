// The API Sunset Calendar: the list page, one page per announced shutdown, the iCal feeds and the RSS feed.
// Everything comes from the registry entry itself (the notice, the date, what breaks, the replacement, the steps). A
// section with no data is left out, never filled. No sentence is written by this file except the labels, so no two
// pages can share a sentence. The files are the same for the same registry: no clock is read.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, link, shell, SITE_ORIGIN, statusCell } from './site-pages.mjs';
import { guideFor, guideHref, patchPageFor } from './migrate.mjs';
import { callExample } from '../src/lib/retirements.js';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FOXAPIS_KEY_URL = 'https://foxapis.com/signup?from=scriptsold';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
export const rfc822 = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return `${DAYS[d.getUTCDay()]}, ${String(d.getUTCDate()).padStart(2, '0')} ${SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()} 00:00:00 GMT`; };
// A piece of entry text with `code` in backticks shown as code, everything else escaped.
export const rich = (text) => String(text).split('`').map((part, i) => (i % 2 ? `<code>${esc(part)}</code>` : esc(part))).join('');
let linksCache;
export const foxapisLinks = () => (linksCache ||= JSON.parse(readFileSync(join(root, 'data', 'foxapis-links.json'), 'utf8')));
// The vendor's own changelog on FoxPlug, where its page names exactly this vendor (data/foxplug-links.json, row 5064).
let foxplugCache;
export const foxplugLinks = () => (foxplugCache ||= JSON.parse(readFileSync(join(root, 'data', 'foxplug-links.json'), 'utf8')));
// ---- which entries ----
export const announced = (reg) => reg.apis.filter((a) => a.status === 'scheduled' && a.date).sort((x, y) => x.date.localeCompare(y.date) || x.name.localeCompare(y.name));
// Row 5992: past AI model retirements are found by scans but not listed here (hundreds of rows, no action left to take).
export const happened = (reg) => reg.apis.filter((a) => a.status === 'ended' && a.date && !a.retirement).sort((x, y) => y.date.localeCompare(x.date) || x.name.localeCompare(y.name));
// An announced shutdown gets a page when there is an official notice or a replacement to point to.
// Row 5992: an upcoming AI model retirement always has its page (kept out of search when it has fewer than 5 facts).
export const hasPage = (a) => a.status === 'scheduled' && Boolean(a.date) && (Boolean(a.retirement) || a.source.official === true || Boolean(a.successor) || (a.replacement && a.replacement.state === 'mapped'));
export const pagesOf = (reg) => announced(reg).filter(hasPage);
export const pageFile = (id) => `calendar/${id}/index.html`;
export const pageUrl = (id) => `${SITE_ORIGIN}/calendar/${id}/`;
const feedHead = '<link rel="alternate" type="text/calendar" title="API shutdown dates" href="/calendar.ics">\n<link rel="alternate" type="application/rss+xml" title="API shutdown dates" href="/feed.xml">';
const timeTag = (iso) => `<time datetime="${iso}">${esc(longDate(iso))}</time>`;
const noticeLabel = (a) => (a.source.official ? 'Official notice' : 'Source (not the vendor\'s own page)');
// ---- the list page: the same row style as the home table ----
function row(a, withPage) {
  const name = withPage ? link(`/calendar/${a.id}/`, a.name, `What to do about the ${a.name} shutdown`) : link(`/service/${a.id}/`, a.name, `Status and source for ${a.name}`);
  return `<tr><td class="c-date"><time class="d" datetime="${a.date}">${a.date}</time></td><td class="c-name">${name}</td><td class="c-status">${statusCell({ ...a, date: null }).replace(' <span class="d muted">no end date</span>', '')}</td><td class="c-more">${link(a.source.url, a.source.official ? 'Notice' : 'Source', `The ${a.source.official ? 'official notice' : 'source'} for ${a.name}, read on ${a.source.read_on}`, 'rel="noopener"')}</td></tr>`;
}
const table = (id, caption, list, pages) => `<table class="svc cal" id="${id}">
<caption class="vh">${esc(caption)}</caption>
<thead><tr><th scope="col" class="c-date">Date</th><th scope="col">API</th><th scope="col">Status</th><th scope="col" class="c-more"><span class="vh">Source</span></th></tr></thead>
<tbody>
${list.map((a) => row(a, pages && hasPage(a))).join('\n')}
</tbody>
</table>`;
export function indexPage(reg) {
  const next = announced(reg);
  const done = happened(reg);
  const body = `<p class="sub">Every announced API shutdown date in the registry, sourced from official notices. ${link('/calendar.ics', 'Add to calendar', 'Subscribe to every announced shutdown date in your calendar app (iCal)')} · ${link('/feed.xml', 'RSS feed', 'Follow announced shutdown dates in a feed reader')}</p>
<h2 id="announced">Announced, soonest first</h2>
${table('cal-next', 'Announced API shutdowns, soonest first', next, true)}
<h2 id="happened">Already shut down, most recent first</h2>
${table('cal-done', 'API shutdowns that already happened, most recent first', done, false)}`;
  return shell({ title: 'API Sunset Calendar | Scriptsold', description: `${next.length} announced API shutdown dates, soonest first, and ${done.length} that already happened. Each links to its notice.`, heading: 'API Sunset Calendar', body, head: feedHead, script: '/calendar.js' });
}
// ---- one page per announced shutdown ----
function replacementItems(a) {
  const items = [];
  if (a.successor) items.push(`${link(a.successor.url, a.successor.name, `The replacement for ${a.name}`, 'rel="noopener"')}${a.successor.note ? `. ${rich(a.successor.note)}` : ''}`);
  if (a.foxapis && a.foxapis.length && a.replacement.state === 'mapped') {
    const links = foxapisLinks().endpoints;
    for (const e of a.foxapis) {
      const l = links.find((x) => x.path === e.path);
      const call = `<code>${esc(e.method)} ${esc(e.path)}</code> replaces <code>${esc(e.replaces)}</code>`;
      items.push(l ? `${link(l.url, 'FoxAPIs page', `The FoxAPIs page for ${e.path}, which replaces ${e.replaces}`, 'rel="noopener"')}: ${call}` : `FoxAPIs: ${call}`);
    }
    items.push(link(FOXAPIS_KEY_URL, 'Get a free FoxAPIs key', 'Open the FoxAPIs sign-up page'));
  }
  return items;
}
// Row 5992: the words for a model retirement ("retires") and for an API ("shuts down").
const ends = (a) => (a.retirement ? 'retires' : 'shuts down');
const code = (s) => `<code>${esc(s)}</code>`;
export function shutdownPage(a) {
  const rep = replacementItems(a);
  const ret = a.retirement || null;
  const facts = [
    [ret ? 'Retirement date' : 'Shutdown date', timeTag(a.date)],
    ...(ret ? [['Affected model ids', ret.ids.map(code).join(', ')]] : []),
    ...(ret && (ret.replacement.length || ret.replacementText) ? [[ret.firstNamed ? 'Replacement to use now' : 'Replacement named in the notice', ret.replacement.length ? ret.replacement.map(code).join(' or ') : esc(ret.replacementText)]] : []),
    ...(ret && ret.noticeDate ? [['Notice date', timeTag(ret.noticeDate)]] : []),
    [noticeLabel(a), link(a.source.url, new URL(a.source.url).host, `${noticeLabel(a)} for ${a.name}`, 'rel="noopener"')],
    ['Notice read on', timeTag(a.source.read_on)],
    ...(a.status_note ? [['Status note', esc(a.status_note)]] : []),
    ...(foxplugLinks().pages[a.id] ? [['Vendor changelog', link(foxplugLinks().pages[a.id].url, `${foxplugLinks().pages[a.id].product} updates on FoxPlug`, `Every ${foxplugLinks().pages[a.id].product} changelog update, tracked on FoxPlug`)]] : []),
  ];
  const parts = [`<p id="countdown" class="countdown" data-date="${a.date}" aria-live="polite"></p>`, `<dl class="facts">\n${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('\n')}\n</dl>`];
  parts.push(`<h2>Summary</h2>\n<p>${rich(a.summary)}</p>`);
  if (a.breaks) parts.push(`<h2>What stops working</h2>\n<ul>\n${a.breaks.map((s) => `<li>${rich(s)}</li>`).join('\n')}\n</ul>`);
  if (rep.length) parts.push(`<h2>Replacement</h2>\n<ul>\n${rep.map((s) => `<li>${s}</li>`).join('\n')}\n</ul>`);
  if (/^vertex-gemini-3-[67]-flash$/.test(a.id)) parts.push('<p>This is about Google Cloud only. Requests with an API key from Google AI Studio are not affected.</p>');   // row 7309
  if (patchPageFor(a.id)) parts.push(`<p>${link(patchPageFor(a.id), 'Find the line in your code and copy the change', `Paste code or a repository: the line that calls ${a.name}, and a finished change to copy`)}</p>`);
  const guide = guideFor(a.id);
  if (guide) parts.push(`<p>${link(guideHref(guide), `Migration guide: ${a.name} to ${guide.to}`, `The code before and after, and the gotchas, for moving off ${a.name}`)}</p>`);
  if (a.steps) parts.push(`<h2>Migration steps</h2>\n<ol>\n${a.steps.map((s) => `<li>${rich(s)}</li>`).join('\n')}\n</ol>`);
  const ex = ret ? callExample(ret) : null;
  if (ex) parts.push(`<h2>The call before and after</h2>\n<pre><code>${esc(`// before\n${ex.before}\n// after\n${ex.after}`)}</code></pre>`);
  if (a.quote) parts.push(`<h2>What the notice says</h2>\n<blockquote>${esc(a.quote)}</blockquote>`);
  parts.push(`<p class="actions">${link(`/calendar/${a.id}.ics`, 'Add to calendar', `Add the ${a.name} ${ret ? 'retirement' : 'shutdown'} date to your calendar app (iCal)`)} · ${link('/calendar/', 'All announced shutdowns', 'The list of every announced API shutdown date')} · ${link(`/#watch=${a.id}`, ret ? 'Watch this' : 'Watch this service', `Get an email when the ${a.name} notice changes`)}</p>`);
  const first = String(a.summary).replace(/`/g, '').split(/(?<=[.!?])\s/)[0];
  const head = ret && !ret.indexable ? '<meta name="robots" content="noindex">' : '';
  return shell({ title: `${a.name} ${ends(a)} on ${longDate(a.date)}: what to do | Scriptsold`, description: first, heading: `${a.name} ${ends(a)} on ${longDate(a.date)}: what to do`, body: parts.join('\n'), script: '/calendar.js', head });
}
export function calendarPages(reg) {
  const out = { 'calendar/index.html': indexPage(reg) };
  for (const a of pagesOf(reg)) out[pageFile(a.id)] = shutdownPage(a);
  return out;
}
// ---- iCal ----
const icsEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Lines are folded at 75 bytes, never inside a UTF-8 character.
export function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) { out.push(cur); cur = ' '; bytes = 1; limit = 75; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}
const compact = (iso) => iso.replace(/-/g, '');
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
export function vevent(a) {
  const desc = [`${noticeLabel(a)}: ${a.source.url} (read ${a.source.read_on})`, a.successor ? `Replacement: ${a.successor.name}, ${a.successor.url}` : null, `Details: ${pageUrl(a.id)}`].filter(Boolean).join('\n');
  return ['BEGIN:VEVENT', `UID:${a.id}@watch.scriptsold.com`, `DTSTAMP:${compact(a.source.read_on)}T000000Z`, `DTSTART;VALUE=DATE:${compact(a.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(a.date))}`, `SUMMARY:${icsEscape(`${a.name} ${ends(a)}`)}`, `DESCRIPTION:${icsEscape(desc)}`, `URL:${hasPage(a) ? pageUrl(a.id) : `${SITE_ORIGIN}/service/${a.id}/`}`, 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(`${a.name} ${ends(a)} in 7 days`)}`, 'TRIGGER:-P7D', 'END:VALARM', 'END:VEVENT'];
}
export function ics(entries, name = 'API shutdown dates') {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scriptsold//API Sunset Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEscape(name)}`, ...entries.flatMap(vevent), 'END:VCALENDAR'];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
// ---- RSS ----
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function rss(reg) {
  const list = announced(reg);
  const built = list.reduce((m, a) => (a.source.read_on > m ? a.source.read_on : m), '2026-01-01');
  const items = list.map((a) => `    <item>
      <title>${xml(`${a.name} ${ends(a)} on ${longDate(a.date)}`)}</title>
      <link>${hasPage(a) ? pageUrl(a.id) : `${SITE_ORIGIN}/service/${a.id}/`}</link>
      <guid isPermaLink="true">${hasPage(a) ? pageUrl(a.id) : `${SITE_ORIGIN}/service/${a.id}/`}</guid>
      <pubDate>${rfc822(a.source.read_on)}</pubDate>
      <description>${xml(String(a.summary).replace(/`/g, ''))}</description>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>API Sunset Calendar</title>
    <link>${SITE_ORIGIN}/calendar/</link>
    <description>Announced API shutdown dates, soonest first, sourced from official notices.</description>
    <language>en</language>
    <lastBuildDate>${rfc822(built)}</lastBuildDate>
    <atom:link href="${SITE_ORIGIN}/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
}
// Files that are not pages: { 'path under public/': text }
export function calendarAssets(reg) {
  const list = announced(reg);
  const out = { 'calendar.ics': ics(list), 'feed.xml': rss(reg) };
  for (const a of list) out[`calendar/${a.id}.ics`] = ics([a], `${a.name} shutdown`);
  return out;
}
