// Row 6135: what the Doomsday Check found about a company, as plain dated sentences, each with the link behind it.
// Four places are checked:
//   1. records: layoff notices, company filings, funding filings, top departures (the weekly lookup, vendor_risk), plus
//      the domain registration end date;
//   2. its public status page: incidents in the last 30 days (doomsday_status, read once a day, free);
//   3. our list of APIs being retired (the graveyard registry): an API of this company ending or just ended;
//   4. its own pricing, docs, changelog and status pages (vendor_pages): a worrying change in the last 90 days.
// A finding that is a warning sign counts on the meter: 0 healthy, 1 watch, 2 or more at risk. Never says a company is
// closing. No data-source names in any sentence (the records are linked instead).
import { cleanVendorDomain, healthOf } from './vendor-risk.js';

// DOOMSDAY_STATUS=0 turns the status-page reads off (the tests do; nothing else reaches another site there).
export const statusReadsOn = (env = {}) => String(env.DOOMSDAY_STATUS ?? '1') !== '0';
// Row 6151: DOOMSDAY_PAGES=0 turns off reading a company's own pages from the Doomsday Check (the tests do).
export const pageReadsOn = (env = {}) => String(env.DOOMSDAY_PAGES ?? '1') !== '0';
export const STATUS_DAYS = 30;
export const STATUS_HOURS = 24;                    // a status page is read again after a day
export const STATUS_SIGN = { incidents: 5, major: 2 };   // 5+ incidents in 30 days, or 2+ major or critical ones
export const UA = 'scriptsold-doomsday/0.1 (+https://scriptsold.com/doomsday)';
const DAY = 86400000;

const https = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The status hosts worth trying for a domain, in order. stripe.com -> status.stripe.com, www.stripestatus.com, stripestatus.com
export function statusHosts(domain) {
  const label = String(domain).split('.')[0];
  return [`status.${domain}`, `www.${label}status.com`, `${label}status.com`];
}

