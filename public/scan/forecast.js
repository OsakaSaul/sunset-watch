// Prescience (row 6067): the chance each thing a scan found stops working, or stops being supported, within 6, 12 and
// 24 months, with the reasons. A transparent rule-based model: the weights are in forecast-weights.js, every percentage
// carries the signs behind it with their dates and source links, and nothing is learned or guessed beyond those rules.
// The Scan page, /prescience, projects, the fleet page, the PDF, the MCP tool and the CLI all call forecast() here.
import { WEIGHTS } from './forecast-weights.js';
import { PRODUCT_NAMES } from './product-names.js';

export { WEIGHTS };

// One item, the same shape everywhere:
//   { key, kind: 'api' | 'model' | 'runtime' | 'package' | 'library' | 'signal', name, version, status, date, url, read_on,
//     fix, estimate, released, archived, vendor: { tier, name, line, url }, header: { kind, date, host } }
// status: ended | scheduled | moved | deprecated | behind | vulnerable | ok | unknown
// date:   a published end date (YYYY-MM-DD), when there is one

const DAY = 86400000;
export function addMonths(iso, m) {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + m);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const monthsBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY / 30.44;
export const pct = (p) => `${Math.round(p * 100)}%`;
const DATED_KINDS = new Set(['api', 'model', 'runtime', 'library']);

// -> { m6, m12, m24 } chances, lane, the date it breaks (published) and the reasons
export function forecastItem(it, { today, weights = WEIGHTS } = {}) {
  const H = weights.horizons;
  const ends = H.map((h) => addMonths(today, h));
  const parts = [];    // [{ p: [p6, p12, p24], reason }]
  let sure = false;
  let breaksOn = null;
  const src = (extra = {}) => ({ url: it.url || null, read_on: it.read_on || null, ...extra });

  // 1. A published end date.
  if (validDate(it.date) && DATED_KINDS.has(it.kind) && ['ended', 'scheduled', 'ok', 'moved', 'deprecated', 'vulnerable', 'behind'].includes(it.status) && it.date <= ends[2]) {
    const w = weights.dated[it.kind] ?? weights.dated.api;
    const past = it.date <= today;
    const p = past ? [1, 1, 1] : ends.map((e) => (it.date <= e ? w : 0));
    sure = true;
    breaksOn = it.date;
    const what = it.kind === 'runtime' || it.kind === 'library' ? 'end of life' : it.kind === 'model' ? 'retirement' : 'shutdown';
    parts.push({ p, reason: { text: past ? `Past its ${what} on ${it.date}` : `Published ${what} date: ${it.date}`, date: it.date, ...src() } });
  }
  // An end already reached with no day on record (a runtime line marked ended, an API listed as shut down).
  if (!sure && it.status === 'ended' && DATED_KINDS.has(it.kind)) {
    sure = true;
    breaksOn = today;
    parts.push({ p: [1, 1, 1], reason: { text: it.kind === 'runtime' || it.kind === 'library' ? 'Already past its end of life' : 'Already shut down', date: it.read_on || null, ...src() } });
  }
  // 2. Signs without a date.
  const S = weights.signs;
  const sign = (name, text, extra) => parts.push({ p: S[name], reason: { text, ...extra } });
  if (!sure && it.kind === 'api' && it.status === 'moved') sign('api_moved', 'The vendor moved this API to a new address or version; no end date published yet', src({ date: it.read_on || null }));
  if (it.status === 'deprecated') sign('deprecated', 'Marked deprecated by its maintainer', src({ date: it.read_on || null }));
  if (it.status === 'behind') sign('behind', 'A major version or more behind its latest release', src({ date: it.read_on || null }));
  if (it.archived) sign('abandoned', 'The source repository is archived by its owner', { url: it.archived_url || it.url || null, date: it.read_on || null });
  else if (validDate(it.released) && monthsBetween(it.released, today) >= weights.abandoned_months) sign('abandoned', `No release since ${it.released} (${Math.floor(monthsBetween(it.released, today))} months)`, { url: it.url || null, date: it.released });
  if (it.vendor && (it.vendor.tier === 'at_risk' || it.vendor.tier === 'watch')) sign(it.vendor.tier === 'at_risk' ? 'vendor_at_risk' : 'vendor_watch', `Vendor health for ${it.vendor.name}: ${it.vendor.tier === 'at_risk' ? 'at risk' : 'watch'}${it.vendor.line ? ` (${it.vendor.line})` : ''}`, { url: it.vendor.url || null, date: it.vendor.checked_on || null });
  if (it.header) sign('runtime_header', `Your running app got a ${it.header.kind === 'gone' ? '410 Gone answer' : `${it.header.kind} header`} from ${it.header.host}`, { url: it.header.url || null, date: it.header.date || null });

  const combine = (i) => 1 - parts.reduce((q, x) => q * (1 - (x.p[i] || 0)), 1);
  let p = H.map((_, i) => combine(i));
  if (!sure) p = p.map((x) => Math.min(x, weights.cap));
  for (let i = 1; i < p.length; i++) p[i] = Math.max(p[i], p[i - 1]);   // a longer window never has a smaller chance
  const lane = sure ? 'sure' : p[2] >= weights.lanes.likely ? 'likely' : 'safe';
  return {
    key: it.key || `${it.kind}:${it.name}@${it.version || ''}`, kind: it.kind, name: it.name, version: it.version || '', status: it.status,
    m6: p[0], m12: p[1], m24: p[2], lane, breaks_on: breaksOn,
    reasons: parts.map((x) => x.reason), fix: it.fix || null, estimate: it.estimate || null, where: it.where || null,
  };
}

