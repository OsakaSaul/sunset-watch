// Row 6222: the dated evidence archive. Every weekly reading of a vendor's pricing, terms, changelog, deprecation or docs
// page and status page is kept as a record: when it was read, the SHA-256 of its normalised text, and the text itself only
// when it changed. Each vendor's records are hash-chained (each record's chain hash covers the one before), so an old
// record cannot be altered or removed without the chain breaking. A change between two readings is classified (price up
// or down, free plan cut, plan removed, an API or feature being retired with its date, terms changed) and a changelog
// with no new dated entry for 60 or 120 days is noted. Every event carries a confidence; low ones are kept, never shown.
// Pure helpers; the weekly reading is src/jobs/vendor-pages.js. No Node-only import: this runs in the Worker.

import { datesIn, diffLines, flagsOf, inWindow, sha256Hex, signOf } from './vendor-pages.js';

export const SHOWN = new Set(['high', 'medium']);   // what a page, the API and MCP show; 'low' is kept, never shown
export const SILENT_DAYS = [120, 60];               // a changelog silent this long, the longer first

// ── Normalising ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Lines that change on every visit and say nothing about the vendor: copyright years, "3 minutes ago", uptime figures,
// cookie notices, bare counters. Dropped before hashing so the hash moves only when the page's words do.
const VOLATILE = [
  /^(©|\(c\)|copyright\b)/i,
  /\b(©|copyright)\s*(\d{4}\s*[-–]\s*)?\d{4}\b/i,
  /\b\d+\s+(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\s+ago\b/i,
  /\b(just now|updated (a few|\d+) (seconds?|minutes?) ago)\b/i,
  /\b\d{1,3}(\.\d+)?\s*%\s*(uptime|availability)\b|\buptime\b.*\d{2}\.\d+\s*%/i,
  /^we use cookies\b|\bcookies? (settings|preferences|policy)\b.{0,80}$|^(accept|reject) (all )?cookies$/i,
  /^[\d\s.,:%+]+$/,   // a bare counter (a date such as 2026-08-01 stays: changelogs are dated that way)
  // code that leaks into a page's text (framework data, markup inside script strings): it changes with every build
  /^generated (on|at)\b/i,
  /\{[a-z-]+\s*:[^}]*;|\[&[>:]|\bdata-astro-cid|\.css-[a-z0-9]{5,}/i,   // CSS and utility-class selectors
  /self\.__next_f|__NEXT_DATA__|window\.__\w|<\/?[a-z][\w-]*[\s>/]|\bclass="|\bfunction\s*\(|=>\s*\{|^[{[]\s*"|\\u00[0-9a-f]{2}/i,
];
// The page's main text (vendor-pages mainText) -> the text that is hashed and compared.
export function normalise(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const l = line.trim();
    if (!l || VOLATILE.some((re) => re.test(l))) continue;
    out.push(l);
  }
  return out.join('\n');
}

// ── The hash chain ────────────────────────────────────────────────────────────────────────────────────────────────────
// One record's chain hash: SHA-256 over the previous chain hash and this record's fields, one per line.
export const GENESIS = 'genesis';
export const chainFields = (r) => [r.prev_chain || GENESIS, r.domain, r.kind, r.url, r.read_at, r.status, r.sha256 || ''].join('\n');
export const chainOf = (r) => sha256Hex(chainFields(r));
// A vendor's records in id order -> { ok, count, broken_at } (broken_at: the id of the first record that does not hold).
export async function verifyChain(rows) {
  let prev = GENESIS;
  for (const r of rows) {
    if ((r.prev_chain || GENESIS) !== prev || (await chainOf(r)) !== r.chain) return { ok: false, count: rows.length, broken_at: r.id };
    prev = r.chain;
  }
  return { ok: true, count: rows.length, broken_at: null };
}

// What a changed reading keeps. Pricing, terms and docs: the whole new text (gzip). Changelog: only the lines added
// and removed (a changelog grows at the top; the full text is the previous one plus these). Status: no text (the
// status page changes with every incident; doomsday-status keeps its incidents). The first reading keeps the whole text
// except for status pages.
export function storeMode(kind, first) {
  if (kind === 'status') return 'none';
  if (first) return 'full';
  return kind === 'changelog' ? 'diff' : 'full';
}

// ── Prices ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CUR = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', 'US$': 'USD' };
const MONEY = /(US\$|[$€£¥])\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)(?:\s*(?:\/|per|a)\s*(mo(?:nth)?|month|yr|year|annum|user|seat|member|editor|host|node))?/gi;
const PERIOD = (p) => (!p ? '' : /^(mo|month)/i.test(p) ? 'month' : /^(yr|year|annum)/i.test(p) ? 'year' : p.toLowerCase());
// Amounts in a line. -> [{ amount, currency, period }]
export function pricesIn(line) {
  const out = [];
  for (const m of String(line || '').matchAll(MONEY)) {
    const amount = Number(m[2].replace(/,/g, '')) + (m[3] ? Number(`0.${m[3]}`) : 0);
    if (!Number.isFinite(amount) || amount > 1e6) continue;
    out.push({ amount, currency: CUR[m[1]] || m[1], period: PERIOD(m[4]) });
  }
  return out;
}
// A short line that names a plan: 1 to 4 words, no amount, not a sentence.
const PLAN_STOP = /^(monthly|yearly|annually|annual|billed .*|per month|per year|most popular|popular|recommended|best value|save .*|get started|start free.*|contact (us|sales)|buy now|sign up|try .*|features|compare.*|pricing|plans|faq|usd|eur|gbp|month|year|\/ ?mo(nth)?)$/i;
export function isPlanLabel(line) {
  const l = String(line || '').trim();
  if (l.length < 2 || l.length > 32 || /[.!?:]$/.test(l) || pricesIn(l).length || /\d{3,}/.test(l)) return false;
  const words = l.split(/\s+/);
  return words.length <= 4 && !PLAN_STOP.test(l) && /^[A-Z0-9]/.test(l);
}
// A pricing text -> Map label -> [amount ...] (sorted, in one currency and period), the label being the closest plan
// name in the 6 lines above the amount. Amounts with no label nearby are left out.
export function planPrices(text) {
  const lines = String(text || '').split('\n');
  const out = new Map();
  let label = null, since = 99;
  for (const line of lines) {
    if (isPlanLabel(line)) { label = line.trim(); since = 0; continue; }
    since += 1;
    const ps = pricesIn(line);
    if (!ps.length || !label || since > 6) continue;
    const e = out.get(label) || { currency: ps[0].currency, period: ps[0].period, amounts: [] };
    for (const p of ps) if (p.currency === e.currency && (p.period === e.period || !p.period || !e.period)) e.amounts.push(p.amount);
    out.set(label, e);
  }
  for (const e of out.values()) e.amounts = [...new Set(e.amounts)].sort((a, b) => a - b);
  return out;
}
const FREE_PLAN = /^(free|free plan|free tier|free forever|hobby|hobby \(free\)|developer \(free\)|starter \(free\))$|\bfree (plan|tier|forever)\b|^\$0(\.00)?\b/i;
export const hasFreePlan = (text) => String(text || '').split('\n').some((l) => FREE_PLAN.test(l.trim()));
const ENDS = /\b(support|access|availability)\b[^.]{0,80}\b(ends?|ending|will end|stops?|will stop)\b/i;
const CONDITIONAL = /^(if|when|whether|unless|check|to |before you|after you)\b|\b(if|whether|unless)\b[^.]{0,60}\b(retir|deprecat|sunset|discontinu)|\balone (does|doesn)/i;
const shape = (l) => l.toLowerCase().replace(/\d[\d,.]*/g, '#').replace(/\s+/g, ' ').trim();
const firstNumber = (l) => { const m = /(\d[\d,]*(?:\.\d+)?)\s*(k|m)?\b/i.exec(l); if (!m) return null; const n = Number(m[1].replace(/,/g, '')); return m[2] ? n * (m[2].toLowerCase() === 'k' ? 1e3 : 1e6) : n; };

