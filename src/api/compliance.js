// Row 6227: the compliance fields of a project and the files built from them (part of the exit-plan pack).
//   GET  /projects/api/projects/<id>/compliance          the form (every field with its help), the saved values (or the
//                                                        ones saved last for another project, to reuse) and the check
//   POST /projects/api/projects/<id>/compliance          save { company } and get the check back
//   GET  /projects/api/projects/<id>/export.dora.xlsx    the register of information as an Excel workbook  (Pro, Team)
//   GET  /projects/api/projects/<id>/export.dora.zip     the EBA plain-csv report package                    (Pro, Team)
//   GET  /projects/api/register.dora.xlsx | register.dora.zip   one register across every project of the account (Team)
// The exit-plan pack itself (export.exit-pack.zip, src/api/projects.js) carries all of this plus the CRA file, the
// supplier evidence sheet, test reminders and the quarter's hash chain. Nothing here is ever sent anywhere: the company
// files its register and its notices itself.
import { json, readJson } from '../lib/http.js';
import { nowIso, isoDate } from '../lib/time.js';
import { FIELDS, optionsOf, cleanCompany, buildRegister, checkRegister, checkSummary, doraCsvPackage, doraWorkbook, providerItems } from '../lib/dora-register.js';
import { XLSX_TYPE } from '../lib/xlsx.js';
import { quarterOf } from '../lib/compliance-pack.js';
import { vulnsFor, isExactVersion } from './scan-vulns.js';
import { REPLACEMENT_OPTIONS } from '../generated/replacement-options.js';
import { withHandTools } from './dependencies.js';   // row 6256: tools the company added by hand are providers too

const MAX_BODY = 200000;

/** The saved fields of a project, else the ones this account saved last (reused), else empty. */
export async function companyFor(ctx, subId, p) {
  const own = await ctx.db.prepare('SELECT * FROM compliance_fields WHERE project_id = ? AND subscriber_id = ?').bind(p.id, subId).first();
  if (own) return { company: cleanCompany(JSON.parse(own.data_json)), saved: { created_at: own.created_at, updated_at: own.updated_at }, reused: false };
  const last = await ctx.db.prepare('SELECT * FROM compliance_fields WHERE subscriber_id = ? ORDER BY updated_at DESC LIMIT 1').bind(subId).first();
  if (!last) return { company: cleanCompany({}), saved: null, reused: false };
  const prev = cleanCompany(JSON.parse(last.data_json));
  // reuse the entity, its functions and product, and any provider this project also uses (same item key)
  const result = withHandTools(p, p.result_json ? JSON.parse(p.result_json) : { items: [] });
  const providers = {};
  for (const i of providerItems(result)) if (prev.providers[i.key]) providers[i.key] = prev.providers[i.key];
  return { company: { ...prev, providers }, saved: null, reused: true };
}

const formSpec = () => FIELDS.map((f) => ({ key: f.key, scope: f.scope, label: f.label, type: f.type, its: f.its, need: typeof f.need === 'function' ? 'conditional' : f.need, rule: f.rule_text, help: f.help, note: f.note || '', options: optionsOf(f) }));

function checkOf(p, company, saved, today) {
  const result = withHandTools(p, p.result_json ? JSON.parse(p.result_json) : { items: [] });
  const reg = buildRegister([{ project: p, result, company, saved }], { today, apiOptions: REPLACEMENT_OPTIONS });
  const problems = checkRegister(reg);
  return { reg, problems, summary: checkSummary(problems) };
}

const services = (p) => providerItems(withHandTools(p, p.result_json ? JSON.parse(p.result_json) : { items: [] })).map((i) => ({ key: i.key, name: i.name, status: i.status, date: i.date || '', where: i.where || '', url: i.url || '' }));

export async function getCompliance(ctx, o) {
  const c = await companyFor(ctx, o.sub.id, o.p);
  const ch = checkOf(o.p, c.company, c.saved, isoDate(ctx));
  return json({ project: { id: o.p.id, name: o.p.name, kind: o.p.kind }, fields: formSpec(), services: services(o.p), company: c.company, saved: c.saved, reused: c.reused, check: { ...ch.summary, problems: ch.problems } }, 200, { 'cache-control': 'no-store' });
}

export async function saveCompliance(ctx, request, o) {
  const body = await readJson(request, MAX_BODY);
  if (body.response) return body.response;
  const company = cleanCompany(body.value.company);
  const now = nowIso(ctx);
  await ctx.db.prepare('INSERT INTO compliance_fields (project_id, subscriber_id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (project_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at WHERE compliance_fields.subscriber_id = excluded.subscriber_id')
    .bind(o.p.id, o.sub.id, JSON.stringify(company), now, now).run();
  const saved = await ctx.db.prepare('SELECT created_at, updated_at FROM compliance_fields WHERE project_id = ? AND subscriber_id = ?').bind(o.p.id, o.sub.id).first();
  const ch = checkOf(o.p, company, saved, isoDate(ctx));
  return json({ ok: true, company, saved, check: { ...ch.summary, problems: ch.problems } }, 200, { 'cache-control': 'no-store' });
}

