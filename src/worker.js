// The Worker: fetch() routes /api, /u and /ses, everything else is a static asset; scheduled() runs one tick.
// Nothing here logs a request, a header, a body, an address or a token. A failure answers with a fixed message.
import { REGISTRY as API_REGISTRY, REGISTRY_REV as API_REV } from './generated/registry.js';
import { timelineOn, vendorTimeline } from './lib/vendor-archive.js';   // row 6222
import { priceChangesApi, priceChangesPage, priceChangesRss } from './api/price-changes.js';   // row 6259
import { cleanVendorDomain } from './lib/vendor-risk.js';
import { RETIREMENTS, RETIREMENTS_REV, RETIREMENTS_PAST } from './generated/retirements.js';
// Row 5992: the API registry plus the upcoming AI model retirements, so they can be watched and are found by server
// scans and MCP. The revision changes when either does, so the sync job copies new entries to D1.
const REGISTRY = { ...API_REGISTRY, apis: [...API_REGISTRY.apis, ...RETIREMENTS] };
const REGISTRY_REV = `${API_REV}+${RETIREMENTS_REV.slice(0, 16)}`;
// Row 6228: what code scans match (the GitHub App, saved projects and scan_repository): the above plus the AI models
// already shut down. Not synced to D1 and never watched, so no alert or calendar page comes from it.
export const SCAN_REGISTRY = { ...REGISTRY, apis: [...REGISTRY.apis, ...RETIREMENTS_PAST] };
import { confirm, changeWatches, createSessionFromLink, deleteAccount, logout, me, requestService, saveWebhook, testWebhook, whoami } from './api/account.js';
import { signin, subscribe } from './api/links.js';
import { rechecks } from './api/rechecks.js';
import { handleBadge } from './api/badge.js';
import { scanCheck } from './api/scan-check.js';
import { scanStart } from './api/scan-start.js';
import { siteScan, siteGeo } from './api/site-scan.js';
import { siteLinks } from './api/site-links.js';   // row 6597
import { libsCheck } from './api/libs-check.js';
import { sitePage } from './api/site-page.js';
import { shareCard, listCard, cardPage } from './api/report-card.js';   // row 6588
import { scanVulns } from './api/scan-vulns.js';
import { handleUnsubscribe } from './api/unsubscribe.js';
import { addVendorNotices, mcp } from './api/mcp.js';
import { HOST as ISITDEAD_HOST, isItDead } from './api/isitdead.js';
import { doomsday } from './api/doomsday.js';
import { routeProjects } from './api/projects.js';
import { connectPage, githubWebhook } from './api/github.js';
import { fixitWebhook } from './api/fixit.js';
import { routeRuntime } from './api/runtime.js';
import { githubEnv, fixitEnv, setupDone, setupPage } from './lib/github-setup.js';
import { apiError, json } from './lib/http.js';
import { formLimiter } from './lib/limits.js';
import { runTick } from './jobs/tick.js';
import { feedWithNotices, routeAnnounce, routeNotices, withVendorNotices } from './api/announce.js';   // row 6225
import { repoFiles } from './api/repo-files.js';   // row 6046
import { fixCheckout, fixPage, fixPrice, fixPurchase } from './api/whole-fix.js';   // row 7292
import { resolveLinks } from './api/dynamic-links.js';   // row 7308
import { FIXES } from './lib/plan.js';   // row 7306
import { upgradeImpactApi } from './api/upgrade-impact.js';   // row 6257
import { numbersPage } from './api/numbers.js';   // row 7768
import { logInsertErrors } from './lib/db-log.js';

export function makeCtx(env, execCtx) {
  return { db: logInsertErrors(env.DB), env, fetch: (url, init) => fetch(url, init), now: () => Date.now(), waitUntil: (p) => execCtx.waitUntil(p), registry: REGISTRY, scanRegistry: SCAN_REGISTRY, registryRev: REGISTRY_REV, limiter: formLimiter };
}