// The page's main currency: the one most of its amounts are in (yen also as 円). -> 'USD' | 'EUR' | ... | null
export function currencyOf(text) {
  const n = {};
  for (const line of String(text || '').split('\n')) {
    for (const p of pricesIn(line)) n[p.currency] = (n[p.currency] || 0) + 1;
    const yen = (line.match(/\d\s*円/g) || []).length;
    if (yen) n.JPY = (n.JPY || 0) + yen;
  }
  const top = Object.entries(n).sort((x, y) => y[1] - x[1])[0];
  return top ? top[0] : null;
}

// ── Classifying a change ──────────────────────────────────────────────────────────────────────────────────────────────
// kind: pricing | terms | changelog | docs | status; oldText, newText: normalised texts; today: YYYY-MM-DD.
// -> [{ type, confidence, key, date, detail }] where type is price_up | price_down | free_plan_cut | plan_removed |
// retiring | terms_changed. key makes an event unique for its vendor (the same change is never counted twice).
export function classifyChange(kind, oldText, newText, today) {
  const ev = [];
  if (kind === 'status' || oldText === newText) return ev;
  const d = diffLines(oldText, newText, 40);
  // a page shown in another currency (geo pricing: the reader ran from another place) is not a price change
  const flip = kind === 'pricing' && currencyOf(oldText) !== currencyOf(newText);
  if (kind === 'pricing' && !flip) {
    const a = planPrices(oldText), b = planPrices(newText);
    for (const [label, o] of a) {
      const n = b.get(label);
      if (!n) {
        // a plan that had a price and whose name is gone from the page, while the page still lists plans
        if (b.size >= 1 && a.size >= 2 && !newText.split('\n').some((l) => l.trim() === label)) ev.push({ type: 'plan_removed', confidence: a.size >= 3 ? 'medium' : 'low', key: `plan_removed:${label}`, date: null, detail: { plan: label, was: o.amounts, currency: o.currency, period: o.period } });
        continue;
      }
      if (o.currency !== n.currency || o.period !== n.period || !o.amounts.length || !n.amounts.length) continue;
      const lo = o.amounts[0], ln = n.amounts[0];
      if (lo === ln) continue;
      // one amount each and the same period: a clear move. Several amounts (monthly and yearly shown together): the
      // lowest moved and every amount moved the same way.
      const same = o.amounts.length === n.amounts.length && o.amounts.every((x, i) => Math.sign(n.amounts[i] - x) === Math.sign(ln - lo));
      const confidence = o.amounts.length === 1 && n.amounts.length === 1 ? 'high' : same ? 'medium' : 'low';
      ev.push({ type: ln > lo ? 'price_up' : 'price_down', confidence, key: `${ln > lo ? 'price_up' : 'price_down'}:${label}:${lo}:${ln}`, date: null, detail: { plan: label, from: lo, to: ln, currency: o.currency, period: o.period || null } });
    }
    if (hasFreePlan(oldText) && !hasFreePlan(newText)) ev.push({ type: 'free_plan_cut', confidence: 'medium', key: 'free_plan_cut:gone', date: null, detail: { what: 'The free plan is no longer on the page' } });
    else {
      // a free allowance that went down: the same line with a smaller number ("10,000 requests a month free" -> "1,000")
      const olds = new Map(d.removed.filter((l) => /\bfree\b/i.test(l)).map((l) => [shape(l), l]));
      for (const l of d.added.filter((x) => /\bfree\b/i.test(x))) {
        const o = olds.get(shape(l));
        if (!o) continue;
        const was = firstNumber(o), now = firstNumber(l);
        if (was != null && now != null && now < was) ev.push({ type: 'free_plan_cut', confidence: 'medium', key: `free_plan_cut:${shape(l)}:${now}`, date: null, detail: { what: 'A free allowance went down', from: o, to: l } });
      }
    }
  }
  if (kind === 'terms') {
    // lines that read like the terms themselves: a sentence (ends in . ; : or a bracket) or a legal word; a rotating
    // banner ("Join us today and ...") is neither
    const LEGAL = /\b(shall|agree|liabilit|warrant|indemn|terminat|governing law|arbitrat|refund|fees?\b|charges?\b|data\b|personal|privacy|licen[cs]e|account|service|notice|third part|intellectual|confidential|jurisdiction|dispute|payment|subscription|cancel)/i;
    const real = [...d.added, ...d.removed].filter((l) => l.length >= 40 && (/[.;:)]["'”’]?$/.test(l) || LEGAL.test(l)));
    if (real.length) {
      const eff = d.added.map((l) => (/\b(effective|last (updated|revised|modified)|updated on|takes effect|as of)\b/i.test(l) ? datesIn(l)[0] : null)).find(Boolean) || null;
      const confidence = eff && real.length >= 2 ? 'high' : real.length >= 3 ? 'medium' : 'low';
      ev.push({ type: 'terms_changed', confidence, key: `terms_changed:${eff || ''}:${real.length}:${shape(real[0]).slice(0, 60)}`, date: eff, detail: { added: d.addedCount, removed: d.removedCount, sample: d.added.find((l) => l.length >= 40) || d.removed[0] || null } });
    }
  }
  if (kind !== 'terms') {
    // an API or feature being retired: an added line with a retiring word. With a date in the next 18 months: high;
    // a retiring word without a date: medium; only "removed": low (pages remove things for many reasons).
    const sign = d.addedCount ? signOf(kind, d.addedAll, today) : null;
    if (sign) {
      // strong: a retiring word, or "support for X ends <date>"; a conditional or general sentence ("If the API confirms
      // the model has retired ...") is advice, not an announcement: low
      const ends = ENDS.test(sign.snippet);
      const strong = (sign.flags.some((f) => f !== 'removed') || (ends && sign.date)) && !CONDITIONAL.test(sign.snippet);
      const confidence = strong && sign.date ? 'high' : strong ? 'medium' : 'low';
      ev.push({ type: 'retiring', confidence, key: `retiring:${shape(sign.snippet).slice(0, 80)}`, date: sign.date, detail: { text: sign.text, snippet: sign.snippet, flags: sign.flags } });
    }
  }
  return ev;
}

// ── A changelog gone quiet ────────────────────────────────────────────────────────────────────────────────────────────
// The newest date written in a changelog (not after today) and how many distinct dates it has. -> { latest, dates, days }
const MONS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// Dates a changelog writes without a year ("DEC.21", "21 December", "Dec 21"): this year, or last year when that would be
// after today. Only for a changelog's newest entry: its top entries are the recent ones.
export function yearlessDates(line, today) {
  const out = [];
  const y = Number(today.slice(0, 4));
  const add = (m, d) => {
    const mm = MONS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
    const dd = Number(d);
    if (mm < 1 || dd < 1 || dd > 31) return;
    let s = `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    if (s > today) s = `${y - 1}${s.slice(4)}`;
    out.push(s);
  };
  const l = String(line || '');
  for (const m of l.matchAll(new RegExp(`\\b${MON_RE}[.\\s]\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?![,\\s]*\\d{4})(?![:\\d])`, 'gi'))) add(m[1], m[2]);
  for (const m of l.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}\\b(?![,\\s]*\\d{4})`, 'gi'))) add(m[2], m[1]);
  return out;
}
export function changelogLatest(text, today) {
  const all = new Set();
  for (const line of String(text || '').split('\n')) {
    const full = datesIn(line);
    for (const d of full) if ((d.length === 7 ? `${d}-01` : d) <= today) all.add(d);
    if (!full.length && line.length <= 40) for (const d of yearlessDates(line, today)) all.add(d);   // a short heading line only
  }
  const sorted = [...all].sort((a, b) => (a.length === 7 ? `${a}-28` : a).localeCompare(b.length === 7 ? `${b}-28` : b));
  const latest = sorted.pop() || null;
  if (!latest) return { latest: null, dates: 0, days: null };
  const end = latest.length === 7 ? Date.UTC(+latest.slice(0, 4), +latest.slice(5, 7), 0) : Date.parse(`${latest}T00:00:00Z`);
  return { latest, dates: all.size, days: Math.floor((Date.parse(`${today}T00:00:00Z`) - end) / 86400000) };
}
// -> the silence event, or null. 120 days before 60; one event per (length, newest date), so a quiet changelog is
// counted once, not every week. A changelog with 5 or more dates is a dated changelog: high; 2 to 4 dates: medium;
// one date: low (it may be a page that mentions a date, not a list of releases).
export function changelogSilence(text, today) {
  const c = changelogLatest(text, today);
  if (c.days == null) return null;
  const n = SILENT_DAYS.find((x) => c.days >= x);
  if (!n) return null;
  const confidence = c.dates >= 5 ? 'high' : c.dates >= 2 ? 'medium' : 'low';
  return { type: `changelog_silent_${n}`, confidence, key: `changelog_silent_${n}:${c.latest}`, date: c.latest, detail: { latest: c.latest, days: c.days, dates: c.dates } };
}

