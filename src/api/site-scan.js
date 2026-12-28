// Scriptsold website scan (row 5886). POST /scan/api/site { url } reads one public page and the same-origin scripts
// and stylesheets it links (robots.txt respected, no crawling), finds front-end libraries and server software with
// their versions, and checks each against endoflife.date, the npm registry, OSV.dev and the WordPress plugin
// directory. The result is kept for the shareable page /site/<domain> (noindex). Nothing about the visitor is kept
// except a keyed hash of their network address for the one-scan-a-day limit, deleted after the day.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { get, lookupPackage, runtimeStatus, behindMajor } from './scan-check.js';
import { kevList, kevMapOf } from './scan-vulns.js';
import { withPrices } from '../lib/price-quotes.js';   // row 6596: dated prices for the other options
import { detectTools, flagTools, alternativesFor } from '../lib/site-audit.js';   // row 6256: the outside tools the page loads, from the same page (no extra fetch); row 6556: their flags and other options
import { siteExtras } from '../lib/site-extra.js';   // row 6258
import { securityItems } from '../lib/site-security.js';   // row 6609: headers, HTTPS, mixed content, email DNS (report only)
import { geoCheck, geoFree } from '../lib/geo-check.js';   // row 6460
import { robotsFingerprint } from '../lib/site-upkeep.js';   // row 6589: robots.txt compared week to week on a saved site
import { siteCalls } from '../lib/site-calls.js';   // row 7124: dead and dying APIs the page's own scripts call
import { exposureOf } from '../lib/exposure.js';   // row 6568: keys and back-end settings in the page's own scripts (no extra request)

export const SITE_SCAN_VERSION = '0.3.0';   // 0.3.0 row 7124: calls (dead and dying APIs in the page's own scripts); a result kept by an older version is read again. 0.2.0 row 6568: exposure (keys in the page's scripts, Supabase or Firebase from the code)
const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; one page, respects robots.txt)';
const ROBOT_NAMES = ['scriptsoldscan', 'scriptsold'];
const MAX_HTML = 1_500_000;
const MAX_ASSET = 600_000;
const MAX_ASSETS = 10;
// Row 7124: the first ten files of a page are often libraries. Up to three later scripts that carry the names people give
// their own code are read too: that is where a site calls an outside service. Three at most: a scan has 50 outside reads.
const MAX_OWN = 3;
const OWN_SCRIPT = /(^|[/._-])(application|app|main|scripts?|site|custom|search|index|bundle|theme|functions|common|global)([._-][\w.-]*)?\.m?js(\?|$)/i;
export function pickAssets(list) {
  const uniq = [...new Set(list)];
  return [...uniq.slice(0, MAX_ASSETS), ...uniq.slice(MAX_ASSETS).filter((a) => OWN_SCRIPT.test(new URL(a).pathname)).slice(0, MAX_OWN)];
}
const MAX_PLUGINS = 5;
const FRESH_HOURS = 24;
export const FREE_SCANS_PER_DAY = 1;

// ---- address checks ----
const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home|arpa|test|invalid|example))$/i;
// -> { url: URL, domain } or { error }
export function checkAddress(input) {
  let s = String(input || '').trim();
  if (!s) return { error: 'Enter a website address, for example example.com.' };
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return { error: 'That is not a website address.' }; }
  if (!['http:', 'https:'].includes(u.protocol)) return { error: 'Only http and https addresses can be scanned.' };
  if (u.username || u.password) return { error: 'Leave the user name and password out of the address.' };
  if (u.port && !['80', '443'].includes(u.port)) return { error: 'Only the standard web ports can be scanned.' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return { error: 'Enter a domain name, not an IP address.' };
  if (!host.includes('.') || PRIVATE_HOST.test(host) || host.length > 253) return { error: 'Only public websites can be scanned.' };
  u.hash = '';
  return { url: u, domain: host.replace(/^www\./, '') };
}

// ---- robots.txt: the group for our name, else "*"; longest matching rule wins, Allow on a tie ----
export function robotsAllows(text, path) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => ROBOT_NAMES.includes(a)));
  const pick = ours.length ? ours : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const g of pick) {
    for (const r of g.rules) {
      if (!r.path) continue;
      const re = new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
      if (!re.test(path)) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return !best || best.allow;
}

// ---- fetching ----
export async function fetchText(ctx, url, limit) {
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    let r;
    try {
      r = await ctx.fetch(current, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, signal: AbortSignal.timeout(10000) });
    } catch {
      return { error: 'The site did not answer within 10 seconds.' };
    }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      const next = checkAddress(new URL(r.headers.get('location'), current).toString());
      if (next.error) return { error: `The site redirects somewhere we do not scan: ${next.error}` };
      current = next.url.toString();
      continue;
    }
    const text = (await r.text()).slice(0, limit);
    return { status: r.status, headers: r.headers, text, finalUrl: current };
  }
  return { error: 'The site redirects too many times.' };
}

