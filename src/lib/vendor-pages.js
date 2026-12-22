// Row 6055: vendor page watch. For each vendor of a watched project (and each graveyard vendor with an official
// deprecation or changelog page) up to four of the vendor's own pages are kept: pricing, API docs or deprecations,
// changelog, status. They are found from the links on the vendor's home page, read once a week, reduced to their main
// text and compared with the last text. A change that mentions retiring, deprecating, sunsetting, a price increase and
// the like, or a date in the next 18 months, becomes one more vendor-health sign ("Docs mention retiring ... on <date>").
// Pure helpers here; the weekly job is src/jobs/vendor-pages.js. No Node-only import: this runs in the Worker.

import { minusHours } from './time.js';

export const UA = 'scriptsold-pages/0.1 (+https://scriptsold.com/projects/)';
export const KINDS = ['pricing', 'terms', 'docs', 'changelog', 'status'];   // row 6222: terms
export const KIND_WORDS = { pricing: 'Price page', terms: 'Terms', docs: 'Docs', changelog: 'Changelog', status: 'Status page' };
const KIND_VERB = { pricing: 'mentions', terms: 'mention', docs: 'mention', changelog: 'mentions', status: 'mentions' };
export const PAGE_DAYS = 7;            // one request per URL per week
export const SIGN_DAYS = 90;           // a meaningful change counts as a sign for 90 days
export const DATE_WINDOW_DAYS = 548;   // "a date in the next 18 months"
export const MAX_HTML = 600 * 1024;    // bytes read from a page at most
export const MAX_TEXT = 200 * 1024;    // main text kept at most
export const MIN_TEXT = 300;           // less than this from a page that has scripts: it needs JavaScript, skipped

const baseDomain = (h) => String(h || '').toLowerCase().replace(/\.$/, '').split('.').slice(-2).join('.');
export const sameSite = (url, domain) => { try { return baseDomain(new URL(url).hostname) === baseDomain(domain); } catch { return false; } };

// ── robots.txt ──────────────────────────────────────────────────────────────────────────────────────────────────────
// The rules for our user agent: the group naming "scriptsold" if there is one, else the "*" group. Longest match wins,
// Allow wins a tie; "*" and "$" in a path are honoured. -> [{ allow, path }]
export function robotsRules(text, agent = 'scriptsold') {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return pick.flatMap((g) => g.rules).filter((r) => r.path !== '' || !r.allow);
}
const ruleRe = (p) => new RegExp(`^${p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$|\$$/, '$')}`);
export function robotsAllows(rules, url) {
  let path;
  try { const u = new URL(url); path = u.pathname + u.search; } catch { return false; }
  let best = null;
  for (const r of rules) {
    if (r.path === '') continue;   // "Disallow:" with nothing allows everything
    if (!ruleRe(r.path).test(path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

// ── Main text ───────────────────────────────────────────────────────────────────────────────────────────────────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
  return ENT[e.toLowerCase()] ?? m;
});
// The page's main text, one line per block: <main> or <article> when the page has one, else <body>; scripts, styles,
// navigation, headers, footers and forms removed. -> { text, scripts } (scripts: the page had script tags)
export function mainText(html) {
  let h = String(html || '').slice(0, MAX_HTML);
  const scripts = /<script\b/i.test(h);
  h = h.replace(/<!--[\s\S]*?-->/g, ' ');
  h = h.replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const pick = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(h) || /<article\b[^>]*>([\s\S]*?)<\/article\s*>/i.exec(h) || /<body\b[^>]*>([\s\S]*)/i.exec(h);
  if (pick) h = pick[1];
  h = h.replace(/<(nav|header|footer|form|aside)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  h = h.replace(/<(br|hr)\b[^>]*>/gi, '\n').replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|dt|dd|pre|blockquote|details|summary)\b[^>]*>/gi, '\n');
  h = decode(h.replace(/<[^>]+>/g, ' '));
  const out = [];
  let size = 0;
  for (const raw of h.split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 3 || line === out[out.length - 1]) continue;
    size += line.length + 1;
    if (size > MAX_TEXT) break;
    out.push(line);
  }
  return { text: out.join('\n'), scripts };
}

