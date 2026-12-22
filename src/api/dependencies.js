// Row 6256: "Everything you depend on", the API. Routed from src/api/projects.js, which checks the project is the
// signed-in person's own:
//   GET  /projects/api/projects/<id>/dependencies            the joined list, its 12-month timeline and the hand-added tools
//   POST /projects/api/projects/<id>/dependencies            { tools?, paste?, owners?, site_id? } save, then the list again
//   GET  /projects/api/projects/<id>/export.dependencies.csv the list as CSV
// Nothing here fetches another site: the list joins what the project's checks already stored, the website project the
// person linked, and what they typed. The hand-added tools, owners and the link live in the project's inputs_json
// (tools, owners, site_project): no new table.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { isoDate } from '../lib/time.js';
import { cleanVendorDomain } from '../lib/vendor-risk.js';
import { cleanTool, dependenciesCsv, dependencyList, parseToolList, registerItems, HAND_CATEGORIES, MAX_TOOLS, SOON_DAYS } from '../lib/dependencies.js';
import { priceChanges } from './price-changes.js';   // row 6259
import { REPLACEMENT_OPTIONS } from '../generated/replacement-options.js';
import { PACKAGE_REPLACEMENTS } from '../generated/package-replacements.js';

const MAX_BODY = 120_000;
const parse = (s, d) => { try { return JSON.parse(s || '') ?? d; } catch { return d; } };
export const inputsOf = (p) => parse(p?.inputs_json, {}) || {};
const resultOf = (p) => (p?.result_json ? parse(p.result_json, { items: [] }) : { items: [] });

/** The account's website project this project is linked to, or null. A website project is its own website. */
async function linkedSite(ctx, p, inputs = inputsOf(p)) {
  if (p.kind === 'site' || !inputs.site_project) return null;
  return ctx.db.prepare("SELECT * FROM projects WHERE id = ? AND subscriber_id = ? AND kind = 'site'").bind(Number(inputs.site_project), p.subscriber_id).first();
}

function hostsOf(ctx, result) {
  const out = {};
  const apis = ctx.registry?.apis || [];
  for (const i of result.items || []) {
    if (i.kind !== 'api') continue;
    const id = String(i.key || '').replace(/^api:/, '');
    const a = apis.find((x) => x.id === id);
    const d = a?.hosts?.map(cleanVendorDomain).find(Boolean);
    if (d) out[id] = d;
  }
  return out;
}

export async function listFor(ctx, p) {
  const inputs = inputsOf(p);
  const result = resultOf(p);
  const sp = await linkedSite(ctx, p, inputs);
  const list = dependencyList({
    project: p, result,
    site: sp ? { project: sp, result: resultOf(sp) } : null,
    tools: Array.isArray(inputs.tools) ? inputs.tools : [],
    owners: inputs.owners && typeof inputs.owners === 'object' ? inputs.owners : {},
    hosts: hostsOf(ctx, result),
    apiOptions: REPLACEMENT_OPTIONS, packageReplacements: PACKAGE_REPLACEMENTS,
    today: isoDate(ctx),
  });
  // Row 6259: confirmed price and plan changes of the companies behind the lines, from the archive (one query).
  const domains = [...new Set(list.lines.map((l) => l.domain).filter(Boolean))].slice(0, 200);
  const changes = domains.length ? await priceChanges(ctx, { domains, limit: 300 }).catch(() => []) : [];
  for (const l of list.lines) l.price_changes = changes.filter((c) => c.domain === l.domain).slice(0, 3);
  return list;
}

/** The result the register and the exit plans read: the project's items, the linked website's and the hand-added tools. */
export async function resultWithDependencies(ctx, p, result = resultOf(p)) {
  const inputs = inputsOf(p);
  const sp = await linkedSite(ctx, p, inputs);
  return registerItems(result, { site: sp ? { name: sp.name, items: resultOf(sp).items } : null, tools: inputs.tools || [], today: isoDate(ctx) });
}
/** The same without the linked website, for code that cannot wait (the DORA fields list): hand-added tools only. */
export const withHandTools = (p, result) => registerItems(result, { tools: inputsOf(p).tools || [] });

