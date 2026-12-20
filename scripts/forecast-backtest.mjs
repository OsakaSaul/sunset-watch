// Row 6067: back-test of the Prescience forecast (public/scan/forecast.js) on things that really died.
//   node scripts/forecast-backtest.mjs            re-reads release histories from npm and PyPI, writes data/forecast-backtest.json
//   node scripts/forecast-backtest.mjs --offline  recomputes from the release dates already saved in that file
// For each death we ask: run the model on the day 12 months (and 6 months) before, with ONLY what was public that day.
//   A. AI model retirements (data/retirements.json): the vendor's notice date is on record, so on day T the model knows
//      the end date only if the notice was out by T.
//   B. Dead APIs with an SDK package (data/registry.json): the package's release history says whether it had gone quiet
//      by day T (no release for WEIGHTS.abandoned_months). The registry keeps no notice dates for these, so the
//      published-date rule is NOT replayed for them (stated in the result): this part tests the no-release sign alone.
//   C. Control: official SDKs of vendors that are alive today (src/lib/vendor-risk.js), replayed 24 months ago: any
//      "Likely" or "Dies for sure" there is a false alarm.
// Vendor health and Runtime Watch signs cannot be replayed (no dated history), so they are left out and the result says so.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forecastItem, addMonths, WEIGHTS } from '../public/scan/forecast.js';
import { VENDOR_PACKAGES } from '../src/lib/vendor-risk.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'data', 'forecast-backtest.json');
const readJson = (...p) => JSON.parse(readFileSync(join(root, ...p), 'utf8'));
const offline = process.argv.includes('--offline');
const today = new Date().toISOString().slice(0, 10);
const UA = { 'user-agent': 'scriptsold-backtest/1.0 (+https://scriptsold.com/prescience)' };
const saved = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;