// ── Diff ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lines added and removed (as sets: a moved line is no change). -> { added, removed } (each at most `max`, shortened)
export function diffLines(oldText, newText, max = 20) {
  const a = String(oldText || '').split('\n').filter(Boolean), b = String(newText || '').split('\n').filter(Boolean);
  const sa = new Set(a), sb = new Set(b);
  const cut = (l) => (l.length > 200 ? `${l.slice(0, 197)}...` : l);
  const added = [...new Set(b.filter((l) => !sa.has(l)))], removed = [...new Set(a.filter((l) => !sb.has(l)))];
  return { added: added.slice(0, max).map(cut), removed: removed.slice(0, max).map(cut), addedCount: added.length, removedCount: removed.length, addedAll: added, removedAll: removed };
}

// ── Flag words and dates ────────────────────────────────────────────────────────────────────────────────────────────
// [label, the verb for a sign, pattern]
export const FLAGS = [
  ['deprecat', 'deprecating', /\bdeprecat/i],
  ['sunset', 'sunsetting', /\bsunset(s|ting|ted)?\b/i],
  ['end of life', 'end of life', /\bend[- ]of[- ](life|support)\b|\bEOL\b/],
  ['retire', 'retiring', /\bretir(e|es|ed|ing|ement)\b/i],
  ['discontinu', 'discontinuing', /\bdiscontinu/i],
  ['shut down', 'shutting down', /\bshut(s|ting)?[- ]?down\b/i],
  ['price increase', 'a price increase', /\bprice (increase|change|rise)s?\b|\bprices? (will )?(increase|rise|go up|change)\b|\bincreas\w* (our |the |its )?pric/i],
  ['removed', 'removing', /\bremov(e|ed|es|al|ing)\b/i],
  ['version cutoff', 'a version cutoff', /\bv\d+(\.\d+)?\b[^.]{0,80}?\b(deprecat|retir|sunset|remov|end of|no longer|stop|discontinu)/i],
];
export const flagsOf = (line) => FLAGS.filter(([, , re]) => re.test(line)).map(([label]) => label);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const pad = (n) => String(n).padStart(2, '0');
const mon = (s) => MONTHS.indexOf(String(s).slice(0, 3).toLowerCase()) + 1;
// Dates written in a line. -> ['YYYY-MM-DD' | 'YYYY-MM'] (a month alone is the month)
export function datesIn(line) {
  const s = String(line || '');
  const out = [];
  const ok = (y, m, d) => y >= 2000 && y < 2100 && m >= 1 && m <= 12 && (!d || (d >= 1 && d <= 31));
  for (const m of s.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) if (ok(+m[1], +m[2], +m[3])) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of s.matchAll(new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)\\b`, 'gi'))) if (ok(+m[3], mon(m[1]), +m[2])) out.push(`${m[3]}-${pad(mon(m[1]))}-${pad(m[2])}`);
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON},?\\s+(20\\d\\d)\\b`, 'gi'))) if (ok(+m[3], mon(m[2]), +m[1])) out.push(`${m[3]}-${pad(mon(m[2]))}-${pad(m[1])}`);
  const days = new Set(out.map((d) => d.slice(0, 7)));
  for (const m of s.matchAll(new RegExp(`\\b${MON}\\s+(20\\d\\d)\\b`, 'gi'))) { const k = `${m[2]}-${pad(mon(m[1]))}`; if (ok(+m[2], mon(m[1])) && !days.has(k)) out.push(k); }
  return [...new Set(out)];
}
// A date inside [today, today + 18 months]. A month alone counts when its last day is not past.
export function inWindow(date, today) {
  const t = Date.parse(`${today}T00:00:00Z`);
  let d;
  if (date.length === 7) { const [y, m] = date.split('-').map(Number); d = Date.UTC(y, m, 0); } else d = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(d) && d >= t && d <= t + DATE_WINDOW_DAYS * 86400000;
}

