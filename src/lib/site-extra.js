// Row 6258: the agency view's extra outside checks of a saved website, on top of the site scan (src/api/site-scan.js):
// tags that stopped working, app and extension store links that lead nowhere, WordPress themes with their versions, and
// the certificate. Outside reading only: the page already fetched, at most 3 store pages, 2 theme lookups and 1
// certificate lookup (the Workers free plan allows 50 outside requests a run). Nothing is logged in to or probed.
// Row 6589: plus 1 domain registry (RDAP) lookup: the registration end date as an item, and the record (name servers)
// handed back for the weekly watch of a saved site (src/lib/site-upkeep.js).
// Row 6598: plus at most 3 GETs of the addresses the page's forms send to (src/lib/site-forms.js); nothing is sent.
import { domainItem, domainRecord } from './site-upkeep.js';   // row 6589
import { formItems } from './site-forms.js';   // row 6598: forms that send nowhere (at most 3 GETs, nothing sent)
// The page's link addresses, absolute (its own small reader: site-audit.js imports the site scan, which imports this).
function hrefsOf(html, base) {
  const out = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
    try { out.push(new URL(href.replace(/&amp;/g, '&'), base).toString()); } catch { /* not an address */ }
  }
  return out;
}

const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; one page, respects robots.txt)';
export const MAX_STORE_LINKS = 3;
export const MAX_THEMES = 2;
const YEAR_MS = 365.25 * 86400000;

