// Row 6259: price and plan changes on the tools people use, read from the evidence archive (row 6222). No second reader:
// the pricing pages the archive already reads and keeps are turned into a dated history per vendor.
//   snapshot   one reading's plans, prices (currency, monthly or yearly, per user or flat), free plan and limits
//   compare    two snapshots -> sure changes and unsure ones (with the reason)
//   history    a vendor's readings in order -> changes that two readings in agreement confirm, before and after, both
//              dated; everything else goes to the review list with its reason
// A change is shown only when the state before it was read twice the same and the state after it was read twice the
// same. A page in another currency, a monthly price beside a yearly one, an A/B test or a country price never counts:
// the first gives no comparison at all, the others either show both amounts on one page or do not hold for two readings.
import { isPlanLabel, hasFreePlan, currencyOf } from './vendor-archive.js';

export const PRICE_TYPES = ['price_up', 'price_down', 'plan_removed', 'free_plan_cut', 'limit_lowered', 'billing_unit_changed'];
export const REVIEW_TYPE = 'price_review';
export const PRICE_HISTORY_VERSION = '1.0.0';

const CUR = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', 'US$': 'USD', 'A$': 'AUD', 'C$': 'CAD', 'CA$': 'CAD', 'AU$': 'AUD' };
const MONEY = /(US\$|CA\$|AU\$|A\$|C\$|[$€£¥])\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\d,])/g;
const CADENCE = [[/^\s*(?:\/|per|a|an|every)?\s*(?:mo\b|mon\b|month|monthly|mth)/i, 'month'], [/^\s*(?:\/|per|a|an|every)?\s*(?:yr\b|year|yearly|annum|annual)/i, 'year']];
const UNIT = /\b(?:per|\/|a|each)\s*(user|seat|member|editor|host|node|agent|developer|contributor|admin|server|instance|site|project|workspace|domain)s?\b/i;
const BILLED_YEARLY = /\bbilled (?:annually|yearly|every year|once a year)\b|\bper year\b|\/ ?(?:yr|year)\b/i;
const LIMIT_NOUN = /\b(requests?|api calls?|calls?|users?|seats?|members?|projects?|credits?|events?|contacts?|subscribers?|emails?|messages?|minutes?|hours?|builds?|deploys?|deployments?|sites?|pages?|records?|rows?|workspaces?|repositories|repos?|tokens?|sessions?|visitors?|pageviews?|monitors?|gb|mb|tb|storage|bandwidth|seats?|collaborators?|boards?|forms?|responses?|submissions?|automations?|tasks?|runs?|lookups?|searches?|queries)\b/i;
const NUMBER = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|million|thousand)?\b/i;

const num = (m) => { let n = Number(m[1].replace(/,/g, '')); const s = (m[2] || '').toLowerCase(); if (s === 'k' || s === 'thousand') n *= 1e3; if (s === 'm' || s === 'million') n *= 1e6; return n; };
const shapeOf = (l) => l.toLowerCase().replace(/(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|million|thousand)?\b/g, '#').replace(/\s+/g, ' ').trim();

/** Amounts in a line with what follows them: [{ amount, currency, cadence, unit }]. `next` is the following line or two. */
export function amountsIn(line, next = '') {
  const out = [];
  const l = String(line || '');
  for (const m of l.matchAll(MONEY)) {
    const amount = Number(m[2].replace(/,/g, '')) + (m[3] ? Number(`0.${m[3]}`) : 0);
    if (!Number.isFinite(amount) || amount > 1e6) continue;
    const after = `${l.slice(m.index + m[0].length, m.index + m[0].length + 48)} ${next}`.slice(0, 90);
    let cadence = '';
    // "per seat per year": the unit may come first
    const rest = after.replace(/^\s*(?:\/|per|a|each)\s*(?:user|seat|member|editor|host|node|agent|developer|contributor|admin|server|instance|site|project|workspace|domain)s?\b\s*/i, ' ');
    for (const [re, c] of CADENCE) if (re.test(after) || re.test(rest)) { cadence = c; break; }
    if (!cadence && /\b(?:per|a|\/)\s*(?:user|seat|member)\s*(?:\/|per|a)\s*(mo|month)/i.test(after)) cadence = 'month';
    const unit = (UNIT.exec(after) || [])[1]?.toLowerCase() || '';
    out.push({ amount, currency: CUR[m[1]] || m[1], cadence, unit, yearlyBilled: BILLED_YEARLY.test(after) });
  }
  return out;
}

