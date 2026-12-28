// The alert and reminder email. Everything in it comes from a recorded event and the service row: the change,
// the status and date, the dated source link and the quote. Nothing is generated and nothing is guessed.
// items: [{ service: <services row>, event: { id, kind, old, new }, api, where, advice }], old and new being the parsed event
// states. Row 7189: api = the registry entry, where = whereUsed() over the person's own saved projects, advice = apiAdvice().
import { daysLeft } from '../lib/registry.js';
import { FOXAPIS_KEY_URL, footerBlocks, oneLine, render, statusPhrase, url } from './common.js';
import { replaceWithBlocks } from '../lib/replacements.js';
import { adviceParts, noticeOf, whereBlocks } from '../lib/where-used.js';   // row 7189

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// A short sentence about what changed, built only from the event's own old and new values.
export function headline(event) {
  const { kind, old, new: nw } = event;
  if (kind === 'reminder') return `ends in ${nw.days} ${nw.days === 1 ? 'day' : 'days'} (${nw.date})`;
  if (kind === 'source_moved') return 'the notice moved to a new address';
  // Row 6225: a notice the vendor posted itself (domain verified).
  if (kind === 'vendor_notice') return `the vendor posted a notice: ${nw.status === 'moved' ? 'moved' : nw.status === 'ended' ? `ended ${nw.date}` : `ends ${nw.date}`}`;
  if (kind === 'new') {
    if (nw.status === 'scheduled') return `end date announced: ${nw.date}`;
    if (nw.status === 'ended') return `already ended ${nw.date}`;
    return 'moved into another product, no end date published';
  }
  const parts = [];
  if (old.status !== nw.status) parts.push(`status changed from ${old.status} to ${nw.status}`);
  if (old.date !== nw.date) {
    if (old.date && nw.date) parts.push(`end date changed from ${old.date} to ${nw.date}`);
    else if (nw.date) parts.push(`end date announced: ${nw.date}`);
    else parts.push(`end date removed (was ${old.date})`);
  }
  return parts.join('; ') || 'updated';
}

function replacementBlock(s) {
  const pageUrl = `https://scriptsold.com/dead/${s.id}/`;
  if (s.replacement_state === 'mapped' && s.has_page) {
    return [
      { p: ['FoxAPIs has a matching endpoint for this service. ', { href: pageUrl, label: pageUrl }, ' shows what comes back and what does not.'] },
      { p: ['Get a free FoxAPIs key: ', { href: FOXAPIS_KEY_URL, label: FOXAPIS_KEY_URL }] },
    ];
  }
  if (s.replacement_state === 'mapped') {
    return [{ p: ['A replacement is recorded for this service: ', { href: s.replacement_url, label: s.replacement_url }, s.replacement_note ? ` ${s.replacement_note}` : ''] }];
  }
  if (s.replacement_state === 'unverified') {
    return [{ p: [`A FoxAPIs replacement is listed but not confirmed (${s.unverified_note}). `, { href: pageUrl, label: 'See what is known' }, '.'] }];
  }
  return [{ p: 'No FoxAPIs equivalent is known.' }];
}

// Row 6136: options = the replacement table (public/scan/replacements.json); each item gets a "Replace with" list.
function itemBlocks({ service: s, event, api, where, advice }, { today, stopUrl, options }) {
  const nw = event.new;
  const state = event.kind === 'reminder' ? s : { ...s, ...nw };
  const sourceUrl = (event.kind === 'reminder' ? s.source_url : nw.source_url) || s.source_url;
  const readOn = (event.kind === 'reminder' ? s.source_read_on : nw.source_read_on) || s.source_read_on;
  const quote = (event.kind === 'reminder' ? s.quote : nw.quote) ?? s.quote;
  const blocks = [
    { h: s.name },
    { p: `${cap(headline(event))}.` },
    { p: `Status: ${statusPhrase(state)}.` },
  ];
  if (state.status === 'scheduled' && state.date >= today) {
    const n = daysLeft(state.date, today);
    blocks.push({ p: n === 0 ? 'It ends today (UTC).' : `${n} ${n === 1 ? 'day' : 'days'} left, counted in whole UTC calendar days.` });
  }
  if (api && where) blocks.push(...whereBlocks(api, where));
  if (advice) blocks.push({ p: adviceParts(advice) });
  blocks.push({ p: ['Source: ', { href: api?.source?.url === sourceUrl ? noticeOf(api.source).href : sourceUrl, label: sourceUrl }, ` (notice read ${readOn}).`] });
  if (event.kind === 'vendor_notice' && nw.notice_url) blocks.push({ p: [`Posted by the vendor: ${nw.posted_by_vendor} proved it controls that domain. `, { href: nw.notice_url, label: 'Read the notice on Scriptsold' }, '.'] });
  blocks.push(quote ? { quote } : { p: 'No quote from the notice is recorded for this service.' });
  blocks.push(...replacementBlock(s));
  if (options) blocks.push(...replaceWithBlocks(options.apis?.[s.id] || [], s.name));
  blocks.push({ small: [{ href: stopUrl(s.id), label: 'Stop watching this service' }, '.'] });
  return blocks;
}

export function alertSubject(items) {
  if (items.length === 1) return oneLine(`${items[0].service.name}: ${headline(items[0].event)}`).slice(0, 150);
  return `Scriptsold: ${items.length} updates on services you watch`;
}

export function alertEmail({ origin, today, items, unsubUrl, stopUrl, options = null }) {
  const blocks = [
    { p: items.length === 1 ? 'A service on your watch list has news.' : `${items.length} updates on services on your watch list.` },
    ...items.flatMap((it) => itemBlocks(it, { today, stopUrl, options })),
    ...footerBlocks({ origin, why: 'You are getting this because you asked to be told about the services you chose.', unsubUrl }),
  ];
  const subject = alertSubject(items);
  const { text, html } = render({ title: subject, blocks });
  return { subject, text, html };
}

export const unsubUrlFor = (origin, token) => url(origin, `/u/${token}`);
export const stopUrlFor = (origin, token) => (serviceId) => url(origin, `/u/${token}/s/${encodeURIComponent(serviceId)}`);