// Read one company's status feed. -> the doomsday_status row to store (host NULL when no feed answered).
export async function readStatus(ctx, domain, nowMs = ctx.now()) {
  for (const host of statusHosts(domain)) {
    let j = null;
    try {
      const r = await ctx.fetch(`https://${host}/api/v2/incidents.json`, { headers: { 'user-agent': UA, accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const t = await r.text();
      if (t.length > 2_000_000) continue;
      j = JSON.parse(t);
    } catch { continue; }
    if (!j || !Array.isArray(j.incidents)) continue;
    const cut = nowMs - STATUS_DAYS * DAY;
    const all = j.incidents.filter((i) => i && i.created_at && Number.isFinite(Date.parse(i.created_at)));
    const recent = all.filter((i) => Date.parse(i.created_at) > cut).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const items = recent.slice(0, 3).map((i) => ({
      name: String(i.name || 'Incident').replace(/\s+/g, ' ').slice(0, 120),
      date: String(i.created_at).slice(0, 10),
      impact: ['none', 'minor', 'major', 'critical', 'maintenance'].includes(i.impact) ? i.impact : 'minor',
      url: https(i.shortlink) || (i.id && /^[a-z0-9]+$/i.test(i.id) ? `https://${host}/incidents/${i.id}` : ''),
    }));
    return {
      domain, host, page_url: `https://${host}/`, incidents_30d: recent.length,
      major_30d: recent.filter((i) => i.impact === 'major' || i.impact === 'critical').length,
      capped: all.length >= 50 && recent.length === all.length ? 1 : 0, items_json: JSON.stringify(items),
    };
  }
  return { domain, host: null, page_url: null, incidents_30d: null, major_30d: null, capped: 0, items_json: '[]' };
}

export async function storeStatus(ctx, s, iso) {
  await ctx.db.prepare(`INSERT INTO doomsday_status (domain, host, page_url, incidents_30d, major_30d, capped, items_json, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (domain) DO UPDATE SET host = excluded.host, page_url = excluded.page_url, incidents_30d = excluded.incidents_30d, major_30d = excluded.major_30d, capped = excluded.capped, items_json = excluded.items_json, checked_at = excluded.checked_at`)
    .bind(s.domain, s.host, s.page_url, s.incidents_30d, s.major_30d, s.capped, s.items_json, iso).run();
}

// ── Sentences ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// One stored record -> a plain sentence. The stored text is never shown as it is (it can name where it came from).
export function recordSentence(s, today) {
  const d = s.date ? String(s.date).slice(0, 10) : '';
  const people = /covering ([\d,]+) employees?/i.exec(String(s.text || ''));
  switch (s.kind) {
    case 'layoff_notice': return `Layoff notice filed${d ? ` ${d}` : ''}${people ? `, covering ${people[1]} employees` : ''}`;
    case 'layoff_notice_same_name': return `Layoff notice filed under a similar company name${d ? ` on ${d}` : ''}`;
    case 'layoff_8k': return `Layoffs reported in a company filing${d ? ` dated ${d}` : ''}`;
    case 'funding_gap': return d ? `No new funding filing since ${d} (${plural(daysBetween(d, today), 'day')})` : 'No recent funding filing on record';
    case 'executive_departure': return `A senior departure was filed${d ? ` on ${d}` : ''}`;
    case 'acquisition': return `An acquisition was filed${d ? ` on ${d}` : ''}`;
    case 'changelog_silence': return `Its changelog has not moved since ${d || 'a long time ago'}`;
    case 'domain_expiry': return `Its domain registration ends on ${d}`;
    default: return `A public record${d ? ` dated ${d}` : ''}`;
  }
}
// Why a site's own pages could not be read (vendor_sites.discover_status), in plain words.
export const PAGE_WHY = {
  ok: 'its home page links to no pricing, docs or changelog page we could read',
  robots: 'the site asks automated readers not to read it, so we did not',
  needs_js: 'its pages only show their text with JavaScript, which we do not run',
  error: 'the site did not answer',
  not_html: 'the site did not send a web page',
  reading: 'being read now',
};
const pageWhy = (st) => PAGE_WHY[st] || (/^http_\d+$/.test(String(st || '')) ? `the site answered with an error (${String(st).slice(5)})` : null);
const ICON = { layoff_notice: 'people', layoff_notice_same_name: 'people', layoff_8k: 'people', funding_gap: 'money', executive_departure: 'door', acquisition: 'merge', changelog_silence: 'quiet', domain_expiry: 'clock', page_change: 'page', status: 'pulse', api_end: 'plug' };

// ── Everything about one company ───────────────────────────────────────────────────────────────────────────────────────
// domain; row: vendor_risk row or null; status: doomsday_status row or null; pages: vendorPageInfo entry or null;
// registry: the dead-API list; today: 'YYYY-MM-DD'; name: shown name.
// Row 6151: complete = all four places were tried (src/api/doomsday.js partsOf). A complete check with nothing readable is
// "Unknown" with the reasons, never "Not checked"; pages.discover_status says why a site's pages could not be read.
// -> { tier, label, n, findings: [{ kind, icon, text, date, url, sign, sub? }], checked: [{ what, result, found }], h }
export function doomFrom({ domain, name, row, status, pages, registry, today, complete = false }) {
  const h = healthOf({ domain, name }, row && row.warning_signs != null ? row : null, { today, pages });
  const findings = [];
  // 1. records (and the domain end date, and a page change: healthOf already orders them, the page change first)
  for (const s of h.signals) {
    const text = s.kind === 'page_change' ? s.label : recordSentence({ ...s, text: '' , date: s.date }, today);
    findings.push({ kind: s.kind, icon: ICON[s.kind] || 'page', text, date: s.kind === 'page_change' ? (s.seen || '') : s.date, url: https(s.url), sign: true, quote: s.snippet || '' });
  }
  // layoff head counts come from the stored record text: add them back to the sentence
  if (row?.signals_json) {
    let raw = [];
    try { raw = JSON.parse(row.signals_json); } catch { raw = []; }
    for (const f of findings) {
      if (f.kind !== 'layoff_notice') continue;
      const r = raw.find((x) => x.kind === 'layoff_notice' && String(x.date || '') === String(f.date || ''));
      if (r) f.text = recordSentence({ kind: 'layoff_notice', date: f.date, text: r.text }, today);
    }
  }
  // 2. status page
  let statusSign = false;
  if (status && status.host && status.incidents_30d != null) {
    const n = status.incidents_30d, m = status.major_30d || 0;
    statusSign = n >= STATUS_SIGN.incidents || m >= STATUS_SIGN.major;
    let items = [];
    try { items = JSON.parse(status.items_json || '[]'); } catch { items = []; }
    if (n > 0) {
      findings.push({
        kind: 'status', icon: ICON.status, sign: statusSign, url: https(status.page_url), date: items[0]?.date || '',
        text: `Status page shows ${status.capped ? `${n} or more` : n} ${n === 1 ? 'incident' : 'incidents'} in the last ${STATUS_DAYS} days${m ? `, ${m} of them major or critical` : ''}`,
        sub: items.map((i) => ({ text: i.name, date: i.date, url: https(i.url), major: i.impact === 'major' || i.impact === 'critical' })),
      });
    }
  }
  // 3. APIs of this company being retired (or retired in the last year)
  const apis = (registry?.apis || []).filter((a) => (a.hosts || []).some((x) => cleanVendorDomain(x) === domain));
  let apiSign = false;
  for (const a of apis) {
    const date = /^\d{4}-\d{2}(-\d{2})?$/.test(a.date || '') ? a.date : '';
    const ahead = date && date >= today.slice(0, date.length);
    const recentEnd = a.status === 'ended' && date && daysBetween(date.length === 7 ? `${date}-01` : date, today) <= 365;
    if (a.status === 'scheduled' && ahead) { apiSign = true; findings.push({ kind: 'api_end', icon: ICON.api_end, sign: true, url: https(a.source?.url), date, text: `${a.name}: retirement announced for ${date}` }); }
    else if (recentEnd) { apiSign = true; findings.push({ kind: 'api_end', icon: ICON.api_end, sign: true, url: https(a.source?.url), date, text: `${a.name} was retired on ${date}` }); }
  }
  const tierKnown = h.tier !== 'unknown' || Boolean(row && !row.error && row.checks_run !== 0) ||   // row 6143: a lookup that reports 0 checks run knows nothing
    Boolean(status && status.host) || apis.length > 0 || Boolean(pages?.checked);   // row 6151: pages read count too
  const n = (h.tier === 'unknown' ? (pages?.sign ? 1 : 0) : (h.signs || 0)) + (statusSign ? 1 : 0) + (apiSign ? 1 : 0);
  const tier = !tierKnown && !n ? 'unknown' : n === 0 ? 'healthy' : n === 1 ? 'watch' : 'at_risk';
  // A layoff reported in a company filing on the same day as a layoff notice is the same event: one line, two links.
  const notice = findings.find((f) => f.kind === 'layoff_notice');
  const dup = notice && findings.find((f) => f.kind === 'layoff_8k' && f.date === notice.date);
  if (dup) { notice.url2 = dup.url; notice.text += ', also reported in a company filing'; findings.splice(findings.indexOf(dup), 1); }
  // signs first; among them the most serious kind first (records, then APIs ending, then the vendor's pages, then the
  // status page); then the newest
  const RANK = { layoff_notice: 0, layoff_8k: 0, layoff_notice_same_name: 1, acquisition: 1, executive_departure: 1, api_end: 2, funding_gap: 3, changelog_silence: 3, domain_expiry: 3, page_change: 4, status: 5 };
  findings.sort((a, b) => Number(b.sign) - Number(a.sign) || (RANK[a.kind] ?? 6) - (RANK[b.kind] ?? 6) || String(b.date).localeCompare(String(a.date)));
  // What was checked, in plain words (shown with every result, and on its own when nothing was found)
  const recCount = h.signals.filter((s) => s.kind !== 'page_change' && s.kind !== 'domain_expiry').length;
  const checked = [
    { what: 'Layoff notices, company filings, funding filings and top departures',
      result: !row ? 'not checked yet' : row.error === 'queued' ? 'waiting for our next records run (every 30 minutes)'
        : row.error && row.warning_signs == null ? (row.error === 'company not identified' ? 'we could not tell which company runs this website, so there were no company records to read' : 'the last check did not finish')
        : row.warning_signs == null || row.checks_run === 0 ? 'no company records found for this website' : recCount ? `${plural(recCount, 'record')} found` : 'none found', found: recCount > 0 },
    { what: 'Its public status page',
      result: !status ? 'not read yet' : !status.host ? 'no public status feed found' : `${status.capped ? `${status.incidents_30d} or more` : status.incidents_30d} ${status.incidents_30d === 1 ? 'incident' : 'incidents'} in ${STATUS_DAYS} days`, found: Boolean(status && status.incidents_30d) },
    { what: 'Our list of APIs being retired', result: apis.length ? `${plural(apis.length, 'API')} of this company on the list` : 'none from this company', found: apiSign },
    { what: 'Its own pricing, docs, changelog and status pages', result: pages?.sign ? 'a worrying change in the last 90 days' : pages?.checked ? `${plural(pages.checked, 'page')} read, no worrying change` : pageWhy(pages?.discover_status) || 'not read yet', found: Boolean(pages?.sign) },
  ];
  // Row 6151: a check that tried all four places and could read nothing says so; "Not checked" is only for a check not run.
  // Row 6151: which of the four places had something we could read (the verdict line names the others).
  checked[0].read = Boolean(row && !row.error && row.warning_signs != null && row.checks_run !== 0);
  checked[1].read = Boolean(status && status.host);
  checked[2].read = true;
  checked[3].read = Boolean(pages?.checked);
  return { tier, label: { healthy: 'Healthy', watch: 'Watch', at_risk: 'At risk', unknown: complete ? 'Unknown' : 'Not checked' }[tier], n, findings, checked, h, statusSign, apiSign, complete };
}