/**
 * One reading of a pricing page -> { currency, plans: { label: { groups: { 'cadence|unit': [amounts] } } }, free, limits:
 * { 'plan|shape': { n, line } }, labels: [all plan-like lines], prices_seen: [every amount on the page] }
 */
export function priceSnapshot(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const plans = {};
  const limits = {};
  const labels = [];
  const seen = new Set();
  let label = null, since = 99;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isPlanLabel(line) && !(/\d/.test(line) && LIMIT_NOUN.test(line))) { label = line; since = 0; labels.push(line); continue; }
    since += 1;
    const ps = amountsIn(line, lines.slice(i + 1, i + 3).join(' '));
    for (const p of ps) seen.add(`${p.currency}${p.amount}`);
    if (label && since <= 6) {
      for (const p of ps) {
        const pl = plans[label] || (plans[label] = { groups: {} });
        const k = `${p.cadence}|${p.unit}`;
        (pl.groups[k] || (pl.groups[k] = [])).push(p.amount);
      }
      // a limit: a short line with a number and a counted thing, under a plan, with no amount of money in it
      if (!ps.length && line.length <= 110 && LIMIT_NOUN.test(line)) {
        const m = NUMBER.exec(line);
        if (m && !/\b(19|20)\d\d\b/.test(line) && !/%/.test(line)) {
          const k = `${label}|${shapeOf(line)}`;
          if (limits[k]) limits[k].dup = true; else limits[k] = { n: num(m), line };
        }
      }
    }
  }
  for (const pl of Object.values(plans)) for (const k of Object.keys(pl.groups)) pl.groups[k] = [...new Set(pl.groups[k])].sort((a, b) => a - b);
  for (const k of Object.keys(limits)) if (limits[k].dup) delete limits[k];
  return { currency: currencyOf(text), plans, free: hasFreePlan(text), limits, labels: [...new Set(labels)], prices_seen: [...seen].sort() };
}