/** Known exploited vulnerabilities for the exact package versions of a project (at most 40, one OSV batch). */
export async function projectVulns(ctx, result) {
  const pk = [];
  const seen = new Set();
  for (const i of result?.items || []) {
    if (i.kind !== 'package' || !isExactVersion(i.version)) continue;
    const k = `${i.eco}:${i.name}@${i.version}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pk.push({ eco: i.eco, name: i.name, version: String(i.version).replace(/^v/, '') });
    if (pk.length >= 40) break;
  }
  if (!pk.length) return null;
  try { return await vulnsFor(ctx, pk, { maxDetails: 10 }); } catch { return null; }
}

/** The previous quarter's pack of this project (for previous_pack and "what changed"). */
export async function previousPack(ctx, projectId, quarter) {
  const r = await ctx.db.prepare('SELECT quarter, generated_at, pack_hash, snapshot_json FROM compliance_packs WHERE project_id = ? AND quarter < ? ORDER BY quarter DESC LIMIT 1').bind(projectId, quarter).first();
  return r ? { quarter: r.quarter, generated_at: r.generated_at, pack_hash: r.pack_hash, snapshot: JSON.parse(r.snapshot_json) } : null;
}

/** Keep this quarter's pack: one per project and quarter, the latest download replaces the earlier one of the quarter. */
export async function recordPack(ctx, projectId, pack, previous) {
  await ctx.db.prepare('INSERT INTO compliance_packs (project_id, quarter, generated_at, pack_hash, previous_pack, snapshot_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, quarter) DO UPDATE SET generated_at = excluded.generated_at, pack_hash = excluded.pack_hash, previous_pack = excluded.previous_pack, snapshot_json = excluded.snapshot_json')
    .bind(projectId, pack.quarter, pack.manifest.generated_at, pack.pack_hash, previous?.pack_hash || null, JSON.stringify(pack.snapshot)).run();
}

/** Everything the owner's exit-plan pack needs beyond the check: the company fields, vulnerabilities, previous pack. */
export async function packInputs(ctx, subId, p, generatedAt) {
  const c = await companyFor(ctx, subId, p);
  const result = withHandTools(p, p.result_json ? JSON.parse(p.result_json) : { items: [] });
  const quarter = quarterOf(generatedAt);
  return { company: c.company, saved: c.saved, vulns: await projectVulns(ctx, result), previous: await previousPack(ctx, p.id, quarter) };
}

const fileHeaders = (type, name) => ({ 'content-type': type, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });

function registerFiles(reg, format, generatedAt, names, base) {
  const problems = checkRegister(reg);
  if (format === 'dora.xlsx') return new Response(doraWorkbook(reg, problems, { generatedAt, projectNames: names }), { headers: { ...fileHeaders(XLSX_TYPE, `${base}-register-of-information.xlsx`), 'x-register-check': checkSummary(problems).text } });
  const pkg = doraCsvPackage(reg, { generatedAt });
  return new Response(pkg.zip, { headers: { ...fileHeaders('application/zip', `${pkg.name}.zip`), 'x-register-check': checkSummary(problems).text } });
}

export async function exportRegister(ctx, o, format, base) {
  const c = await companyFor(ctx, o.sub.id, o.p);
  const result = withHandTools(o.p, o.p.result_json ? JSON.parse(o.p.result_json) : { items: [] });
  const reg = buildRegister([{ project: o.p, result, company: c.company, saved: c.saved }], { today: isoDate(ctx), apiOptions: REPLACEMENT_OPTIONS });
  return registerFiles(reg, format, nowIso(ctx), [o.p.name], base);
}

/** Team: one register for the entity across every project of the account; the entity is the one saved last. */
export async function exportRegisterAll(ctx, sub, projects, format) {
  const rows = (await ctx.db.prepare('SELECT * FROM compliance_fields WHERE subscriber_id = ? ORDER BY updated_at DESC').bind(sub.id).all()).results;
  const byProject = new Map(rows.map((r) => [r.project_id, r]));
  const lead = rows[0] ? cleanCompany(JSON.parse(rows[0].data_json)) : cleanCompany({});
  const list = [];
  const ordered = [...projects].sort((a, b) => (byProject.get(b.id)?.updated_at || '').localeCompare(byProject.get(a.id)?.updated_at || ''));
  for (const p of ordered) {
    const r = byProject.get(p.id);
    const company = r ? cleanCompany(JSON.parse(r.data_json)) : { entity: {}, functions: [], providers: {}, product: {} };
    list.push({ project: p, result: withHandTools(p, p.result_json ? JSON.parse(p.result_json) : { items: [] }), company: { ...company, entity: lead.entity }, saved: r ? { created_at: r.created_at, updated_at: r.updated_at } : null });
  }
  if (list.length) list[0].saved = rows[0] ? { created_at: rows[rows.length - 1].created_at, updated_at: rows[0].updated_at } : null;
  const reg = buildRegister(list, { today: isoDate(ctx), apiOptions: REPLACEMENT_OPTIONS });
  return registerFiles(reg, format, nowIso(ctx), list.map((x) => x.project.name), `scriptsold-${isoDate(ctx)}`);
}
