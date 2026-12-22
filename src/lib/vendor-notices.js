// Row 6225: vendor-posted notices. Pure helpers plus the two proof checks (DNS TXT over DNS-over-HTTPS, or a file on
// the vendor's site). A notice is only ever about the domain its poster proved: its official link and every endpoint
// host must be on that domain. The JSON form is an open format, "scriptsold-notice/1", documented at /notices/format.
import { canonicalJson } from './registry.js';
import { randomToken, sha256Hex } from './crypto.js';

export const FORMAT = 'scriptsold-notice/1';
export const KINDS = { shutdown: 'An API or product is shutting down', deprecation: 'Deprecated, with an end date', breaking_change: 'A breaking change on a date', move: 'Moved to a new address or product' };
export const TXT_NAME = '_scriptsold-verify';
export const FILE_PATH = '/.well-known/scriptsold-verify.txt';
export const MAX_PENDING_CLAIMS = 3;
export const MAX_NOTICES_PER_DAY = 5;
export const HOLD_AT_REPORTS = 3;
const LIMITS = { title: 120, what: 1500, item: 160, list: 25, replacementName: 120 };

// Second-level suffixes where the registrable domain has three labels. A short list; anything else uses two labels.
const MULTI = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.jp', 'ne.jp', 'or.jp', 'co.nz', 'com.br', 'com.cn', 'com.mx', 'co.in', 'co.kr', 'com.sg', 'com.tr', 'co.za', 'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'herokuapp.com', 'web.app', 'firebaseapp.com', 'azurewebsites.net', 'cloudfront.net', 'appspot.com']);

/** "https://Docs.Example.com/x" -> "docs.example.com", or null. Plain ASCII only: an IDN or punycode name is refused. */
export function cleanHost(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s || s.length > 253) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  if (!/^[a-z0-9.-]+$/.test(s)) return null;
  const labels = s.split('.');
  if (labels.length < 2 || labels.some((l) => !l || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) return null;
  if (labels.some((l) => l.startsWith('xn--'))) return null;
  if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return null;
  return s;
}

/** The registrable domain of a host: "docs.example.co.uk" -> "example.co.uk". */
export function registrable(host) {
  const h = cleanHost(host);
  if (!h) return null;
  const labels = h.split('.');
  const two = labels.slice(-2).join('.');
  if (MULTI.has(two) && labels.length >= 3) return labels.slice(-3).join('.');
  return two;
}

export const onDomain = (host, domain) => { const h = cleanHost(host); return !!h && (h === domain || h.endsWith(`.${domain}`)); };
const nameOf = (domain) => domain.split('.')[0];

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
const SKELETON = (s) => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[0o]/g, 'o').replace(/[1il|]/g, 'l').replace(/5/g, 's').replace(/-/g, '');

/** The vendor domains we already list (from hosts and official source links), registrable form. */
export function listedDomains(registry) {
  const out = new Set();
  for (const a of (registry && registry.apis) || []) {
    for (const h of a.hosts || []) { const d = registrable(h); if (d) out.add(d); }
    const src = a.source && a.source.url;
    if (src && a.source.official !== false) { try { const d = registrable(new URL(src).hostname); if (d) out.add(d); } catch { /* skip */ } }
  }
  return out;
}

/** null, or the listed domain this one imitates (one or two letters off, a look-alike spelling, the same name under
 *  another ending, or the name plus "api", "docs", "official"...). A look-alike may still be a real company, so it is not
 *  refused: every notice from it waits for a person, who sees the warning. */
export function lookalikeOf(domain, listed) {
  if (listed.has(domain)) return null;
  const n = nameOf(domain);
  for (const d of listed) {
    const m = nameOf(d);
    if (m.length < 4) continue;
    if (n === m) return d;                                       // stripe.co for stripe.com
    if (SKELETON(n) === SKELETON(m)) return d;                   // rn for m, 0 for o, 1 for l
    if (m.length >= 6 && editDistance(n, m) <= (m.length >= 9 ? 2 : 1)) return d;
    if (m.length >= 5 && editDistance(n, m) <= 1) return d;
    const rest = n.replace(m, '');
    if (n !== m && n.includes(m) && /^[a-z0-9-]*$/.test(rest) && /^(-?(api|apis|dev|developer|developers|docs|support|help|status|notice|notices|team|official|hq|app|inc|io)-?|get-?|try-?|use-?|my-?|the-?)+$/.test(rest)) return d;
  }
  return null;
}

export const newToken = () => randomToken();
export const txtValue = (token) => `scriptsold-verify=${token}`;