const routes = {
  'GET /api/price-changes': priceChangesApi,   // row 6259
  'GET /price-changes': priceChangesPage,
  'GET /price-changes.xml': priceChangesRss,
  'POST /api/subscribe': subscribe,
  'POST /firebase-dynamic-links/api/resolve': resolveLinks,   // row 7308
  // Rows 7292 and 7306: the payment step of scriptsold.com/google-custom-search and /openai-tts-whisper.
  ...Object.fromEntries(Object.keys(FIXES).flatMap((p) => [[`GET /${p}/api/price`, fixPrice], [`POST /${p}/api/checkout`, fixCheckout], [`POST /${p}/api/purchase`, fixPurchase]])),
  'POST /api/signin': signin,
  'POST /api/confirm': confirm,
  'POST /api/session': createSessionFromLink,
  'GET /api/me': me,
  'GET /numbers': numbersPage,   // row 7768: the owner's numbers, a plain 404 for everybody else
  'GET /api/whoami': whoami,
  'GET /api/rechecks': rechecks,
  'DELETE /api/me': deleteAccount,
  'POST /api/watch': changeWatches,
  'POST /api/webhook': saveWebhook,
  'POST /api/webhook/test': testWebhook,
  'POST /api/logout': logout,
  'POST /api/requests': requestService,
  // Row 5884: the Scan page on scriptsold.com/scan sends "Watch this" here (same origin there, same handler).
  'POST /scan/api/subscribe': subscribe,
  // Row 5885: the dependency check (package names and versions only; nothing stored).
  'POST /scan/api/check': scanCheck,
  'POST /scan/api/start': scanStart,
  // Row 5886: the website scan and its shareable page /site/<domain>.
  'POST /scan/api/site': siteScan,
  'POST /scan/api/geo': siteGeo,   // row 6460
  'POST /scan/api/links': siteLinks,   // row 6597
  // Row 6588: the opt-in public report card /report/<domain> and its listing check.
  'POST /scan/api/report-card': shareCard,
  'POST /scan/api/report-card/list': listCard,
  // Row 5894: known vulnerabilities (OSV.dev + CISA KEV) for exact package versions; names and versions only.
  'POST /scan/api/vulns': scanVulns,
  // Row 6046: a public Bitbucket repository's files for the Scan page (read from Bitbucket's archive in memory; not stored).
  'GET /scan/api/repo-files': repoFiles,
  // Row 6257: what breaks if I upgrade (the upgrade page; and the public API below, any origin).
  'GET /scan/api/upgrade-impact': upgradeImpactApi,
  'GET /api/upgrade-impact': upgradeImpactApi,
  'OPTIONS /api/upgrade-impact': upgradeImpactApi,
  // Row 5973: the Chrome extension's lookup (library names and versions only; open to any origin).
  'POST /scan/api/libs': libsCheck,
  'OPTIONS /scan/api/libs': libsCheck,
};

// Row 5894: the Scan page may read a public GitHub repository in the browser (file list from api.github.com, files from
// raw.githubusercontent.com), so its pages allow those two hosts; row 6046: gitlab.com (row 6032's GitLab reader was
// blocked here) and dev.azure.com (Azure DevOps); row 5896 adds api.foxapis.com for the one free run of a replacement. Same policy as public/_headers /scan/*.
const SCAN_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://gitlab.com https://dev.azure.com https://api.foxapis.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const REPO_PATH = /^\/repo\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/?$/;

// scriptsold.com/repo/<owner>/<repo>: the Scan page, which scans that repository on load. A share link, not indexed.
async function repoPage(ctx, request) {
  const u2 = new URL(request.url);
  u2.pathname = '/scan/';
  const asset = await ctx.env.ASSETS.fetch(new Request(u2.toString(), { method: 'GET', headers: request.headers }));
  if (!asset.ok) return asset;
  const headers = new Headers(asset.headers);
  headers.set('content-security-policy', SCAN_CSP);
  headers.set('x-robots-tag', 'noindex');
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers });
}