// ---- detection ----
const V = '(\\d+\\.\\d+(?:\\.\\d+)?)';
const re = (s, f = 'i') => new RegExp(s.replace(/VER/g, V), f);
// id, display name, npm name (for latest, deprecated and OSV), endoflife.date product, rules on asset URLs and on file text
export const LIBRARIES = [
  { id: 'jquery', name: 'jQuery', npm: 'jquery', eol: 'jquery', url: [re('jquery[.-]vVER(?:\\.slim)?(?:\\.min)?\\.js'), re('jquery[.-]VER(?:\\.slim)?(?:\\.min)?\\.js'), re('/jquery@VER'), re('/jquery/VER/'), re('/wp-includes/js/jquery/jquery(?:\\.min)?\\.js\\?ver=VER')], body: [re('jQuery (?:JavaScript Library )?vVER')] },
  { id: 'jquery-ui', name: 'jQuery UI', npm: 'jquery-ui', eol: null, url: [re('jquery-ui[.-]VER'), re('/jqueryui/VER/'), re('/jquery-ui@VER'), re('/wp-includes/js/jquery/ui/[a-z-]+(?:\\.min)?\\.js\\?ver=VER')], body: [re('jQuery UI - vVER')] },
  { id: 'bootstrap', name: 'Bootstrap', npm: 'bootstrap', eol: 'bootstrap', url: [re('/bootstrap@VER'), re('/bootstrap/VER/'), re('/twitter-bootstrap/VER/'), re('bootstrap[.-]VER(?:\\.bundle)?(?:\\.min)?\\.(?:js|css)')], body: [re('Bootstrap vVER')] },
  { id: 'react', name: 'React', npm: 'react', eol: 'react', url: [re('/react(?:-dom)?@VER'), re('/react(?:-dom)?/VER/')], body: [re('version:"VER",rendererPackageName:"react-dom"'), re('rendererPackageName:"react-dom",version:"VER"'), re('React vVER')] },
  { id: 'vue', name: 'Vue', npm: 'vue', eol: 'vue', url: [re('/vue@VER'), re('/vue/VER/')], body: [re('Vue\\.js vVER')] },
  // Row 6194: Vuetify (its stylesheet carries a version comment).
  { id: 'vuetify', name: 'Vuetify', npm: 'vuetify', eol: null, url: [re('/vuetify@VER'), re('/vuetify/VER/')], body: [re('Vuetify vVER')] },
  { id: 'angularjs', name: 'AngularJS', npm: 'angular', eol: 'angularjs', url: [re('/angularjs/VER/'), re('/angular\\.js/(1\\.\\d+\\.\\d+)/'), re('/angular@(1\\.\\d+\\.\\d+)')], body: [re('AngularJS v(1\\.\\d+\\.\\d+)')] },
  { id: 'moment', name: 'Moment.js', npm: 'moment', eol: null, url: [re('/moment@VER'), re('/moment\\.js/VER/')], body: [re('//! version : VER')] },
  { id: 'lodash', name: 'Lodash', npm: 'lodash', eol: null, url: [re('/lodash@VER'), re('/lodash\\.js/VER/')], body: [re('@license\\s+(?:lodash|Lodash) VER')] },
];

const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(2).find((x) => x !== undefined) ?? null;

// HTML -> { assets: [url], generator, ngVersion }
export function readHtml(html, baseUrl) {
  const assets = [];
  const add = (href) => { try { const u = new URL(href.replace(/&amp;/g, '&'), baseUrl); if (/^https?:$/.test(u.protocol)) assets.push(u.toString()); } catch { /* not an address */ } };
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) { const src = attr(m[0], 'src'); if (src) add(src); }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(m[0], 'rel') || '').toLowerCase();
    const href = attr(m[0], 'href');
    if (href && /stylesheet|preload|modulepreload/.test(rel)) add(href);
  }
  let generator = null;
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) if ((attr(m[0], 'name') || '').toLowerCase() === 'generator') generator = generator || attr(m[0], 'content');
  const ng = /\sng-version="(\d+\.\d+\.\d+)"/.exec(html);
  return { assets: [...new Set(assets)], generator, ngVersion: ng ? ng[1] : null };
}

