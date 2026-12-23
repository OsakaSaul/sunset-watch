// Row 6569: the ten price and plan changes the vendors announced, read back from the web archive to test priceHistory.
// Shared by the local script (scripts/price-history-run.mjs --only known) and the Worker job that now does the same run
// a step at a time (src/jobs/price-history-known.js): the PC run kept being stopped for low memory, and the archive
// answers 429 to a burst.

// Ten changes the vendors announced, with the window before and after (YYYYMMDD) and what should be found.
export const KNOWN = [
  { name: 'Heroku free dynos ended 2022-11-28', url: 'https://www.heroku.com/pricing', before: ['20220901', '20221020'], after: ['20221215', '20230228'], expect: ['free_plan_cut', 'plan_removed'] },
  { name: 'GitLab Premium $19 to $29, 2023-04-03', url: 'https://about.gitlab.com/pricing/', before: ['20230101', '20230301'], after: ['20230415', '20230615'], expect: ['price_up'] },
  { name: 'Docker subscriptions up, 2024-12-10', url: 'https://www.docker.com/pricing/', before: ['20240901', '20241120'], after: ['20241215', '20250228'], expect: ['price_up'] },
  { name: 'PlanetScale Hobby plan removed, 2024-04-08', url: 'https://planetscale.com/pricing', before: ['20240101', '20240305'], after: ['20240415', '20240615'], expect: ['free_plan_cut', 'plan_removed'] },
  { name: 'Slack Pro $6.67 to $7.25, 2022-09-01', url: 'https://slack.com/pricing', before: ['20220601', '20220820'], after: ['20220910', '20221130'], expect: ['price_up'] },
  { name: 'Railway free plan replaced by a trial, 2023-08', url: 'https://railway.app/pricing', before: ['20230501', '20230720'], after: ['20230901', '20231130'], expect: ['free_plan_cut', 'plan_removed'] },
  { name: 'Basecamp to per-user pricing, 2022-10', url: 'https://basecamp.com/pricing', before: ['20220701', '20220920'], after: ['20221110', '20230131'], expect: ['billing_unit_changed', 'price_up', 'price_down', 'plan_removed'] },
  { name: 'SendGrid free plan replaced by a trial, 2025-05', url: 'https://sendgrid.com/en-us/pricing', before: ['20250201', '20250420'], after: ['20250601', '20250831'], expect: ['free_plan_cut', 'plan_removed'] },
  { name: 'Figma seat prices changed, 2025-03-11', url: 'https://www.figma.com/pricing/', before: ['20241201', '20250225'], after: ['20250320', '20250531'], expect: ['price_up', 'billing_unit_changed'] },
  { name: 'Fly.io free allowances ended for new organisations, 2024-10', url: 'https://fly.io/docs/about/pricing/', before: ['20240701', '20240920'], after: ['20241101', '20250131'], expect: ['free_plan_cut', 'limit_lowered', 'plan_removed'] },
];

export const cdxUrl = (url, from, to) => `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&from=${from}&to=${to}&output=json&filter=statuscode:200&fl=timestamp&limit=200`;
export const copyUrl = (url, ts) => `https://web.archive.org/web/${ts}id_/${url}`;

// The timestamps in a CDX JSON answer (the first row is the header).
export function cdxTimestamps(text) {
  try { return JSON.parse(text || '[]').slice(1).map((r) => String(r[0])); } catch { return []; }
}

// Two different captures in the window: the last one, and the latest one at least `gap` days before it. -> [a, b] or null
export function pickPair(ts, gap = 2) {
  if (!ts || ts.length < 2) return null;
  const day = (t) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8)) / 86400000;
  const b = ts[ts.length - 1];
  const a = [...ts].reverse().find((t) => day(b) - day(t) >= gap) || ts[0];
  return a === b ? null : [a, b];
}

export const tsIso = (t) => `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10) || '00'}:${t.slice(10, 12) || '00'}:00Z`;

// A Retry-After header (seconds, or an HTTP date) -> milliseconds from nowMs, or null when absent or unreadable.
export function retryAfterMs(header, nowMs) {
  if (header == null || header === '') return null;
  const s = String(header).trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.max(0, t - nowMs) : null;
}

// The wait after the n-th 429 in a row (n from 1): 30, 60, 120, 240 minutes, then 6 hours at most.
export const backoffMinutes = (n) => Math.min(360, 30 * 2 ** Math.max(0, n - 1));

// "hit" when a change of an expected type is found, "miss" when none is, "not readable" with fewer than 4 readable copies.
export function knownResult(k, readable, types) {
  if (readable < 4) return 'not readable';
  return types.some((t) => k.expect.includes(t)) ? 'hit' : 'miss';
}