/** Reads the TXT record _scriptsold-verify.<domain> over DNS-over-HTTPS. -> true when it holds the token. */
export async function dnsHasToken(fetchImpl, domain, token) {
  try {
    const r = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`${TXT_NAME}.${domain}`)}&type=TXT`, { headers: { accept: 'application/dns-json' } });
    if (!r.ok) return false;
    const j = await r.json();
    const want = txtValue(token);
    return (j.Answer || []).some((a) => a.type === 16 && String(a.data || '').replace(/"\s*"/g, '').replace(/^"|"$/g, '').trim() === want);
  } catch { return false; }
}

/** Reads https://<domain>/.well-known/scriptsold-verify.txt (or www.<domain>). One redirect is followed only when it
 *  stays on the same domain over https. -> true when the file holds the token. */
export async function fileHasToken(fetchImpl, domain, token) {
  for (const host of [domain, `www.${domain}`]) {
    let url = `https://${host}${FILE_PATH}`;
    try {
      for (let hop = 0; hop < 2; hop += 1) {
        const r = await fetchImpl(url, { redirect: 'manual', headers: { 'user-agent': 'scriptsold-verify/1.0 (+https://scriptsold.com/announce)' } });
        if (r.status >= 300 && r.status < 400) {
          const next = new URL(r.headers.get('location') || '', url);
          if (next.protocol !== 'https:' || !onDomain(next.hostname, domain)) break;
          url = next.toString();
          continue;
        }
        if (!r.ok) break;
        const text = (await r.text()).slice(0, 2000);
        if (text.split(/\s+/).some((w) => w === token || w === txtValue(token))) return true;
        break;
      }
    } catch { /* try the next host */ }
  }
  return false;
}

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const httpsUrl = (u) => { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' ? x : null; } catch { return null; } };
const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|,(?![^(]*\))/) : []).map((x) => str(x, LIMITS.item)).filter(Boolean).slice(0, LIMITS.list);
export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** Checks what a vendor typed. -> { notice } (clean, canonical field set) or { problems: [plain sentences] }. */
export function validateNotice(input, domain, { today } = {}) {
  const p = [];
  const n = input && typeof input === 'object' ? input : {};
  const title = str(n.title, LIMITS.title);
  const kind = String(n.kind || '');
  const what = str(n.what, LIMITS.what);
  const date = n.date ? String(n.date).trim() : '';
  const official = httpsUrl(n.official_url);
  const guide = n.migration_guide ? httpsUrl(n.migration_guide) : null;
  const repUrl = n.replacement_url ? httpsUrl(n.replacement_url) : null;
  const endpoints = list(n.endpoints);
  const sdks = list(n.sdks);
  if (title.length < 3) p.push('Name the API or product the notice is about.');
  if (!KINDS[kind]) p.push('Choose what is happening: shutting down, deprecated, a breaking change, or moved.');
  if (what.length < 20) p.push('Say in a sentence or two what is ending or changing.');
  if (kind !== 'move' && !isIsoDate(date)) p.push('Give the date it ends or changes, as YYYY-MM-DD.');
  if (date && !isIsoDate(date)) p.push('The date must be a real date written YYYY-MM-DD.');
  if (!official) p.push('Give the link to the official notice on your own site (https).');
  else if (!onDomain(official.hostname, domain)) p.push(`The official link must be on ${domain}, the domain you proved.`);
  if (n.migration_guide && !guide) p.push('The migration guide link must start with https://.');
  if (n.replacement_url && !repUrl) p.push('The replacement link must start with https://.');
  for (const e of endpoints) {
    const m = /^(?:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+)?(https:\/\/[^\s]+|\/[^\s]*)$/i.exec(e);
    if (!m) { p.push(`"${e}" is not an endpoint. Write it like GET /v1/items or https://api.${domain}/v1/items.`); continue; }
    if (m[2].startsWith('https://')) { const u = httpsUrl(m[2]); if (!u || !onDomain(u.hostname, domain)) p.push(`${m[2]} is not on ${domain}. Post only about your own APIs.`); }
  }
  for (const s of sdks) if (!/^(?:(npm|pypi|maven|nuget|gem|go|cargo|composer|packagist):)?[@a-z0-9][\w.\-/@:]*$/i.test(s)) p.push(`"${s}" is not a package name. Write it like npm:@${nameOf(domain)}/sdk or pypi:${nameOf(domain)}.`);
  if (/<[a-z/!]/i.test(`${title} ${what}`)) p.push('Plain text only: no HTML.');
  if (p.length) return { problems: p };
  const status = kind === 'move' ? 'moved' : kind === 'shutdown' && today && date <= today ? 'ended' : 'scheduled';
  return {
    notice: {
      format: FORMAT,
      domain,
      title,
      kind,
      status,
      date: date || null,
      what,
      endpoints,
      sdks,
      replacement: n.replacement_name || repUrl ? { name: str(n.replacement_name, LIMITS.replacementName) || null, url: repUrl ? repUrl.toString() : null } : null,
      migration_guide: guide ? guide.toString() : null,
      official_url: official.toString(),
      service_id: n.service_id ? String(n.service_id).slice(0, 80) : null,
    },
  };
}