async function body(ctx, o) {
  const inputs = inputsOf(o.p);
  const sites = o.p.kind === 'site' ? [] : (await ctx.db.prepare("SELECT id, name FROM projects WHERE subscriber_id = ? AND kind = 'site' ORDER BY name LIMIT 300").bind(o.p.subscriber_id).all()).results;
  return {
    ok: true,
    project: { id: o.p.id, name: o.p.name, kind: o.p.kind, checked_at: o.p.checked_at },
    list: await listFor(ctx, o.p),
    tools: inputs.tools || [],
    site_id: o.p.kind === 'site' ? null : (inputs.site_project || null),
    sites,
    categories: HAND_CATEGORIES,
    limits: { tools: MAX_TOOLS, soon_days: SOON_DAYS },
  };
}

export async function getDependencies(ctx, o) {
  return json(await body(ctx, o));
}

export async function saveDependencies(ctx, request, o) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return apiError(413, 'That is too much at once: paste at most 200 tools.');
  const r = await readJson(request, MAX_BODY);
  if (r.response) return r.response;
  const v = r.value || {};
  const inputs = inputsOf(o.p);
  let tools = Array.isArray(inputs.tools) ? inputs.tools : [];
  const errors = [];
  if (Array.isArray(v.tools)) {
    if (v.tools.length > MAX_TOOLS) return apiError(400, `At most ${MAX_TOOLS} tools in one project.`);
    const next = [];
    v.tools.forEach((t, i) => { const c = cleanTool(t, i); if (c.error) errors.push(c.error); else next.push(c.tool); });
    if (errors.length) return json({ ok: false, error: errors[0], errors }, 400);
    tools = next;
  }
  let added = 0;
  if (typeof v.paste === 'string' && v.paste.trim()) {
    const got = parseToolList(v.paste, { start: tools.length + Date.now() % 100000 });
    errors.push(...got.errors);
    const have = new Set(tools.map((t) => `${t.name.toLowerCase()}|${t.website || ''}`));
    for (const t of got.tools) {
      const k = `${t.name.toLowerCase()}|${t.website || ''}`;
      if (have.has(k)) continue;
      have.add(k); tools.push(t); added++;
    }
    if (tools.length > MAX_TOOLS) return apiError(400, `At most ${MAX_TOOLS} tools in one project; this would make ${tools.length}.`);
  }
  // unique ids, so an owner or an edit lands on the right tool
  const ids = new Set();
  tools = tools.map((t, i) => { let id = t.id; while (ids.has(id)) id = `${t.id}-${i}`; ids.add(id); return { ...t, id }; });
  const next = { ...inputs, tools };
  if (v.owners && typeof v.owners === 'object' && !Array.isArray(v.owners)) {
    const owners = { ...(inputs.owners || {}) };
    for (const [k, val] of Object.entries(v.owners).slice(0, 1000)) {
      if (!/^(d|n|hand):[^\s]{1,200}$/.test(k)) continue;
      const s = String(val ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
      if (s) owners[k] = s; else delete owners[k];
    }
    next.owners = owners;
  }
  if ('site_id' in v && o.p.kind !== 'site') {
    if (v.site_id === null || v.site_id === '' || v.site_id === 0) delete next.site_project;
    else {
      const sp = await ctx.db.prepare("SELECT id FROM projects WHERE id = ? AND subscriber_id = ? AND kind = 'site'").bind(Number(v.site_id), o.p.subscriber_id).first();
      if (!sp) return apiError(400, 'That website is not one of your projects.');
      next.site_project = sp.id;
    }
  }
  const text = JSON.stringify(next);
  if (text.length > 400_000) return apiError(413, 'This project holds too much; remove some tools first.');
  await ctx.db.prepare('UPDATE projects SET inputs_json = ?, updated_at = ? WHERE id = ? AND subscriber_id = ?').bind(text, new Date(ctx.now()).toISOString(), o.p.id, o.p.subscriber_id).run();
  const p = { ...o.p, inputs_json: text };
  return json({ ...(await body(ctx, { ...o, p })), added, errors });
}

export async function exportDependencies(ctx, o, base) {
  const list = await listFor(ctx, o.p);
  return new Response(dependenciesCsv(list, { project: o.p.name }), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${base}-dependencies.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
}