// The sign a change makes, or null. kind: pricing | docs | changelog | status; added: the added lines.
// Meaningful = an added line with a flag word, or with a date in the next 18 months. The best line has both.
export function signOf(kind, added, today) {
  let best = null;
  for (const line of added || []) {
    const flags = flagsOf(line);
    const dates = datesIn(line).filter((d) => inWindow(d, today));
    if (!flags.length && !dates.length) continue;
    const score = (flags.length ? 2 : 0) + (dates.length ? 1 : 0) + (flags.some((f) => f !== 'removed') ? 1 : 0);
    if (!best || score > best.score) best = { line, flags, date: dates.sort()[0] || null, score };
  }
  if (!best) return null;
  const pref = best.flags.find((f) => f !== 'removed') || best.flags[0];
  const verb = pref ? FLAGS.find(([l]) => l === pref)[1] : 'a date';
  const snippet = best.line.length > 220 ? `${best.line.slice(0, 217)}...` : best.line;
  return { text: `${KIND_WORDS[kind] || 'Vendor page'} ${KIND_VERB[kind] || 'mentions'} ${verb}${best.date ? ` on ${best.date}` : ''}`, date: best.date, flags: best.flags, snippet };
}

// ── Finding the four pages from the vendor's own links ─────────────────────────────────────────────────────────────
const KIND_TESTS = {
  pricing: [(u, t) => /\/(pricing|plans|price)(\/|$|\?|#|\.html)/i.test(u.pathname) || /^(pricing|plans|plans (&|and) pricing)$/i.test(t)],
  // row 6222: the terms of service (not privacy, cookies or a data processing addendum)
  terms: [(u, t) => /\/(terms|tos|terms-of-(service|use)|terms-and-conditions|legal\/terms[\w-]*|legal\/tos)(\/|$|\.html)/i.test(u.pathname) || /^(terms|terms of (service|use)|terms (&|and) conditions)$/i.test(t)],
  docs: [(u, t) => /deprecat|sunset|retire|end-?of-?life|breaking-?changes|migrat/i.test(u.pathname), (u, t) => /^(docs|developers?|documentation)\./i.test(u.hostname) || /\/(docs|documentation|developers?|api-reference|reference)(\/|$)/i.test(u.pathname), (u, t) => /\b(api reference|api docs|developer docs|docs|documentation)\b/i.test(t)],
  changelog: [(u, t) => /change-?log|release-?notes|whats-?new|what-s-new|\/updates?(\/|$)/i.test(u.pathname) || /^(changelog|release notes|what's new|updates)$/i.test(t)],
  status: [(u, t) => /^status\./i.test(u.hostname) || /\/status\/?$/i.test(u.pathname) || /^(status|system status|service status)$/i.test(t)],
};
// The vendor's home page HTML -> { pricing, docs, changelog, status } (absolute https URLs on the vendor's own site, or
// a known status host). The first link that passes the kind's tests, in order of the tests.
export function discoverPages(html, homeUrl, domain) {
  const links = [];
  for (const m of String(html || '').slice(0, MAX_HTML).matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])([^"'#][^"']*)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try { u = new URL(decode(m[2]), homeUrl); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const statusHost = /(^|\.)(statuspage\.io|status\.io|instatus\.com|betteruptime\.com)$/i.test(u.hostname) && /status/i.test(m[3]);
    if (!sameSite(u.href, domain) && !statusHost) continue;
    // never a sign-in, sign-up or account link: those are not the vendor's public pages
    if (/(^|[/?=&._-])(log-?in|sign-?in|sign-?up|register|auth|account|dashboard|oauth)([/?=&._-]|$)/i.test(u.pathname + u.search)) continue;
    u.hash = '';
    if (u.protocol === 'http:') u.protocol = 'https:';
    links.push({ u, text: decode(m[3].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() });
  }
  const out = {};
  for (const kind of KINDS) {
    for (const t of KIND_TESTS[kind]) {
      // the shortest path among the matches: a docs or pricing root beats a deep page that happens to match
      const hit = links.filter((l) => t(l.u, l.text) && !Object.values(out).includes(l.u.href)).sort((x, y) => (x.u.pathname + x.u.search).length - (y.u.pathname + y.u.search).length)[0];
      if (hit) { out[kind] = hit.u.href; break; }
    }
  }
  return out;
}

// ── Storage of the last text: gzip, base64 (D1 TEXT; the account has no R2) ─────────────────────────────────────────
const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
export async function gzipText(text) {
  const buf = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return toB64(new Uint8Array(buf));
}
export async function gunzipText(b64) {
  if (!b64) return '';
  return new Response(new Blob([fromB64(b64)]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Was there a meaningful change for this domain in the last SIGN_DAYS (before change id `before`, if given)?
// -> { text, date, url, snippet, seen, kind } or null
export async function pageSignOf(ctx, domain, before = null) {
  const since = minusHours(ctx, SIGN_DAYS * 24);
  const row = await ctx.db.prepare(`SELECT sign_text, sign_date, url, snippet, created_at, kind FROM vendor_page_changes WHERE domain = ? AND meaningful = 1 AND created_at > ?${before ? ' AND id < ?' : ''} ORDER BY created_at DESC, id DESC LIMIT 1`).bind(...(before ? [domain, since, before] : [domain, since])).first();
  return row ? { text: row.sign_text, date: row.sign_date, url: row.url, snippet: row.snippet, seen: String(row.created_at).slice(0, 10), kind: row.kind } : null;
}

// For many domains at once: how many of the vendor's pages were read, when last, and its page sign.
// -> Map domain -> { checked, checked_on, sign }
export async function vendorPageInfo(ctx, domains) {
  const list = [...new Set(domains)].filter(Boolean);
  const out = new Map();
  const since = minusHours(ctx, SIGN_DAYS * 24);
  for (let i = 0; i < list.length; i += 90) {
    const part = list.slice(i, i + 90);
    const q = part.map(() => '?').join(',');
    for (const r of (await ctx.db.prepare(`SELECT domain, count(*) AS n, max(checked_at) AS last FROM vendor_pages WHERE domain IN (${q}) AND status IN ('baseline', 'unchanged', 'changed') GROUP BY domain`).bind(...part).all()).results) out.set(r.domain, { checked: r.n, checked_on: r.last ? String(r.last).slice(0, 10) : null, sign: null });
    for (const r of (await ctx.db.prepare(`SELECT domain, sign_text, sign_date, url, snippet, created_at, kind FROM vendor_page_changes WHERE meaningful = 1 AND created_at > ? AND domain IN (${q}) ORDER BY created_at DESC, id DESC`).bind(since, ...part).all()).results) {
      const e = out.get(r.domain) || { checked: 0, checked_on: null, sign: null };
      if (!e.sign) e.sign = { text: r.sign_text, date: r.sign_date, url: r.url, snippet: r.snippet, seen: String(r.created_at).slice(0, 10), kind: r.kind };
      out.set(r.domain, e);
    }
  }
  return out;
}

// The graveyard vendors with an official deprecation or changelog page. registry: the dead-API list. -> [{ domain, name, url }]
export function graveyardVendors(registry) {
  const out = new Map();
  for (const a of registry?.apis || []) {
    const s = a.source;
    if (!s || !s.official || !/^https:\/\//.test(s.url || '')) continue;
    if (!/deprecat|sunset|retire|end-?of-?life|change-?log|release-?notes|migrat|breaking|shutdown|discontinu/i.test(s.url)) continue;
    let host;
    try { host = new URL(s.url).hostname; } catch { continue; }
    const domain = baseDomain(host);
    if (!out.has(domain)) out.set(domain, { domain, name: a.name, url: s.url, kind: /change-?log|release-?notes/i.test(s.url) ? 'changelog' : 'docs' });
  }
  return [...out.values()];
}
