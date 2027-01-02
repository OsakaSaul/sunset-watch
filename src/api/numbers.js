// Row 7768: GET /numbers, the owner's page: how many real people signed up. Our own and test accounts are never counted;
// "show ours too" only lists them. Everybody else gets the same 404 as an address that does not exist.
import { htmlResponse } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { isOurs, isOwner } from '../lib/ours.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const day = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10); // Japan time

// A sign-up is an address whose owner confirmed it, also when he unsubscribed later. An unconfirmed one is nobody yet.
export function countSignups(rows, now) {
  const real = rows.filter((r) => !isOurs(r.email));
  const since = (days) => real.filter((r) => now - new Date(r.confirmed_at).getTime() < days * 86400e3).length;
  return { all: real.length, d7: since(7), d30: since(30), ours: rows.length - real.length };
}

export async function numbersPage(ctx, request) {
  const sub = await sessionSubscriber(ctx, request);
  if (!sub || !isOwner(sub.email)) return htmlResponse('<!doctype html><title>Not found</title><p>There is no such page.</p>', 404, { 'x-robots-tag': 'noindex' });
  const showOurs = new URL(request.url).searchParams.get('ours') === '1';
  const rows = (await ctx.db.prepare('SELECT email, status, confirmed_at, signup_referrer, signup_utm_source FROM subscribers WHERE confirmed_at IS NOT NULL ORDER BY confirmed_at DESC').all()).results;
  const n = countSignups(rows, ctx.now());
  const list = [...rows.filter((r) => !isOurs(r.email)), ...(showOurs ? rows.filter((r) => isOurs(r.email)) : [])];
  const body = list.map((r) => `<tr><td>${esc(r.email)}${isOurs(r.email) ? ' <strong>(ours)</strong>' : ''}</td><td>${day(r.confirmed_at)}</td><td>${esc(r.signup_utm_source || r.signup_referrer || 'not known')}</td><td>${r.status === 'confirmed' ? 'on the list' : 'left the list'}</td></tr>`).join('');
  return htmlResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Scriptsold numbers</title><link rel="stylesheet" href="/styles.css"></head><body><main class="wrap"><h1>Scriptsold numbers</h1>
<p title="Real people only. Our own and test accounts are never counted."><strong>Real sign-ups: ${n.all} in all, ${n.d7} in the last 7 days, ${n.d30} in the last 30 days</strong></p>
<p><a href="/numbers${showOurs ? '' : '?ours=1'}" title="Our own and test accounts are only listed here, never counted">${showOurs ? 'Hide ours' : `Show ours too (${n.ours})`}</a></p>
${list.length ? `<table><thead><tr><th title="The address that was confirmed">Email</th><th title="Japan time">Signed up</th><th title="The site or campaign that sent this person">Came from</th><th title="Whether mails still go to this address">Now</th></tr></thead><tbody>${body}</tbody></table>` : '<p>No real sign-ups yet.</p>'}
</main></body></html>`, 200, { 'x-robots-tag': 'noindex' });
}