// Tags that stopped working on a known date, each with the vendor's own notice (AddThis: Oracle's notice on its home
// page, as archived, since the site is gone). test: the page HTML.
export const DEAD_TAGS = [
  {
    id: 'tag-universal-analytics', name: 'Universal Analytics tag', date: '2023-07-01',
    test: (h) => /(?:gtag\(\s*['"]config['"]\s*,\s*|ga\(\s*['"]create['"]\s*,\s*|_setAccount['"]\s*,\s*)['"]UA-\d{4,}-\d+['"]/.test(h) || /google-analytics\.com\/(?:analytics|ga)\.js/.test(h) && /['"]UA-\d{4,}-\d+['"]/.test(h),
    note: 'Google stopped collecting data for Universal Analytics properties on July 1, 2023 (360 properties: July 1, 2024). The tag on this page sends visits nowhere. Replace it with a Google Analytics 4 tag.',
    url: 'https://developers.google.com/analytics/legacy/universal-analytics?hl=en',
  },
  {
    id: 'tag-google-optimize', name: 'Google Optimize tag', date: '2023-09-30',
    test: (h) => /googleoptimize\.com\/optimize\.js|['"]OPT-[A-Z0-9]{5,}['"]/.test(h),
    note: 'Google Optimize shut down on September 30, 2023. Its snippet only slows the page (and the anti-flicker snippet can hide the page for a moment). Remove it.',
    url: 'https://support.google.com/optimize/topic/11608543',
  },
  {
    id: 'tag-addthis', name: 'AddThis share buttons', date: '2023-05-31',
    test: (h) => /(?:s7|m)\.addthis\.com\/js\/|addthis_widget\.js/.test(h),
    note: 'Oracle ended all AddThis services on May 31, 2023: the share buttons no longer load. Remove the code and use another share-button tool.',
    url: 'http://web.archive.org/web/20230520235934/https://www.addthis.com/',
  },
];

export function deadTags(html) {
  const h = String(html || '');
  return DEAD_TAGS.filter((t) => t.test(h)).map(({ id, name, date, note, url }) => ({ id, name, date, note, url }));
}

// App and extension store links on the page, by the store's own address form. Firefox Add-ons answers 200 for an add-on
// that is gone, so it cannot be judged and is left out.
const STORES = [
  { store: 'App Store', re: /^https:\/\/apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[^/?#]+\/)?id\d+/i },
  { store: 'Google Play', re: /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[A-Za-z0-9._]+/i },
  { store: 'Chrome Web Store', re: /^https:\/\/(?:chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/(?:[^/?#]+\/)?[a-p]{32}/i },
];
export function storeLinks(html, base) {
  const seen = new Set();
  const out = [];
  for (const href of hrefsOf(html, base)) {
    for (const s of STORES) {
      const m = s.re.exec(href);
      if (!m) continue;
      const url = m[0];
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ store: s.store, url });
    }
  }
  return out;
}
// -> 'gone' (the store says the app is not there), 'ok', or 'unknown' (no clear answer: never counted as gone)
export async function storeLinkState(ctx, link) {
  let r;
  try { r = await ctx.fetch(link.url, { headers: { 'user-agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(8000) }); } catch { return 'unknown'; }
  if (r.status === 404 || r.status === 410) return 'gone';
  // The Chrome Web Store sends an extension that is gone to /detail/empty-title/<id>.
  if (r.status >= 300 && r.status < 400 && /\/detail\/empty-title\//.test(r.headers.get('location') || '')) return 'gone';
  return r.status >= 200 && r.status < 400 ? 'ok' : 'unknown';
}

// WordPress themes with the version the page shows (/wp-content/themes/<slug>/style.css?ver=1.2.3).
export function themeVersions(html, assets = []) {
  const out = new Map();
  for (const a of [...assets, ...[...String(html || '').matchAll(/https?:\/\/[^"'\s)]+\/wp-content\/themes\/[^"'\s)]+/g)].map((m) => m[0])]) {
    const t = /\/wp-content\/themes\/([a-z0-9-]+)\/[^?#"']*?(?:\?ver=(\d+(?:\.\d+)+))?(?=["'\s)#]|$)/i.exec(a);
    if (!t) continue;
    const cur = out.get(t[1]);
    if (!cur) out.set(t[1], { slug: t[1], version: t[2] || null, evidence: a });
    else if (!cur.version && t[2] && /style\.css/i.test(a)) out.set(t[1], { slug: t[1], version: t[2], evidence: a });
  }
  return [...out.values()];
}
// One lookup in the WordPress.org theme directory, judged like a plugin: not there = premium or custom (not judged),
// no update for over two years = abandoned, an older version = behind.
export async function judgeTheme(ctx, t, nowMs) {
  const url = `https://wordpress.org/themes/${t.slug}/`;
  let data = null;
  try {
    const r = await ctx.fetch(`https://api.wordpress.org/themes/info/1.2/?action=theme_information&request[slug]=${encodeURIComponent(t.slug)}&request[fields][sections]=0`, { headers: { 'user-agent': UA }, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
    if (r.ok) data = await r.json();
  } catch { return { ...t, status: 'unknown', note: 'The theme directory did not answer.', url }; }
  if (!data || data.error || !data.version) return { ...t, status: 'unknown', note: 'Not in the WordPress.org theme directory (premium or custom).', url };
  const updated = String(data.last_updated || '').slice(0, 10);
  if (updated && Date.parse(updated) < nowMs - 2 * YEAR_MS) return { ...t, latest: data.version, status: 'deprecated', note: `Abandoned: no update on WordPress.org since ${updated}, over two years ago.`, url };
  const behind = t.version && cmp(t.version, data.version) < 0;
  return { ...t, latest: data.version, status: behind ? 'behind' : 'ok', note: t.version ? 'Version read from the stylesheet address (?ver=).' : 'Version not shown on the page.', fix: behind ? `update to ${data.version}` : '', url };
}
function cmp(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

// The certificate: the issued certificate for the domain that lasts longest, from the public certificate logs.
export async function certificateOf(ctx, domain) {
  let data;
  try {
    const r = await ctx.fetch(`https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&expand=dns_names`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return { read: false };
    data = await r.json();
  } catch { return { read: false }; }
  if (!Array.isArray(data)) return { read: false };
  const mine = data.filter((c) => (c.dns_names || []).some((n) => n === domain || n === `*.${domain}` || n === `www.${domain}`));
  const expires = mine.map((c) => String(c.not_after || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || null;
  return { read: true, expires, url: `https://crt.sh/?q=${encodeURIComponent(domain)}` };
}

// Everything above for one page -> project items (the shape src/lib/project-check.js stores and diffs).
export async function siteExtras(ctx, { html, base, assets, domain, isWordPress }) {
  const nowMs = ctx.now();
  const items = [];
  for (const t of deadTags(html)) items.push({ key: `api:${t.id}`, kind: 'api', name: t.name, version: '', status: 'ended', date: t.date, note: t.note, url: t.url, fix: 'remove it' });
  const links = storeLinks(html, base).slice(0, MAX_STORE_LINKS);
  const states = await Promise.all(links.map((l) => storeLinkState(ctx, l)));
  links.forEach((l, i) => {
    if (states[i] === 'gone') items.push({ key: `api:store:${l.url}`, kind: 'api', name: `${l.store} link`, version: '', status: 'ended', date: '', note: `The page links to ${l.url}, and ${l.store} says that app is not there any more (404 or removed). Remove the link or point it to the current app.`, url: l.url, fix: 'remove or replace the link' });
  });
  const themes = isWordPress ? themeVersions(html, assets).slice(0, MAX_THEMES) : [];
  for (const t of await Promise.all(themes.map((t) => judgeTheme(ctx, t, nowMs)))) {
    if (t.status === 'unknown') continue;
    items.push({ key: `theme:${t.slug}@${t.version || ''}`, kind: 'library', name: `WordPress theme ${t.slug}`, version: t.version || '', status: t.status, date: '', note: t.note, url: t.url, fix: t.fix || '' });
  }
  const cert = await certificateOf(ctx, domain);
  if (cert.read && cert.expires) {
    const days = Math.floor((Date.parse(cert.expires) - nowMs) / 86400000);
    const status = days < 0 ? 'ended' : days <= 30 ? 'scheduled' : 'ok';
    items.push({ key: `cert:${domain}`, kind: 'library', name: `Certificate for ${domain}`, version: '', status, date: cert.expires, note: status === 'ok' ? `Valid until ${cert.expires} (public certificate logs).` : status === 'ended' ? `The longest-lasting certificate in the public logs ended on ${cert.expires}. Visitors may see a security warning.` : `The certificate ends on ${cert.expires}, in ${days} days. Check that it renews automatically.`, url: cert.url, fix: status === 'ok' ? '' : 'renew the certificate' });
  }
  const rec = await domainRecord(ctx, domain);   // row 6589
  const dom = domainItem(rec, nowMs);
  if (dom) items.push(dom);
  const forms = await formItems(ctx, html, base);   // row 6598
  items.push(...forms.items);
  return { items, forms_seen: forms.seen, forms_unknown: forms.unknown, store_links: links.length, store_unknown: states.filter((s) => s === 'unknown').length, themes_read: themes.length, cert_read: cert.read, domain_read: Boolean(rec.read && rec.expires), domain_rec: rec.read ? { domain: rec.domain, expires: rec.expires, ns: rec.ns, url: rec.url, read: true } : null };
}