const LANE_ORDER = { sure: 0, likely: 1, safe: 2 };
// One reason as a line: its text, then its date when the text does not already say it.
export const reasonText = (r) => `${r.text}${r.date && !String(r.text).includes(r.date) ? ` (${r.date})` : ''}`;

export const LANES = {
  sure: { title: 'Dies for sure', tip: 'A published end date inside 24 months, or already passed' },
  likely: { title: 'Likely', tip: `No date yet, but the signs put the 24-month chance at ${pct(WEIGHTS.lanes.likely)} or more` },
  safe: { title: 'Safe for now', tip: 'No published date and few or no signs' },
};

// items -> { today, items (sorted: what breaks first), lanes: { sure, likely, safe }, quiet, project: { m6, m12, m24 } }
// quiet = items with no sign at all (kept out of the lists, counted only).
export function forecast(items, { today, weights = WEIGHTS } = {}) {
  const all = (items || []).filter(Boolean).map((it) => forecastItem(it, { today, weights }));
  const seen = new Set();
  const list = all.filter((f) => (seen.has(f.key) ? false : seen.add(f.key)));
  const shown = list.filter((f) => f.reasons.length);
  shown.sort((a, b) => LANE_ORDER[a.lane] - LANE_ORDER[b.lane]
    || (a.breaks_on && b.breaks_on ? a.breaks_on.localeCompare(b.breaks_on) : 0)
    || b.m12 - a.m12 || b.m24 - a.m24 || a.name.localeCompare(b.name));
  const any = (k) => 1 - shown.reduce((q, f) => q * (1 - f[k]), 1);
  return {
    today, model: `Prescience ${weights.version}`,
    items: shown,
    lanes: { sure: shown.filter((f) => f.lane === 'sure'), likely: shown.filter((f) => f.lane === 'likely'), safe: shown.filter((f) => f.lane === 'safe') },
    quiet: list.length - shown.length,
    project: { m6: any('m6'), m12: any('m12'), m24: any('m24') },
  };
}

export const forecastLine = (f) => `${pct(f.m6)} / ${pct(f.m12)} / ${pct(f.m24)} within 6 / 12 / 24 months`;
export const METHOD = `Each thing found gets the chance it stops working or stops being supported within 6, 12 and 24 months. A published end date inside the window counts as near certain (runtimes and libraries ${pct(WEIGHTS.dated.runtime)}, APIs and AI models ${pct(WEIGHTS.dated.api)}, because a few are pushed back). Signs without a date add a smaller chance each: moved API ${WEIGHTS.signs.api_moved.map(pct).join('/')}, deprecated ${WEIGHTS.signs.deprecated.map(pct).join('/')}, no release for ${WEIGHTS.abandoned_months} months or an archived repository ${WEIGHTS.signs.abandoned.map(pct).join('/')}, vendor at risk ${WEIGHTS.signs.vendor_at_risk.map(pct).join('/')}, vendor on watch ${WEIGHTS.signs.vendor_watch.map(pct).join('/')}, a Sunset or Deprecation header seen at run time ${WEIGHTS.signs.runtime_header.map(pct).join('/')}, a major version behind ${WEIGHTS.signs.behind.map(pct).join('/')}. Signs combine as independent chances. Without a published date nothing is shown above ${pct(WEIGHTS.cap)}.`;