// Release days of a package: ['YYYY-MM-DD', ...]
async function releases(eco, name) {
  const key = `${eco}:${name}`;
  if (offline) return saved?.release_days?.[key] || null;   // only the days the replay needs (see compact below)
  try {
    if (eco === 'npm') {
      const r = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`, { headers: UA });
      if (!r.ok) return null;
      const t = (await r.json()).time || {};
      return Object.entries(t).filter(([k]) => k !== 'created' && k !== 'modified').map(([, v]) => String(v).slice(0, 10)).sort();
    }
    const r = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { headers: UA });
    if (!r.ok) return null;
    return Object.values((await r.json()).releases || {}).flat().map((f) => String(f.upload_time || '').slice(0, 10)).filter(Boolean).sort();
  } catch { return null; }
}
const lastBefore = (days, t) => (days || []).filter((d) => d <= t).pop() || null;
const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

const releaseDays = {};
const result = { run_on: today, model: `Prescience ${WEIGHTS.version}`, rule: { warned: 'Lane "Dies for sure" or "Likely" on the day', called: 'Chance within the window at least 50%' } };

// A. AI model retirements
const ret = readJson('data', 'retirements.json').items.filter((i) => i.status === 'ended' && /^\d{4}-\d{2}-\d{2}$/.test(i.date) && /^\d{4}-\d{2}-\d{2}$/.test(i.noticeDate || ''));
const partA = { what: 'AI model retirements with a notice date on record', n: ret.length, by_window: {}, lead_days_median: null, examples: [] };
for (const [m, key] of [[12, 'm12'], [6, 'm6']]) {
  let warned = 0, called = 0;
  for (const i of ret) {
    const T = addMonths(i.date, -m);
    const known = i.noticeDate <= T;
    const f = forecastItem({ kind: 'model', name: i.ids[0], status: known ? 'scheduled' : 'ok', date: known ? i.date : '', url: i.source?.url }, { today: T });
    if (f.lane !== 'safe') warned += 1;
    if (f[key] >= 0.5) called += 1;
  }
  partA.by_window[`${m}_months_before`] = { warned, called, hit_rate_pct: rate(called, ret.length) };
}
const leads = ret.map((i) => (Date.parse(i.date) - Date.parse(i.noticeDate)) / 86400000).sort((a, b) => a - b);
partA.lead_days_median = leads.length ? leads[Math.floor(leads.length / 2)] : null;
partA.share_noticed_12m_ahead_pct = rate(leads.filter((d) => d >= 365).length, leads.length);
result.models = partA;

// B. Dead APIs with an SDK package
const reg = readJson('data', 'registry.json').apis.filter((a) => a.status === 'ended' && a.date && a.packages);
const partB = { what: 'Shut-down APIs with an SDK package, no-release sign only (the registry keeps no notice dates)', n: 0, by_window: {}, cases: [] };
const cases = [];
for (const a of reg) {
  for (const [eco, names] of Object.entries(a.packages)) for (const name of names) {
    const days = await releases(eco, name);
    releaseDays[`${eco}:${name}`] = days;
    if (!days || !days.length) continue;
    cases.push({ api: a.id, died: a.date, eco, name, days });
  }
}
// One case per API: its quietest package (the one most likely to show the sign).
const perApi = new Map();
for (const c of cases) {
  const T = addMonths(c.died, -12);
  const lb = lastBefore(c.days, T);
  if (!lb) continue;   // the package did not exist yet
  const prev = perApi.get(c.api);
  if (!prev || lb < prev.lb) perApi.set(c.api, { ...c, lb });
}
partB.n = perApi.size;
for (const [m, key] of [[12, 'm12'], [6, 'm6']]) {
  let warned = 0, called = 0;
  for (const c of perApi.values()) {
    const T = addMonths(c.died, -m);
    const f = forecastItem({ kind: 'package', name: c.name, status: 'ok', released: lastBefore(c.days, T) }, { today: T });
    if (f.lane !== 'safe') warned += 1;
    if (f[key] >= 0.5) called += 1;
    if (m === 12) partB.cases.push({ api: c.api, died: c.died, package: `${c.eco}:${c.name}`, last_release_12m_before: lastBefore(c.days, T), lane: f.lane, m24_pct: Math.round(f.m24 * 100) });
  }
  partB.by_window[`${m}_months_before`] = { warned, called, warned_pct: rate(warned, perApi.size), hit_rate_pct: rate(called, perApi.size) };
}
result.apis = partB;

// C. Control: SDKs of vendors alive today, replayed 24 months ago
const T0 = addMonths(today, -24);
const ctrl = { what: `Official SDKs of vendors alive on ${today}, replayed on ${T0}`, n: 0, false_alarms: 0, false_alarm_pct: null, alarms: [] };
for (const name of Object.keys(VENDOR_PACKAGES.npm || {})) {
  const days = await releases('npm', name);
  releaseDays[`npm:${name}`] = days;
  const lb = lastBefore(days, T0);
  if (!lb) continue;
  ctrl.n += 1;
  const f = forecastItem({ kind: 'package', name, status: 'ok', released: lb }, { today: T0 });
  if (f.lane !== 'safe') { ctrl.false_alarms += 1; ctrl.alarms.push({ package: name, last_release: lb }); }
}
ctrl.false_alarm_pct = rate(ctrl.false_alarms, ctrl.n);
result.control = ctrl;
result.not_replayed = 'Vendor health, Runtime Watch headers, deprecation flags and moved-API notices have no dated history on record, so the back-test cannot replay them; their weights are starting points.';
// Keep only what the replay reads: the last release before each replay day, per package (a full history is megabytes).
const needDays = [T0, ...[...perApi.values()].flatMap((c) => [addMonths(c.died, -12), addMonths(c.died, -6)])];
const compact = {};
for (const [k, days] of Object.entries(releaseDays)) if (days) compact[k] = [...new Set(needDays.map((t) => lastBefore(days, t)).filter(Boolean))].sort();
result.release_days = compact;
if (!offline) writeFileSync(OUT, `${JSON.stringify(result, null, 1)}\n`);   // --offline only recomputes and prints
const s = (x) => JSON.stringify(x);
console.log('A models', partA.n, s(partA.by_window), 'median lead days', partA.lead_days_median, 'noticed 12m ahead %', partA.share_noticed_12m_ahead_pct);
console.log('B apis', partB.n, s(partB.by_window));
console.log('C control', ctrl.n, 'false alarms', ctrl.false_alarms, ctrl.false_alarm_pct, '%');