// ── Words for an event (the timeline on /doomsday/<company>, the API and MCP) ─────────────────────────────────────────
const money = (n, cur) => `${cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : `${cur} `}${Number.isInteger(n) ? n : n.toFixed(2)}`;
export function eventText(e) {
  const x = typeof e.detail === 'string' ? JSON.parse(e.detail || '{}') : (e.detail || {});
  // row 6259: a change from the price history carries its own words and both dates
  if (x.v && x.before && x.after && x.text) return `${x.text} (was so on ${x.before.date}, changed by ${x.after.date}, read again ${x.after.confirmed})`;
  const per = x.period ? ` a ${x.period}` : '';
  switch (e.type) {
    case 'price_up': return `Price up: ${x.plan} from ${money(x.from, x.currency)} to ${money(x.to, x.currency)}${per}`;
    case 'price_down': return `Price down: ${x.plan} from ${money(x.from, x.currency)} to ${money(x.to, x.currency)}${per}`;
    case 'free_plan_cut': return x.from ? `Free allowance cut: "${x.from}" became "${x.to}"` : 'Free plan no longer on the pricing page';
    case 'plan_removed': return `Plan removed from the pricing page: ${x.plan}`;
    case 'limit_lowered': case 'billing_unit_changed': return x.text || e.type;   // row 6259
    case 'retiring': return `${x.text}${x.snippet ? `: "${x.snippet}"` : ''}`;
    case 'terms_changed': return `Terms changed${e.date ? ` (dated ${e.date})` : ''}: ${x.added} lines added, ${x.removed} removed`;
    case 'changelog_silent_60': case 'changelog_silent_120': return `Changelog silent: no new dated entry since ${x.latest} (${x.days} days)`;
    default: return e.type;
  }
}