// ---- Adapters: each surface's own result -> items -------------------------------------------------------------

// A stored project summary (src/api/projects.js summary(), full items) with its vendors and Runtime Watch signals.
export function fromProject(p) {
  const vendors = p.vendors || [];
  const vendorFor = (i) => vendors.find((v) => v.via && (v.via === `package ${i.name}` || v.via === `the ${String(i.name).replace(/ API$/, '')} API`));
  const out = (p.items || []).map((i) => {
    const v = vendorFor(i);
    return {
      key: i.key, kind: i.kind, name: i.kind === 'runtime' ? PRODUCT_NAMES[i.name] || i.name : i.name, version: i.version, status: i.status, date: i.date || '', url: i.url || '', read_on: String(p.checked_at || '').slice(0, 10) || null,
      fix: i.fix || '', estimate: i.estimate || null, where: i.where || null, released: i.released || null,
      vendor: v ? { tier: v.tier, name: v.name, line: v.signs ? `${v.signs} warning sign${v.signs === 1 ? '' : 's'}` : '', url: v.signals?.[0]?.url || null, checked_on: v.checked_on } : null,
    };
  });
  for (const s of p.runtime?.signals || []) {
    if (!['sunset', 'deprecation', 'gone'].includes(s.kind)) continue;
    const hasDate = validDate(s.date) && s.kind === 'sunset';
    out.push({ key: `signal:${s.host}${s.path || ''}`, kind: hasDate ? 'api' : 'signal', name: `${s.host}${s.path || ''}`, status: hasDate ? 'scheduled' : 'unknown', date: hasDate ? s.date : '', url: '', header: { kind: s.kind, date: s.last_seen || s.date || null, host: s.host } });
  }
  return out;
}

// The Scan page's check answer (/scan/api/check: { packages, runtimes, checked_on }) plus the API findings, as items.
// apis: [{ id, name, status, date, url, read_on, fix }]
// A deprecated package's fix is the replacement its maintainer names; "update to" only when there is a newer version.
function packageFix(p, status) {
  if (status === 'ok') return '';
  const next = p.deprecated?.successor?.names?.[0] || (typeof p.deprecated?.replacement === 'string' ? p.deprecated.replacement : '');
  if (next) return `move to ${next}`;
  return p.latest && p.latest !== String(p.version) ? `update to ${p.latest}` : '';
}

export function fromCheck({ apis = [], answers = {}, archived = null } = {}) {
  const day = answers.checked_on || null;
  const out = [];
  for (const a of apis) out.push({ key: `api:${a.id}`, kind: a.kind === 'model' ? 'model' : 'api', name: a.name, status: a.status, date: a.date || '', url: a.url || a.notice || '', read_on: a.read_on || a.noticeRead || null, fix: a.fix || '' });
  for (const r of answers.runtimes || []) {
    if (!r || r.status === 'unknown') continue;
    out.push({ key: `runtime:${r.product}@${r.version}`, kind: 'runtime', name: r.name || PRODUCT_NAMES[r.product] || r.product, version: r.version, status: r.status === 'supported' ? 'ok' : r.status, date: r.eol || '', url: r.url || '', read_on: day, fix: r.next ? `move to ${r.name || PRODUCT_NAMES[r.product] || r.product} ${r.next.cycle}` : '' });
  }
  for (const p of answers.packages || []) {
    if (!p || p.error) continue;
    const status = p.deprecated ? 'deprecated' : p.behindMajor ? 'behind' : 'ok';
    out.push({ key: `package:${p.eco}:${p.name}@${p.version}`, kind: 'package', name: p.name, version: p.version, status, date: '', url: p.deprecated?.source || p.url || '', read_on: day, released: p.released || null, fix: packageFix(p, status) });
  }
  if (archived) out.push({ key: `repo:${archived.path}`, kind: 'package', name: `repository ${archived.path}`, status: 'unknown', archived: true, archived_url: archived.url, read_on: day });
  return out;
}
