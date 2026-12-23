// Row 6596 (suite plan item 4, report 6581): "cheaper by replacing it". For the other options the website report
// suggests (ALTERNATIVES in site-audit.js), the price as the vendor's own pricing page states it, with the date we read it.
//
// How a price stays honest: each quote below is a phrase copied from the vendor's pricing page as our own weekly reader
// stored it (vendor_pages, read 2026-12-21 and 22, row 6222's archive list). A quote is shown only when that exact phrase
// is still in the latest stored reading of the page, and only when that reading is at most FRESH_DAYS old. If the vendor
// changes the page, the phrase is gone and the report falls back to the bare link: never an old price shown as current.
// The general price parser (vendor-archive.js planPrices) is not used for this: on real pages it mixes add-ons, credits
// and ladders into one plan (row 6596 probe), so a parsed "from" price would be a guess.
//
// A quote: { free?: { needle, say }, paid?: { needle, say } }. needle: compared after collapsing white space, case kept.
// say: the words the report shows. Nothing here is our price; our own products are never quoted (they link only).

import { gunzipText } from './vendor-pages.js';

export const FRESH_DAYS = 30;
const q = (needle, say) => ({ needle, say });
export const PRICE_QUOTES = {
  'plausible.io': { paid: q('$9 /month', 'from $9 a month') },
  'usefathom.com': { paid: q('$15/month Up to 100,000 monthly pageviews', 'from $15 a month for up to 100,000 pageviews') },
  'tally.so': { free: q('unlimited forms and submissions, completely free', 'free for unlimited forms and submissions') },
  'fillout.com': { free: q('Free forever', 'free plan'), paid: q('$15 / month', 'paid from $15 a month') },
  'cal.com': { free: q('Free forever', 'free plan'), paid: q('$12 per user/month', 'teams from $12 a user a month') },
  'calendly.com': { free: q('Always free', 'free plan'), paid: q('$10 /seat/mo', 'paid from $10 a seat a month') },
  'savvycal.com': { paid: q('Basic is $10 per user per month billed annually', 'from $10 a user a month, billed yearly') },
  'kit.com': { free: q('Free—up to 10,000 subscribers', 'free up to 10,000 subscribers') },
  'beehiiv.com': { free: q('Free forever', 'free plan') },   // its paid figure sits beside "Avg. $39/mo": not quoted
  'sentry.io': { free: q('Developer Free For solo devs', 'free for one developer'), paid: q('$29/mo', 'teams from $29 a month') },
  'bugsnag.com': { free: q('$0 /month', 'free plan') },
  'resend.com': { free: q('free-forever plan', 'free plan') },
  'vercel.com': { free: q('Hobby $0 /mo.', 'free Hobby plan'), paid: q('$20 /mo.', 'Pro from $20 a month') },
  'netlify.com': { free: q('$0 / forever', 'free plan') },
};

const flat = (s) => String(s || '').replace(/\s+/g, ' ');
export const baseOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').split('.').slice(-2).join('.'); } catch { return ''; } };

// What a stored pricing text confirms for a domain. -> { free, paid, text: 'free plan; paid from $15 a month' } or null
export function quoteFrom(domain, text) {
  const qd = PRICE_QUOTES[domain];
  if (!qd || !text) return null;
  const t = flat(text);
  const free = qd.free && t.includes(flat(qd.free.needle)) ? qd.free.say : null;
  const paid = qd.paid && t.includes(flat(qd.paid.needle)) ? qd.paid.say : null;
  if (!free && !paid) return null;
  return { free, paid, text: [free, paid].filter(Boolean).join('; ') };
}

// The quotes for these domains from their latest stored pricing pages: one D1 query, only quoted domains.
// -> Map domain -> { text, free, paid, read_on: 'YYYY-MM-DD', page: url }
export async function priceQuotes(ctx, domains) {
  const want = [...new Set(domains)].filter((d) => PRICE_QUOTES[d]);
  const out = new Map();
  if (!want.length) return out;
  const since = new Date(ctx.now() - FRESH_DAYS * 86400000).toISOString();
  const rows = (await ctx.db.prepare(`SELECT domain, url, checked_at, text_gz FROM vendor_pages WHERE kind = 'pricing' AND domain IN (${want.map(() => '?').join(',')}) AND status IN ('baseline', 'unchanged', 'changed') AND checked_at > ? AND text_gz IS NOT NULL`).bind(...want, since).all()).results;
  for (const r of rows) {
    let text = '';
    try { text = await gunzipText(r.text_gz); } catch { continue; }
    const got = quoteFrom(r.domain, text);
    if (got) out.set(r.domain, { ...got, read_on: String(r.checked_at).slice(0, 10), page: r.url });
  }
  return out;
}

// The report's tools with a price on each quoted option (and on the tool itself when it is quoted).
// tools: [{ dom, alternatives: [{ name, url }] }] -> the same, with `price` where a quote holds
export async function withPrices(ctx, tools) {
  const doms = tools.flatMap((t) => [t.dom ? baseOf(`https://${t.dom}`) : '', ...(t.alternatives || []).map((a) => baseOf(a.url))]);
  let quotes;
  try { quotes = await priceQuotes(ctx, doms); } catch { return tools; }   // no price is better than a failed report
  if (!quotes.size) return tools;
  return tools.map((t) => {
    const own = t.dom ? quotes.get(baseOf(`https://${t.dom}`)) : null;
    return {
      ...t,
      ...(own ? { price: own } : {}),
      alternatives: (t.alternatives || []).map((a) => { const p = a.recommended ? null : quotes.get(baseOf(a.url)); return p ? { ...a, price: p } : a; }),
    };
  });
}