/** What two readings must agree on: everything the comparison reads, nothing else on the page. */
export function fingerprint(s) {
  const plans = Object.keys(s.plans).sort().map((k) => [k, Object.keys(s.plans[k].groups).sort().map((g) => [g, s.plans[k].groups[g]])]);
  const limits = Object.keys(s.limits).sort().map((k) => [k, s.limits[k].n]);
  return JSON.stringify([s.currency, plans, s.free, limits, s.labels.length]);
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const moneyText = (n, cur) => `${cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : `${cur} `}${fmt(n)}`;
const perText = (cadence, unit) => [unit ? `per ${unit}` : '', cadence ? `a ${cadence}` : ''].filter(Boolean).join(' ');

/**
 * a, b: snapshots of the same page, a before b. -> { sure: [change], review: [{ ...change, reason }] }
 * change: { type, plan?, from?, to?, currency?, cadence?, unit?, text, key }
 */
export function comparePrice(a, b) {
  const sure = [], review = [];
  if (!a || !b) return { sure, review };
  const aPlans = Object.keys(a.plans), bPlans = Object.keys(b.plans);
  if (a.currency && b.currency && a.currency !== b.currency) {
    review.push({ type: 'unclear', text: `The page was shown in ${b.currency} instead of ${a.currency}`, reason: 'another currency: a page shown for another country is not a price change', key: `cur:${a.currency}:${b.currency}` });
    return { sure, review };
  }
  if (aPlans.length >= 2 && bPlans.length === 0) {
    review.push({ type: 'unclear', text: 'No plan with a price could be read on the page', reason: 'the prices did not load or the page was rebuilt: nothing to compare', key: 'noplans' });
    return { sure, review };
  }
  const bLines = new Set(b.labels);
  for (const plan of aPlans) {
    const o = a.plans[plan], n = b.plans[plan];
    if (!n) {
      const c = { type: 'plan_removed', plan, text: `Plan removed from the pricing page: ${plan}`, key: `plan_removed:${plan}` };
      if (bLines.has(plan)) review.push({ ...c, reason: 'the plan name is still on the page, without a price next to it' });
      else if (aPlans.length >= 3 && bPlans.length >= 2) sure.push(c);
      else review.push({ ...c, reason: 'too few plans on the page to be sure one was taken away' });
      continue;
    }
    const og = Object.keys(o.groups), ng = Object.keys(n.groups);
    // same cadence and unit: amounts moved
    for (const g of og.filter((x) => ng.includes(x))) {
      const [cadence, unit] = g.split('|');
      const x = o.groups[g], y = n.groups[g];
      if (x[0] === y[0] && x[x.length - 1] === y[y.length - 1] && x.length === y.length) continue;
      const lo = x[0], ln = y[0];
      const dir = ln > lo ? 'price_up' : ln < lo ? 'price_down' : (y[y.length - 1] > x[x.length - 1] ? 'price_up' : 'price_down');
      const from = ln === lo ? x[x.length - 1] : lo, to = ln === lo ? y[y.length - 1] : ln;
      const c = { type: dir, plan, from, to, currency: a.currency, cadence, unit, text: `${dir === 'price_up' ? 'Price up' : 'Price down'}: ${plan} from ${moneyText(from, a.currency)} to ${moneyText(to, a.currency)}${perText(cadence, unit) ? ` ${perText(cadence, unit)}` : ''}`, key: `${dir}:${plan}:${g}:${from}:${to}` };
      const ratio = to / from;
      if (a.prices_seen.includes(`${a.currency}${to}`) || b.prices_seen.includes(`${a.currency}${from}`)) review.push({ ...c, reason: 'both amounts appear on one of the pages: likely a monthly and a yearly price, or two versions of the plan' });
      else if (!(ratio > 0.2 && ratio < 5)) review.push({ ...c, reason: 'a jump this big is usually another plan or a yearly total, not a new price' });
      else if (x.length === 1 && y.length === 1) sure.push(c);
      else if (x.length === y.length && x.every((v, i) => Math.sign(y[i] - v) === Math.sign(to - from))) sure.push(c);
      else review.push({ ...c, reason: 'several prices for this plan moved in different ways' });
    }
    // monthly only before, yearly only after (or the reverse): the page's toggle, never a change
    const cad = (gs) => new Set(gs.map((g) => g.split('|')[0]));
    const units = (gs) => new Set(gs.map((g) => g.split('|')[1]));
    const oc = cad(og), nc = cad(ng);
    if (!og.some((g) => ng.includes(g)) && [...oc].join() !== [...nc].join() && [...units(og)].join() === [...units(ng)].join()) {
      review.push({ type: 'unclear', plan, text: `${plan}: shown ${[...oc].filter(Boolean).join(' and ') || 'without a period'} before, ${[...nc].filter(Boolean).join(' and ') || 'without a period'} after`, reason: 'monthly against yearly: the page shows another billing period, not a new price', key: `cadence:${plan}:${og.join(',')}:${ng.join(',')}` });
    }
    // per user or per seat where it was a flat price (or the other way): the billing unit changed
    const ou = units(og), nu = units(ng);
    if ([...ou].join() !== [...nu].join() && og.length === 1 && ng.length === 1 && og[0].split('|')[0] === ng[0].split('|')[0]) {
      const c = { type: 'billing_unit_changed', plan, from: o.groups[og[0]][0], to: n.groups[ng[0]][0], currency: a.currency, cadence: og[0].split('|')[0], unit: ng[0].split('|')[1], was_unit: og[0].split('|')[1], text: `Billing unit changed: ${plan} was ${moneyText(o.groups[og[0]][0], a.currency)} ${og[0].split('|')[1] ? `per ${og[0].split('|')[1]}` : 'flat'}, now ${moneyText(n.groups[ng[0]][0], a.currency)} ${ng[0].split('|')[1] ? `per ${ng[0].split('|')[1]}` : 'flat'}`, key: `unit:${plan}:${og[0]}:${ng[0]}` };
      sure.push(c);
    } else if ([...ou].join() !== [...nu].join() && og.length && ng.length && !og.some((g) => ng.includes(g))) {
      review.push({ type: 'billing_unit_changed', plan, text: `${plan}: priced ${[...ou].map((u) => u ? `per ${u}` : 'flat').join(', ')} before, ${[...nu].map((u) => u ? `per ${u}` : 'flat').join(', ')} after`, reason: 'several prices and units on this plan: not sure which one changed', key: `unit?:${plan}:${og.join(',')}:${ng.join(',')}` });
    }
  }
  if (a.free && !b.free) {
    const c = { type: 'free_plan_cut', text: 'The free plan is no longer on the pricing page', key: 'free_plan_cut' };
    if (bPlans.length >= 1) sure.push(c); else review.push({ ...c, reason: 'the page lost its plans too: it may not have loaded fully' });
  }
  // the free plan gone is one change, not also "plan removed"
  if (sure.some((c) => c.type === 'free_plan_cut')) {
    for (let i = sure.length - 1; i >= 0; i--) if (sure[i].type === 'plan_removed' && Object.values(a.plans[sure[i].plan]?.groups || {}).flat().every((v) => v === 0)) sure.splice(i, 1);
  }
  for (const [k, o] of Object.entries(a.limits)) {
    const n = b.limits[k];
    if (!n || n.n >= o.n) continue;
    const plan = k.split('|')[0];
    const c = { type: 'limit_lowered', plan, from: o.n, to: n.n, text: `Limit lowered: ${plan}, "${o.line}" is now "${n.line}"`, key: `limit:${k}:${o.n}:${n.n}` };
    if (n.n / o.n < 0.01) review.push({ ...c, reason: 'a drop this big is usually another unit (thousands against millions)' });
    else sure.push(c);
  }
  return { sure, review };
}

/**
 * readings: one pricing page's readings, oldest first: [{ id, read_at, url, text }] (text null: not readable that time,
 * skipped: neither agrees nor disagrees). -> { changes, review, pending, states }
 *   changes: [{ ...change, url, before: { date, id }, after: { date, id, confirmed: date, confirmed_id } }]
 *   review:  [{ ...change, reason, url, before, after }]
 *   pending: the newest state when only one reading shows it so far (waiting for the next reading to agree)
 */
export function priceHistory(readings) {
  const rows = (readings || []).filter((r) => r && r.text).map((r) => { const s = priceSnapshot(r.text); return { ...r, snap: s, fp: fingerprint(s) }; });
  const runs = [];
  for (const r of rows) {
    const last = runs[runs.length - 1];
    if (last && last.fp === r.fp) last.rows.push(r); else runs.push({ fp: r.fp, snap: r.snap, rows: [r] });
  }
  const changes = [], review = [];
  const day = (r) => String(r.read_at).slice(0, 10);
  let prev = null;   // the last confirmed run
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const ok = run.rows.length >= 2;
    if (!ok) {
      if (i === runs.length - 1) break;   // pending, below
      if (prev) {
        // one reading that differs and then is gone: an A/B test, a passing banner, a country price
        const d = comparePrice(prev.snap, run.snap);
        for (const c of [...d.sure, ...d.review]) review.push({ ...c, reason: runs[i + 1]?.fp === prev.fp ? 'seen on one reading only; the next reading went back (an A/B test, a country price or a passing banner)' : 'seen on one reading only; the next reading showed something else again', url: run.rows[0].url, before: { date: day(prev.rows[prev.rows.length - 1]), id: prev.rows[prev.rows.length - 1].id }, after: { date: day(run.rows[0]), id: run.rows[0].id } });
      }
      continue;
    }
    if (prev && prev.fp !== run.fp) {
      const d = comparePrice(prev.snap, run.snap);
      const before = { date: day(prev.rows[prev.rows.length - 1]), id: prev.rows[prev.rows.length - 1].id };
      const after = { date: day(run.rows[0]), id: run.rows[0].id, confirmed: day(run.rows[1]), confirmed_id: run.rows[1].id };
      for (const c of d.sure) changes.push({ ...c, url: run.rows[0].url, before, after });
      for (const c of d.review) review.push({ ...c, url: run.rows[0].url, before, after });
    } else if (!prev && i > 0) {
      // the first state was read only once: there is no confirmed "before" to compare with
      const first = runs[0];
      const d = comparePrice(first.snap, run.snap);
      for (const c of [...d.sure, ...d.review]) review.push({ ...c, reason: 'the earlier price was read only once, so it is not confirmed', url: run.rows[0].url, before: { date: day(first.rows[0]), id: first.rows[0].id }, after: { date: day(run.rows[0]), id: run.rows[0].id } });
    }
    prev = run;
  }
  const lastRun = runs[runs.length - 1];
  const pending = lastRun && lastRun.rows.length === 1 && prev && prev !== lastRun
    ? comparePrice(prev.snap, lastRun.snap).sure.map((c) => ({ ...c, url: lastRun.rows[0].url, reason: 'waiting for the next reading to agree' }))
    : [];
  return { changes, review, pending, states: runs.map((r) => ({ from: day(r.rows[0]), to: day(r.rows[r.rows.length - 1]), readings: r.rows.length, plans: Object.keys(r.snap.plans).length, currency: r.snap.currency, free: r.snap.free })) };
}

/** The words for a stored change, with both dates. */
export function changeText(e) {
  const x = typeof e.detail === 'string' ? JSON.parse(e.detail || '{}') : (e.detail || {});
  const dates = x.before && x.after ? ` (read ${x.before.date}, then ${x.after.date}; confirmed ${x.after.confirmed})` : '';
  return `${x.text || e.type}${dates}`;
}
