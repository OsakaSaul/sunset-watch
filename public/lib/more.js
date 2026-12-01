// The "More" dialog: one service's facts, its source and the replacement, built from /registry.json. Everything is put
// on the page as text (createElement and textContent), never as HTML.
import { openDialog } from './header.js';
const WORD = { ended: 'ended', scheduled: 'ends', moved: 'moved' };
// The same rule as scripts/calendar.mjs: an announced shutdown with an official notice or a replacement has a page.
export const hasCalendarPage = (a) => a.status === 'scheduled' && Boolean(a.date) && (a.source.official === true || Boolean(a.successor) || (a.replacement && a.replacement.state === 'mapped'));
function el(doc, tag, attrs = {}, ...kids) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
}
function a(doc, href, text, tip, external) {
  return el(doc, 'a', { href, title: tip, 'aria-label': `${text}: ${tip}`, ...(external ? { rel: 'noopener' } : {}) }, text);
}
// keyUrl: the FoxAPIs sign-up address, from /registry.json (scripts name no other site themselves).
export function buildMore(doc, api, keyUrl) {
  const body = doc.createElement('div');
  body.append(el(doc, 'h2', { id: 'more-h' }, api.name));
  const dl = el(doc, 'dl');
  const row = (k, ...v) => { dl.append(el(doc, 'dt', {}, k), el(doc, 'dd', {}, ...v)); };
  const status = el(doc, 'span', {}, el(doc, 'span', { class: `dot ${api.status}`, 'aria-hidden': 'true' }), el(doc, 'span', { class: `st ${api.status}` }, WORD[api.status]));
  if (api.date) status.append(' ', el(doc, 'time', { class: 'd', datetime: api.date }, api.date));
  else status.append(' no end date published');
  row('Status', status);
  if (api.status_note) row('Note', api.status_note);
  row(api.source.official ? 'Official notice' : 'Source', a(doc, api.source.url, new URL(api.source.url).host, `The ${api.source.official ? 'official notice' : 'source'} for ${api.name}`, true), ` read on ${api.source.read_on}`);
  row('Summary', api.summary);
  if (api.quote) row('Quote', `"${api.quote}"`);
  const r = api.replacement || { state: 'none' };
  // FoxAPIs first when it has an equivalent, then the replacement the notice names (or the recorded one). Each once.
  const parts = [];
  if (r.state === 'mapped' && r.hasPage) parts.push(['FoxAPIs has a matching endpoint: ', a(doc, r.url, 'see what comes back', `The FoxAPIs page for ${api.name}`, true), ', ', a(doc, keyUrl, 'free FoxAPIs key', 'Open the FoxAPIs sign-up page', true)]);
  if (r.state === 'unverified') parts.push([`A FoxAPIs replacement is listed but not confirmed (${r.note}). `, a(doc, r.url, 'See what is known', `The page about the unconfirmed replacement for ${api.name}`, true)]);
  if (api.successor) parts.push([a(doc, api.successor.url, api.successor.name, `The replacement named in the notice for ${api.name}`, true), api.successor.note ? `. ${api.successor.note}` : '']);
  else if (r.state === 'mapped' && !r.hasPage) parts.push([a(doc, r.url, 'Recorded replacement', `The recorded replacement for ${api.name}`, true), r.note ? ` ${r.note}` : '']);
  const rep = el(doc, 'span');
  if (!parts.length) rep.append('No FoxAPIs equivalent is known.');
  parts.forEach((p, i) => { if (i) rep.append(' · '); rep.append(...p); });
  row('Replacement', rep);
  body.append(dl);
  const links = el(doc, 'p', { class: 'actions' }, a(doc, `/service/${api.id}/`, 'Full page', `Everything about ${api.name} on one page`));
  if (hasCalendarPage(api)) links.append(a(doc, `/calendar/${api.id}/`, 'What to do before the shutdown', `The shutdown date, what breaks and the migration steps for ${api.name}`));
  if (api.status === 'scheduled' && api.date) links.append(a(doc, `/calendar/${api.id}.ics`, 'Add to calendar', `Add the ${api.name} shutdown date to your calendar app (iCal)`));
  body.append(links);
  return body;
}
export function showMore(doc, api, keyUrl) {
  const target = doc.getElementById('more-body');
  if (!target) return;
  target.replaceChildren(...buildMore(doc, api, keyUrl).childNodes);
  openDialog(doc, 'dlg-more');
}