/** Canonical JSON and its sha256: what is stored, published, and shown as the notice's fingerprint. */
export async function sealNotice(notice) {
  const text = canonicalJson(notice);
  return { json: text, hash: await sha256Hex(text) };
}

export const noticeId = (domain, title, date) => slug(`${domain.replace(/\./g, '-')}-${title}${date ? `-${date}` : ''}`).slice(0, 90);

/** The hosts a notice is about: the endpoints' own hosts, or api.<domain> and <domain> when it names only paths. */
export function hostsOf(notice) {
  const hosts = new Set();
  let bare = false;
  for (const e of notice.endpoints || []) { const m = /https:\/\/([^/\s]+)/i.exec(e); if (m) hosts.add(m[1].toLowerCase()); else bare = true; }
  if (bare) { hosts.add(`api.${notice.domain}`); hosts.add(notice.domain); }
  return [...hosts];
}

/** A registry entry built from a published notice, so the scans, the MCP server, projects and the calendar treat it
 *  like any listed API. source.vendor_posted marks it; the source link is the vendor's own notice. */
export function entryFromNotice(row, notice, { publicOrigin = 'https://scriptsold.com' } = {}) {
  const page = `${publicOrigin}/notices/${row.id}`;
  const summary = `Posted by the vendor (${notice.domain}, domain verified): ${notice.what}`.slice(0, 600);
  const entry = {
    id: row.service_id,
    name: notice.title,
    status: notice.status,
    date: notice.date,
    summary,
    quote: notice.what,
    source: { url: notice.official_url, read_on: String(row.published_at || row.created_at).slice(0, 10), official: true, vendor_posted: true, notice_page: page },
    aliases: (notice.endpoints || []).map((e) => e.replace(/^(\w+\s+)?https:\/\/[^/]+/i, '$1')).filter((x) => x && x !== '/').slice(0, 25),
    hosts: hostsOf(notice),
    requirePath: (notice.endpoints || []).length > 0,
    endpoints: (notice.endpoints || []).map((e, i) => {
      const m = /^(?:([A-Z]+)\s+)?(?:https:\/\/[^/\s]+)?(\/\S*)?$/i.exec(e) || [];
      const path = (m[2] || '/').replace(/\/+$/, '') || '/';
      return { id: `n${i + 1}`, name: e, method: m[1] ? m[1].toUpperCase() : null, oldPath: path, pathPattern: `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[^}]*\\\}|:[a-z_]+/gi, '[^/]+')}/?$` };
    }),
  };
  if (notice.replacement && (notice.replacement.name || notice.replacement.url)) entry.successor = { name: notice.replacement.name || 'The vendor\'s replacement', url: notice.replacement.url || notice.migration_guide || notice.official_url, note: notice.migration_guide ? 'The vendor links a migration guide.' : null };
  if (notice.migration_guide) entry.steps = [`Follow the vendor's migration guide: ${notice.migration_guide}`];
  const pk = packagesOf(notice.sdks || []);
  if (pk) entry.packages = pk;
  return entry;
}

/** "npm:@acme/sdk", "pypi:acme" -> { npm: [...], pypi: [...] } (the two ecosystems the project checks read). A bare name
 *  counts as npm. Other ecosystems are kept in the notice but not matched yet. */
export function packagesOf(sdks) {
  const out = { npm: [], pypi: [] };
  for (const s of sdks) {
    const m = /^(?:([a-z]+):)?(.+)$/i.exec(s);
    const eco = (m[1] || 'npm').toLowerCase();
    if (out[eco]) out[eco].push(m[2]);
  }
  return out.npm.length || out.pypi.length ? out : null;
}

/** The state written to the alert event: the same fields as a registry change, plus who posted it. */
export function noticeState(entry, notice, row) {
  return { name: entry.name, status: entry.status, date: entry.date ?? null, summary: entry.summary, source_url: notice.official_url, source_read_on: entry.source.read_on, quote: notice.what, posted_by_vendor: notice.domain, notice_url: entry.source.notice_page, notice_hash: row.hash };
}