async function mainSitePrivacy(ctx, request) {
  const u2 = new URL(request.url);
  u2.hostname = 'watch.scriptsold.com';
  const asset = await ctx.env.ASSETS.fetch(new Request(u2.toString(), { method: 'GET', headers: request.headers }));
  if (!asset.ok) return asset;
  const html = (await asset.text()).replace(/(href|src)="\/(?!\/)/g, '$1="https://watch.scriptsold.com/');
  const headers = new Headers(asset.headers);
  headers.delete('content-length');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}

// Row 5884: the Scan page is served on scriptsold.com/scan/* by this Worker; these two shared files keep one copy.
// Row 5929: the package pages (scriptsold.com/package/*) share the same two stylesheets.
// Row 6067: the /prescience page with the share card of a shared result (sure-0 to sure-5) in place of the plain one.
export async function prescienceShare(ctx, request, url) {
  const u2 = new URL(url);
  u2.pathname = '/prescience';
  u2.search = '';
  const asset = await ctx.env.ASSETS.fetch(new Request(u2.toString(), { method: 'GET', headers: request.headers }));
  const s = url.searchParams.get('s');
  if (!asset.ok || s === null || !/^\d{1,3}$/.test(s)) return asset;
  const card = `sure-${Math.min(5, Number(s))}`;
  const html = (await asset.text()).replaceAll('/prescience/og/plain.png', `/prescience/og/${card}.png`);
  const headers = new Headers(asset.headers);
  headers.delete('content-length');
  headers.set('cache-control', 'public, max-age=300');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}

const SCAN_ALIASES = { '/scan/styles.css': '/styles.css', '/scan/registry.json': '/registry.json', '/scan/lib/api.js': '/lib/api.js', '/package/styles.css': '/styles.css', '/package/scan.css': '/scan/scan.css' };

export async function handle(ctx, request) {
  // Row 6045: while Fix-it is on, it runs on the one Scriptsold GitHub App unless separate FIXIT_APP_* secrets exist.
  if (ctx.env.FIXIT_ENABLED === '1') ctx = { ...ctx, env: await fixitEnv(ctx).catch(() => ctx.env) };
  // Row 6225: notices posted by vendors join the registry here, so every page, scan and API sees them.
  ctx = await withVendorNotices(ctx);
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    // Row 6011: isitdead.scriptsold.com is its own one-box site and MCP server on this Worker (same data, no copy).
    if (url.hostname === ISITDEAD_HOST) return await isItDead(ctx, request);
    if (path === '/api/health' && request.method === 'GET') return json({ ok: true });
    // Row 6064: the Doomsday Check lives on scriptsold.com/doomsday (one canonical home).
    if (path === '/doomsday' || path.startsWith('/doomsday/')) {
      if (url.hostname === 'watch.scriptsold.com') return new Response(null, { status: 301, headers: { location: `https://scriptsold.com${path}${url.search}` } });
      return await doomsday(ctx, request, path);
    }
    // Row 6067: scriptsold.com/prescience. The page is a static asset; a share link (?s=<dies for sure>) gets its own card.
    if (path === '/prescience' && (request.method === 'GET' || request.method === 'HEAD')) {
      if (url.hostname === 'watch.scriptsold.com') return new Response(null, { status: 301, headers: { location: `https://scriptsold.com/prescience${url.search}` } });
      return await prescienceShare(ctx, request, url);
    }
    // Row 5905: the MCP server for coding agents (scriptsold.com/mcp and watch.scriptsold.com/mcp).
    if (path === '/mcp' || path === '/mcp/') return await mcp(ctx, request);
    // Row 5965: a separate Fix-it App's webhook (503 while FIXIT_ENABLED is off). Row 6045: not needed; Fix-it's events
    // come in on /github/webhook from the one Scriptsold App.
    if (path === '/github/fixit/webhook') return request.method === 'POST' ? await fixitWebhook(ctx, request) : new Response('Use POST.', { status: 405 });
    // Row 5949: the read-only GitHub App: its webhook (signature checked inside) and the Connect page.
    // Row 5958: the App's settings come from the Worker secrets or, when the App was made with the one-click setup, from D1.
    if (path === '/github/webhook') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } });
      return await githubWebhook({ ...ctx, env: await githubEnv(ctx) }, request);
    }
    if ((path === '/github' || path === '/github/') && (request.method === 'GET' || request.method === 'HEAD')) return connectPage({ ...ctx, env: await githubEnv(ctx) }, request);
    // Row 5958: one-click creation of the App (GitHub's App manifest flow); both turn themselves off once the App exists.
    if (path === '/github/setup' && (request.method === 'GET' || request.method === 'HEAD')) return await setupPage(ctx, request);
    if (path === '/github/setup/done' && request.method === 'GET') return await setupDone(ctx, request);
    // Row 6010: Runtime Watch reports from the open-source watchers and log hookups (key-authorized, server to server).
    if (path.startsWith('/runtime/api/')) return await routeRuntime(ctx, request, path);
    // Row 6225: vendor notices. The vendor's API sits under /projects/api/ so the Projects session cookie reaches it.
    if (path.startsWith('/projects/api/announce/')) {
      const r = await routeAnnounce(ctx, request, path);
      if (r) return r;
      return apiError(404, 'There is no such address.');
    }
    if (path === '/notices' || path.startsWith('/notices/')) {
      const r = await routeNotices(ctx, request, url);
      if (r) return r;
    }
    // Row 5919: Scriptsold projects (scriptsold.com/projects/ and watch.scriptsold.com/projects/).
    if (path.startsWith('/projects/api/') || path.startsWith('/projects/share/') || path.startsWith('/projects/fleet/')) {
      const r = await routeProjects(ctx, request, path, { signin, createSessionFromLink, confirm, logout });
      if (r) return r;
    }
    // Row 5973: scriptsold.com/privacy is the same page as watch.scriptsold.com/privacy (the Chrome Web Store
    // listing names it); its own links point at watch.scriptsold.com, where they live.
    if (path === '/privacy' && url.hostname === 'scriptsold.com' && ctx.env.ASSETS && (request.method === 'GET' || request.method === 'HEAD')) return await mainSitePrivacy(ctx, request);
    const fn = routes[`${request.method} ${path}`];
    if (fn) return await fn(ctx, request);
    // Row 6222: the vendor's dated record (the evidence archive), while VENDOR_TIMELINE is "1".
    const vt = /^\/api\/vendors\/([^/]{1,300})\/timeline$/.exec(path);
    if (vt && request.method === 'GET' && timelineOn(ctx.env)) {
      const domain = cleanVendorDomain(decodeURIComponent(vt[1]));
      if (!domain) return apiError(400, 'Send a vendor domain, for example /api/vendors/stripe.com/timeline.');
      return new Response(JSON.stringify(await vendorTimeline(ctx, domain, { max: 100 })), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
    }
    if (path.startsWith('/api/') || path.startsWith('/scan/api/') || FIXES[/^\/([a-z0-9-]+)\/api\//.exec(path)?.[1]]) return apiError(404, 'There is no such address.');
    // Row 6225: the browser scans read the registry file; published vendor notices are added to it as it is served.
    if ((path === '/scan/registry.json' || path === '/registry.json') && ctx.env.ASSETS && request.method === 'GET' && ctx.registry.apis.some((a) => a.source && a.source.vendor_posted)) {
      const u2 = new URL(request.url);
      u2.pathname = '/registry.json';
      const r = await ctx.env.ASSETS.fetch(new Request(u2.toString(), request));
      if (r.ok) return new Response(JSON.stringify(addVendorNotices(await r.json(), ctx.registry)), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    }
    if (SCAN_ALIASES[path] && ctx.env.ASSETS && (request.method === 'GET' || request.method === 'HEAD')) {
      const u2 = new URL(request.url);
      u2.pathname = SCAN_ALIASES[path];
      return await ctx.env.ASSETS.fetch(new Request(u2.toString(), request));
    }
    const site = /^\/site\/([^/]+)\/?$/.exec(path);
    if (site && (request.method === 'GET' || request.method === 'HEAD')) return await sitePage(ctx, request, decodeURIComponent(site[1]));
    const card = /^\/report\/([^/]+)(?:\/(badge\.svg))?\/?$/.exec(path);   // row 6588
    if (card && (request.method === 'GET' || request.method === 'HEAD')) return await cardPage(ctx, request, decodeURIComponent(card[1]), card[2]);
    if (REPO_PATH.test(path) && ctx.env.ASSETS && (request.method === 'GET' || request.method === 'HEAD')) return await repoPage(ctx, request);
    const fix = /^\/([a-z0-9-]+)\/fix\/([^/]+)\/?$/.exec(path);   // rows 7292 and 7306
    if (fix && FIXES[fix[1]] && (request.method === 'GET' || request.method === 'HEAD')) return await fixPage(ctx, request, fix[2]);
    if (path.startsWith('/repo/')) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    const b = /^\/badge\/([^/]+)\/([^/]+)\.svg$/.exec(path);
    if (b && (request.method === 'GET' || request.method === 'HEAD')) return await handleBadge(ctx, request, decodeURIComponent(b[1]), decodeURIComponent(b[2]));
    const u = /^\/u\/([^/]+)(?:\/(.+))?$/.exec(path);
    if (u) {
      if (!['GET', 'POST'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST', 'cache-control': 'no-store' } });
      return await handleUnsubscribe(ctx, request, decodeURIComponent(u[1]), u[2] || null);
    }
    if (path === '/ses/events' && request.method === 'POST') {
      const { handleSesEvents } = await import('./api/ses-events.js');
      return await handleSesEvents(ctx, request);
    }
    // Row 6225: the calendar and RSS files get the published vendor notices added as they are served.
    if ((path === '/calendar.ics' || path === '/feed.xml' || path === '/sunset-calendar.ics') && ctx.env.ASSETS && (request.method === 'GET' || request.method === 'HEAD')) return await feedWithNotices(ctx, request, path);
    if (ctx.env.ASSETS) return await ctx.env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  } catch {
    return apiError(500, 'Something went wrong on our side. Nothing was lost; try again in a minute.');
  }
}

export default {
  async fetch(request, env, execCtx) {
    return handle(makeCtx(env, execCtx), request);
  },
  async scheduled(event, env, execCtx) {
    const ctx = await withVendorNotices(makeCtx(env, execCtx));   // row 6225
    await runTick(ctx.env.FIXIT_ENABLED === '1' ? { ...ctx, env: await fixitEnv(ctx).catch(() => ctx.env) } : ctx);
  },
};