// Is a reading's flag word list worth a look (used by the local run to list lines for a hand check).
export const flagged = (line, today) => flagsOf(line).length > 0 || datesIn(line).some((d) => inWindow(d, today));

// ── Reading the archive (the timeline on /doomsday/<company>, GET /api/vendors/<domain>/timeline, MCP vendor_timeline) ──
// VENDOR_TIMELINE = "1" turns the three on; off until the archive has a few weeks of readings.
export const timelineOn = (env = {}) => String(env.VENDOR_TIMELINE ?? '0') === '1';
export const KIND_NAMES = { pricing: 'pricing page', terms: 'terms', docs: 'docs', changelog: 'changelog', status: 'status page' };
// -> { domain, records, first_read, last_read, texts_kept, chain: { ok, count, head }, pages, events }; events are the
// shown ones only (high and medium), newest first.
export async function vendorTimeline(ctx, domain, { max = 50 } = {}) {
  const sum = await ctx.db.prepare("SELECT count(*) AS n, min(read_at) AS first, max(read_at) AS last, sum(CASE WHEN store <> 'none' THEN 1 ELSE 0 END) AS kept FROM vendor_archive WHERE domain = ?").bind(domain).first();
  const chainRows = (await ctx.db.prepare('SELECT id, domain, kind, url, read_at, status, sha256, prev_chain, chain FROM vendor_archive WHERE domain = ? ORDER BY id').bind(domain).all()).results;
  const chain = await verifyChain(chainRows);
  const pages = (await ctx.db.prepare('SELECT kind, url, status, checked_at FROM vendor_pages WHERE domain = ? ORDER BY kind').bind(domain).all()).results
    .map((p) => ({ kind: p.kind, url: p.url, last_read: p.checked_at ? String(p.checked_at).slice(0, 10) : null, readable: /^(baseline|unchanged|changed)$/.test(p.status || '') }));
  const events = (await ctx.db.prepare(`SELECT type, kind, url, confidence, event_date, detail_json, created_at FROM vendor_archive_events WHERE domain = ? AND shown = 1 AND (type NOT IN ('price_up', 'price_down', 'plan_removed', 'free_plan_cut') OR detail_json LIKE '%"confirmed"%') ORDER BY created_at DESC, id DESC LIMIT ?`).bind(domain, Math.max(1, Math.min(200, max))).all()).results
    .map((e) => ({ seen: String(e.created_at).slice(0, 10), date: e.event_date, type: e.type, kind: e.kind, url: e.url, confidence: e.confidence, text: eventText({ type: e.type, date: e.event_date, detail: e.detail_json }) }));
  return {
    domain,
    records: Number(sum?.n) || 0,
    first_read: sum?.first ? String(sum.first).slice(0, 10) : null,
    last_read: sum?.last ? String(sum.last).slice(0, 10) : null,
    texts_kept: Number(sum?.kept) || 0,
    chain: { ok: chain.ok, count: chain.count, head: chainRows.length ? chainRows[chainRows.length - 1].chain : null },
    pages,
    events,
  };
}