// One hit per (library, version): [{ id, version, evidence: [text] }]
export function detectLibraries(sources) {
  const found = new Map();
  const hit = (lib, version, evidence) => {
    const k = `${lib.id}@${version}`;
    const e = found.get(k) || { id: lib.id, name: lib.name, npm: lib.npm, eol: lib.eol, version, evidence: [] };
    if (!e.evidence.includes(evidence) && e.evidence.length < 3) e.evidence.push(evidence);
    found.set(k, e);
  };
  for (const s of sources) {
    for (const lib of LIBRARIES) {
      if (s.kind === 'url') for (const r of lib.url) { const m = r.exec(s.url); if (m) { hit(lib, m[1], s.url); break; } }
      if (s.kind === 'text') for (const r of lib.body) { const m = r.exec(s.text); if (m) { hit(lib, m[1], `${s.url} (version comment in the file)`); break; } }
    }
  }
  return [...found.values()];
}

// WordPress: generator tag, core asset ver=, plugins and themes from asset paths
export function detectWordPress(html, assets, generator) {
  const out = { core: null, plugins: [], themes: [] };
  const g = /^WordPress\s+(\d+\.\d+(?:\.\d+)?)/i.exec(generator || '');
  if (g) out.core = { version: g[1], evidence: `<meta name="generator" content="${generator}">` };
  const plugins = new Map();
  const themes = new Set();
  for (const a of [...assets, ...[...html.matchAll(/https?:\/\/[^"'\s)]+\/wp-content\/[^"'\s)]+/g)].map((m) => m[0])]) {
    const p = /\/wp-content\/plugins\/([a-z0-9-]+)\/[^?#]*(?:\?ver=(\d+(?:\.\d+)+))?/i.exec(a);
    if (p && !plugins.has(p[1])) plugins.set(p[1], { slug: p[1], version: p[2] || null, evidence: a });
    else if (p && p[2] && !plugins.get(p[1]).version) plugins.set(p[1], { slug: p[1], version: p[2], evidence: a });
    const t = /\/wp-content\/themes\/([a-z0-9-]+)\//i.exec(a);
    if (t) themes.add(t[1]);
    if (!out.core) {
      const c = /\/wp-includes\/[^?#]+\?ver=(\d+\.\d+(?:\.\d+)?)$/.exec(a);
      if (c && !/\/js\/jquery\//.test(a)) out.core = { version: c[1], evidence: a, guessed: true };
    }
  }
  out.plugins = [...plugins.values()];
  out.themes = [...themes];
  return out;
}

// Headers -> server software with versions, and the CDN in front. Never Cloudflare (row 6685): the CF-Ray header on every
// answer comes from our own Worker's fetch, so every site was said to be behind Cloudflare.
export function detectHeaders(headers) {
  const h = (n) => headers.get(n) || '';
  const software = [];
  const php = /PHP\/(\d+\.\d+(?:\.\d+)?)/i.exec(h('x-powered-by'));
  if (php) software.push({ id: 'php', name: 'PHP', eol: 'php', version: php[1], evidence: `X-Powered-By: ${h('x-powered-by')}` });
  const nginx = /nginx\/(\d+\.\d+(?:\.\d+)?)/i.exec(h('server'));
  if (nginx) software.push({ id: 'nginx', name: 'nginx', eol: 'nginx', version: nginx[1], evidence: `Server: ${h('server')}` });
  const apache = /Apache\/(\d+\.\d+(?:\.\d+)?)/i.exec(h('server'));
  if (apache) software.push({ id: 'apache', name: 'Apache HTTP Server', eol: 'apache-http-server', version: apache[1], evidence: `Server: ${h('server')}` });
  const cdn = [];
  if (h('x-vercel-id')) cdn.push({ name: 'Vercel', evidence: 'X-Vercel-Id header' });
  if (h('x-amz-cf-id')) cdn.push({ name: 'Amazon CloudFront', evidence: 'X-Amz-Cf-Id header' });
  if (/fastly/i.test(h('x-served-by') + h('via')) || h('x-fastly-request-id')) cdn.push({ name: 'Fastly', evidence: 'Fastly in X-Served-By or Via' });
  if (h('x-nf-request-id')) cdn.push({ name: 'Netlify', evidence: 'X-Nf-Request-Id header' });
  if (/akamai/i.test(h('server'))) cdn.push({ name: 'Akamai', evidence: `Server: ${h('server')}` });
  if (h('x-github-request-id')) cdn.push({ name: 'GitHub Pages', evidence: 'X-GitHub-Request-Id header' });
  return { software, cdn };
}

// ---- vulnerability data: OSV.dev, npm ecosystem ----
const cmp = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number); for (let i = 0; i < 3; i += 1) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
// -> { count, ids: [..], fixVersion } ; fixVersion = the lowest version that leaves every advisory found
export function summariseOsv(vulns, name, version) {
  const ids = [];
  let fix = null;
  for (const v of vulns || []) {
    ids.push(v.aliases?.find((a) => a.startsWith('CVE-')) || v.id);
    let mine = null;
    for (const a of v.affected || []) {
      if (a.package?.name !== name) continue;
      for (const r of a.ranges || []) for (const e of r.events || []) if (e.fixed && cmp(e.fixed, version) > 0 && (!mine || cmp(e.fixed, mine) < 0)) mine = e.fixed;
    }
    if (mine && (!fix || cmp(mine, fix) > 0)) fix = mine;
  }
  return { count: ids.length, ids: ids.slice(0, 6), fixVersion: fix, all: ids };
}
// Row 6001: mark the CVEs on CISA's Known Exploited Vulnerabilities list (kevByCve: CVE -> date added), as the Scan page
// does, and put them first in the ids shown. The full id list is dropped from what is stored.
export function markKev(sum, kevByCve) {
  const all = sum.all || sum.ids || [];
  const kev = [...new Set(all)].filter((id) => kevByCve.has(id)).map((cve) => ({ cve, added: kevByCve.get(cve) }));
  const ids = [...new Set([...kev.map((k) => k.cve), ...all])].slice(0, 6);
  const { all: _drop, ...rest } = sum;
  return { ...rest, ids, ...(kev.length ? { kev } : {}) };
}
async function osv(ctx, name, version) {
  try {
    const r = await ctx.fetch('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ package: { name, ecosystem: 'npm' }, version }), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return summariseOsv((await r.json()).vulns, name, version);
  } catch { return null; }
}

// ---- the checks on what was found ----
// Row 5973: exported for the extension lookup (/scan/api/libs), which judges by the same rules.
export async function judgeItem(ctx, item, todayIso, eolCache) { return judge(ctx, item, todayIso, eolCache); }
async function judge(ctx, item, todayIso, eolCache) {
  const out = { ...item, status: 'current', sources: [] };
  if (item.eol) {
    eolCache[item.eol] = eolCache[item.eol] || get(ctx, `https://endoflife.date/api/${item.eol}.json`);
    const c = await eolCache[item.eol];
    if (c.status === 200 && Array.isArray(c.data)) {
      const s = runtimeStatus(c.data, item.version, todayIso, item.eol);
      out.eolStatus = s.status;
      out.eolDate = s.eol || null;
      out.latestLine = s.latestCycle || null;
      if (s.status === 'ended' || s.status === 'scheduled') { out.status = s.status; out.sources.push([s.url, 'endoflife.date']); }
      if (!out.fixVersion && (s.status === 'ended' || s.status === 'scheduled') && c.data[0]?.latest) out.fixVersion = c.data[0].latest;
    }
  }
  if (item.npm) {
    const [pkg, vul] = await Promise.all([lookupPackage(ctx, { eco: 'npm', name: item.npm, version: item.version, exact: false }), osv(ctx, item.npm, item.version)]);
    if (!pkg.error) {
      out.latest = pkg.latest;
      if (pkg.deprecated) { out.deprecated = pkg.deprecated.message; if (out.status === 'current') out.status = 'deprecated'; out.sources.push([pkg.url, 'npm']); }
      if (behindMajor(item.version, pkg.latest)) { out.behindMajor = true; if (out.status === 'current') { out.status = 'behind'; out.sources.push([pkg.url, 'npm']); } }
    }
    if (vul && vul.count) {
      eolCache.__kev = eolCache.__kev || kevList(ctx);   // one read of the KEV list per scan
      out.vulns = markKev(vul, kevMapOf(await eolCache.__kev));
      out.status = out.status === 'ended' ? 'ended' : 'vulnerable';
      out.fixVersion = vul.fixVersion || out.fixVersion || null;
      out.sources.push([`https://osv.dev/list?ecosystem=npm&q=${encodeURIComponent(item.npm)}`, 'OSV.dev']);
    }
    if (!out.fixVersion && out.status !== 'current') out.fixVersion = pkg.latest || null;
  }
  return out;
}
export const ABANDONED_DAYS = 730;
const PLUGIN_FIELDS = ['sections', 'description', 'reviews', 'screenshots', 'versions', 'contributors', 'ratings', 'tags', 'banners', 'icons'].map((f) => `&request[fields][${f}]=0`).join('');
// One request to the WordPress.org plugin directory. A closed plugin answers 404 with error "closed" and the reason.
export async function judgePlugin(ctx, p) {
  const url = `https://wordpress.org/plugins/${p.slug}/`;
  let r;
  let data = null;
  try {
    r = await ctx.fetch(`https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(p.slug)}${PLUGIN_FIELDS}`, { headers: { 'user-agent': UA }, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
    data = await r.json().catch(() => null);
  } catch { return { ...p, status: 'unknown', note: 'The plugin directory did not answer.', sources: [] }; }
  if (data && data.error === 'closed') return { ...p, status: 'deprecated', note: String(data.description || 'Closed on WordPress.org.').slice(0, 300), sources: [[url, 'WordPress.org']] };
  if (!r.ok || !data || data.error) return { ...p, status: 'unknown', note: 'Not in the WordPress.org plugin directory (premium or custom).', sources: [] };
  const latest = data.version;
  // Row 5930: a plugin with no release on WordPress.org for over two years is treated as abandoned (deprecated), with the date.
  const updated = String(data.last_updated || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(updated) && Date.parse(updated) < ctx.now() - ABANDONED_DAYS * 86400000) {
    return { ...p, latest, status: 'deprecated', fixVersion: null, note: `Abandoned: no update on WordPress.org since ${updated}, over two years ago. Look for a maintained plugin that does the same job.`, sources: [[url, 'WordPress.org']] };
  }
  const behind = Boolean(p.version && latest && behindMajor(p.version, latest));
  return { ...p, latest, status: behind ? 'behind' : 'current', fixVersion: behind ? latest : null, note: p.version ? 'Version read from the asset address (?ver=), usually the plugin version.' : 'Version not shown on the page.', sources: [[url, 'WordPress.org']] };
}

// The whole scan for one address. -> result object (stored and shown)
// Row 6258: extras (saved sites, the agency view): dead tags, store links, themes and the certificate (src/lib/site-extra.js).
export async function scanSite(ctx, url, domain, { extras = false } = {}) {
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  const origin = url.origin;
  const robots = await fetchText(ctx, `${origin}/robots.txt`, 200000);
  const robotsText = robots.status === 200 ? robots.text : '';
  if (!robotsAllows(robotsText, url.pathname + url.search)) return { refused: 'robots', message: 'This site\'s robots.txt asks robots not to read that page, so we did not.' };
  const page = await fetchText(ctx, url.toString(), MAX_HTML);
  if (page.error) return { refused: 'fetch', message: page.error };
  if (page.status >= 400) return { refused: 'fetch', message: `The site answered ${page.status}.` };
  const final = new URL(page.finalUrl);
  const html = page.text;
  const { assets, generator, ngVersion } = readHtml(html, final);
  const sameOriginAssets = pickAssets(assets.filter((a) => { const u = new URL(a); return u.host === final.host && robotsAllows(robotsText, u.pathname + u.search) && !/\/(wp-admin|admin|account|login|user)\//i.test(u.pathname); }).filter((a) => /\.(js|css|mjs)(\?|$)/i.test(a)));
  const sources = assets.map((a) => ({ kind: 'url', url: a }));
  const bodies = await Promise.all(sameOriginAssets.map(async (a) => { const r = await fetchText(ctx, a, MAX_ASSET); return r.status === 200 ? { kind: 'text', url: a, text: r.text } : null; }));
  sources.push(...bodies.filter(Boolean), { kind: 'text', url: final.toString(), text: html });
  const libs = detectLibraries(sources);
  if (ngVersion) libs.push({ id: 'angular', name: 'Angular', npm: '@angular/core', eol: 'angular', version: ngVersion, evidence: [`ng-version="${ngVersion}" on the page`] });
  const wp = detectWordPress(html, assets, generator);
  const { software, cdn } = detectHeaders(page.headers);
  const items = [...libs, ...software.map((s) => ({ ...s, npm: null, evidence: [s.evidence] }))];
  if (wp.core) items.push({ id: 'wordpress', name: 'WordPress', npm: null, eol: 'wordpress', version: wp.core.version, evidence: [wp.core.evidence], guessed: Boolean(wp.core.guessed) });
  const drupal = /^Drupal\s+(\d+(?:\.\d+)?)/i.exec(generator || '');
  if (drupal) items.push({ id: 'drupal', name: 'Drupal', npm: null, eol: 'drupal', version: drupal[1], evidence: [`<meta name="generator" content="${generator}">`] });
  const eolCache = {};
  const judged = await Promise.all(items.map((i) => judge(ctx, i, todayIso, eolCache)));
  const plugins = await Promise.all(wp.plugins.slice(0, MAX_PLUGINS).map((p) => judgePlugin(ctx, p)));
  return {
    version: SITE_SCAN_VERSION,
    domain,
    url: final.toString(),
    scanned_at: new Date(ctx.now()).toISOString(),
    http_status: page.status,
    assets_seen: assets.length,
    assets_read: sameOriginAssets.length,
    findings: judged,
    plugins,
    plugins_more: Math.max(0, wp.plugins.length - MAX_PLUGINS),
    themes: wp.themes.slice(0, 5),
    cdn,
    tools: detectTools(html, assets).filter((x) => x.cat !== 'tags').map((x) => ({ id: x.id, name: x.name, cat: x.cat, dom: x.dom || '', evidence: x.evidence || '' })),   // row 6256
    exposure: exposureOf(sources),   // row 6568
    calls: siteCalls(sources, ctx.registry, final.toString()),   // row 7124
    ...(extras ? { robots_print: await robotsFingerprint(robots.status, robotsText) } : {}),   // row 6589: saved sites only
    ...(extras ? { extra: await siteExtras(ctx, { html, base: final.toString(), assets, domain, isWordPress: Boolean(wp.core || wp.plugins.length || wp.themes.length) }) } : {}),
  };
}

// ---- the limit: one fresh scan a day per network address (a keyed hash, kept for the day) ----
async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Row 6556: the one report (public/scan/report-model.js) needs what the free scan leaves out: tags that stopped working,
// app store links that lead nowhere, WordPress themes, the certificate, the domain (row 6589) and forms that send nowhere (row 6598)
// (src/lib/site-extra.js, at most 11 outside reads; the form checks go last and an over-limit read counts as not read),
// and the outside tools the page loads with their flags (registry endings, Doomsday warning signs) and other options.
// It runs on the AI-search request, not the scan's, so neither request goes past the Workers limit of 50 outside reads,
// and it is kept with the AI-search result for the same 24 hours.
export async function reportExtra(ctx, scan) {
  const out = { read: false, items: [], tools: [] };
  try {
    const page = await fetchText(ctx, scan.url, MAX_HTML);
    if (page.status === 200 && page.text) {
      const final = new URL(page.finalUrl || scan.url);
      const { assets } = readHtml(page.text, final);
      const isWordPress = Boolean((scan.plugins || []).length || (scan.themes || []).length || (scan.findings || []).some((f) => f.id === 'wordpress'));
      const x = await siteExtras(ctx, { html: page.text, base: final.toString(), assets, domain: scan.domain, isWordPress });
      out.items = x.items;
      out.read = true;
      // Row 6609: security headers, HTTPS, mixed content and email DNS (1 http read + 3 DNS lookups). Report only: the
      // weekly watch and the agency view take siteExtras' items, not these.
      try {
        const sec = await securityItems(ctx, { headers: page.headers, finalUrl: final.toString(), html: page.text, domain: scan.domain });
        out.items.push(...sec.items);
        out.security = sec.read;
      } catch { /* not judged */ }
    }
  } catch { /* the report says these checks were not read */ }
  const tools = (scan.tools || []).map((t) => ({ ...t, flags: [] }));
  const chat = tools.some((t) => t.cat === 'chat');
  out.tools = (await flagTools(ctx, tools, ctx.registry)).map((t) => ({ ...t, alternatives: alternativesFor(t, { chat }) }));
  out.tools = await withPrices(ctx, out.tools);   // row 6596: the price each option's own page states, dated (no outside read)
  return out;
}

// Row 6460: POST /scan/api/geo { url } -> the AI-search readiness of a site scanned in the last 24 hours: the count, the
// top three and every check (passed or failed). It needs that scan (so it spends no extra free scan) and is kept 24 hours.
// The full list and the ready-to-paste files are in the $19 exit-plan pack. Row 6556: it also answers `extra` (above).
export async function siteGeo(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const addr = checkAddress(body.value.url);
  if (addr.error) return apiError(400, addr.error);
  const since = ctx.now() - FRESH_HOURS * 3600 * 1000;
  const scan = await ctx.db.prepare('SELECT scanned_at, result_json, removed FROM site_scans WHERE domain = ?').bind(addr.domain).first();
  if (scan && scan.removed) return apiError(410, 'The owner of this site asked us not to scan it or show a page for it.');
  if (!scan || Date.parse(scan.scanned_at) <= since) return apiError(409, 'Scan the website first; the AI-search check follows it.');
  const keep = (g) => ctx.db.prepare('INSERT INTO geo_checks (domain, checked_at, result_json) VALUES (?, ?, ?) ON CONFLICT (domain) DO UPDATE SET checked_at = excluded.checked_at, result_json = excluded.result_json').bind(addr.domain, g.checked_at, JSON.stringify(g)).run();
  const row = await ctx.db.prepare('SELECT checked_at, result_json FROM geo_checks WHERE domain = ?').bind(addr.domain).first();
  if (row && Date.parse(row.checked_at) > since) {
    const kept = JSON.parse(row.result_json);
    if (!kept.report_extra) { kept.report_extra = await reportExtra(ctx, JSON.parse(scan.result_json)); await keep(kept); }   // kept before row 6556
    return json({ cached: true, pack: `/doomsday/${addr.domain}`, geo: geoFree(kept), extra: kept.report_extra });
  }
  const g = await geoCheck(ctx, `${addr.url.origin}/`);
  if (g.refused) return apiError(422, g.message);
  g.report_extra = await reportExtra(ctx, JSON.parse(scan.result_json));
  await keep(g);
  return json({ cached: false, pack: `/doomsday/${addr.domain}`, geo: geoFree(g), extra: g.report_extra });
}

export async function siteScan(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const addr = checkAddress(body.value.url);
  if (addr.error) return apiError(400, addr.error);
  const nowIso = new Date(ctx.now()).toISOString();
  const row = await ctx.db.prepare('SELECT scanned_at, result_json, removed FROM site_scans WHERE domain = ?').bind(addr.domain).first();
  if (row && row.removed) return apiError(410, 'The owner of this site asked us not to scan it or show a page for it.');
  const kept = row ? JSON.parse(row.result_json) : null;
  const fresh = row && kept?.version === SITE_SCAN_VERSION && Date.parse(row.scanned_at) > ctx.now() - FRESH_HOURS * 3600 * 1000;
  if (fresh && body.value.fresh !== true) return json({ cached: true, page: `/site/${addr.domain}`, result: kept });
  const day = nowIso.slice(0, 10);
  const who = await hmacHex(ctx.env.APP_SECRET || 'no-secret', `${day}|${request.headers.get('cf-connecting-ip') || 'unknown'}`);
  await ctx.db.prepare('DELETE FROM scan_quota WHERE day < ?').bind(day).run();
  const q = await ctx.db.prepare('SELECT n FROM scan_quota WHERE who = ? AND day = ?').bind(who, day).first();
  if (q && q.n >= FREE_SCANS_PER_DAY) return apiError(429, `One new website scan a day without an account; this network has used today's. Sites scanned in the last ${FRESH_HOURS} hours open without counting.`, { 'retry-after': '3600' });
  const result = await scanSite(ctx, addr.url, addr.domain);
  if (result.refused) return apiError(422, result.message);
  await ctx.db.batch([
    ctx.db.prepare('INSERT INTO scan_quota (who, day, n) VALUES (?, ?, 1) ON CONFLICT (who, day) DO UPDATE SET n = n + 1').bind(who, day),
    ctx.db.prepare('INSERT INTO site_scans (domain, scanned_at, result_json, reviewed, removed) VALUES (?, ?, ?, 0, 0) ON CONFLICT (domain) DO UPDATE SET scanned_at = excluded.scanned_at, result_json = excluded.result_json').bind(addr.domain, nowIso, JSON.stringify(result)),
  ]);
  return json({ cached: false, page: `/site/${addr.domain}`, result });
}
