// Row 6258: the agency view's routes. GET /projects/api/clients (every client site, sorted, with shared-problem groups),
// GET /projects/api/clients/<id>/report.pdf (one client's white-label report), POST /projects/api/clients/bulk (a pasted
// list of sites, saved up to the plan's limit and watched up to its watch limit). Bulk adding checks nothing at once:
// each site waits for the weekly watch (one project every 5 minutes, src/jobs/projects.js), so a list of 50 costs
// the Worker one request, not 50 runs of outside reads.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { sessionSubscriber } from '../lib/session.js';
import { nowIso, isoDate } from '../lib/time.js';
import { PLAN_NAMES, limitsOf, planOf, upgradeError, watchLimit } from '../lib/plan.js';
import { clientsView, parseSiteList, sitePdf, LIMITS_TEXT, MAX_PASTE } from '../lib/agency.js';
import { brandForPdf } from './fleet.js';

const noStore = { 'cache-control': 'no-store' };
const CHANGES_DAYS = 31;

async function owner(ctx, request, { write = false } = {}) {
  if (write && !sameOrigin(request)) return { response: apiError(403, 'This request did not come from the Scriptsold site.') };
  const sub = await sessionSubscriber(ctx, request);
  return sub ? { sub } : { response: apiError(401, 'Sign in to see your client sites.') };
}

export async function clientsFor(ctx, subId) {
  const projects = (await ctx.db.prepare("SELECT * FROM projects WHERE subscriber_id = ? AND kind = 'site' ORDER BY id").bind(subId).all()).results;
  const since = new Date(ctx.now() - CHANGES_DAYS * 86400000).toISOString();
  const changes = (await ctx.db.prepare("SELECT c.project_id, c.change_json, c.created_at FROM project_changes c JOIN projects p ON p.id = c.project_id WHERE c.subscriber_id = ? AND p.kind = 'site' AND c.created_at >= ? ORDER BY c.id DESC LIMIT 500").bind(subId, since).all()).results;
  return clientsView(projects, changes, isoDate(ctx));
}

const pdfName = (name) => `${String(name || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'site'}-website-check.pdf`;
const pdfResponse = (bytes, name) => new Response(bytes, { headers: { ...noStore, 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"` } });

async function bulkAdd(ctx, request) {
  const o = await owner(ctx, request, { write: true });
  if (o.response) return o.response;
  const body = await readJson(request, 40000);
  if (body.response) return body.response;
  const list = parseSiteList(body.value.text);
  if (!list.sites.length) return apiError(400, list.invalid.length ? 'None of those lines is a website address. Put one address on each line, for example clientsite.com.' : 'Paste one website address on each line.');
  const plan = await planOf(ctx, o.sub);
  const saved = limitsOf(plan).savedProjects;
  const have = Number(await ctx.db.prepare('SELECT count(*) AS n FROM projects WHERE subscriber_id = ?').bind(o.sub.id).first('n'));
  const w = watchLimit(plan, 'site');
  let watched = Number(await ctx.db.prepare("SELECT count(*) AS n FROM projects WHERE subscriber_id = ? AND watched = 1 AND kind NOT IN ('vendor', 'game')").bind(o.sub.id).first('n'));
  const existing = new Set((await ctx.db.prepare("SELECT target FROM projects WHERE subscriber_id = ? AND kind = 'site'").bind(o.sub.id).all()).results.map((r) => r.target));
  const room = Math.max(0, saved - have);
  const fresh = list.sites.filter((s) => !existing.has(s.url));
  const already = list.sites.length - fresh.length;
  const take = fresh.slice(0, room);
  const iso = nowIso(ctx);
  const stmts = [];
  let notWatched = 0;
  for (const s of take) {
    const watch = body.value.watch !== false && watched < w.max;
    if (watch) watched += 1; else notWatched += 1;
    stmts.push(ctx.db.prepare('INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, watched, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(o.sub.id, 'site', s.domain, s.url, '{}', watch ? 1 : 0, iso, iso));
  }
  if (stmts.length) await ctx.db.batch(stmts);
  const left = fresh.length - take.length;
  const out = {
    ok: true,
    added: take.length,
    already,
    repeats: list.repeats,
    invalid: list.invalid.slice(0, 20),
    over_paste: list.over,
    not_added: left,
    not_watched: notWatched,
    note: [
      take.length ? `${take.length} site${take.length === 1 ? '' : 's'} added. Watched sites are checked within a few hours, then once a week; the list fills in as the checks come back.` : '',
      left ? `${left} not added: ${PLAN_NAMES[plan]} keeps up to ${saved} projects.` : '',
      notWatched ? `${notWatched} saved but not watched: ${PLAN_NAMES[plan]} has ${w.what}. Press Check now on one to check it once.` : '',
      list.over ? `Only the first ${MAX_PASTE} lines were read.` : '',
    ].filter(Boolean).join(' '),
  };
  if ((left || notWatched) && plan !== 'team') out.upgrade = upgradeError('', w.need).upgrade;
  return json(out, take.length ? 201 : 200);
}

export async function routeAgency(ctx, request, path) {
  const m = request.method;
  if (path === '/projects/api/clients' && m === 'GET') {
    const o = await owner(ctx, request);
    if (o.response) return o.response;
    const plan = await planOf(ctx, o.sub);
    return new Response(JSON.stringify({ ok: true, view: await clientsFor(ctx, o.sub.id), limits_text: LIMITS_TEXT, plan, saved_max: limitsOf(plan).savedProjects, watch_max: watchLimit(plan, 'site').max }), { headers: { ...noStore, 'content-type': 'application/json; charset=utf-8' } });
  }
  if (path === '/projects/api/clients/bulk' && m === 'POST') return bulkAdd(ctx, request);
  const x = /^\/projects\/api\/clients\/(\d{1,12})\/report\.pdf$/.exec(path);
  if (x && m === 'GET') {
    const o = await owner(ctx, request);
    if (o.response) return o.response;
    const view = await clientsFor(ctx, o.sub.id);
    const site = view.sites.find((s) => String(s.id) === x[1]);
    if (!site) return apiError(404, 'There is no such client site in your account.');
    return pdfResponse(sitePdf(site, await brandForPdf(ctx, o.sub.id, { always: true }), view.generated_on), pdfName(site.name));
  }
  return null;
}
