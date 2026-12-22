// Row 6227: the DORA register of information in its official form, built from a project's check and the fields only the
// company knows (saved per project, src/api/compliance.js). Part of the exit-plan pack: no second system.
//
// What this file does:
//   FIELDS          every field the company fills, mapped to its template columns (ITS code and plain-csv code), with
//                   the help text of Implementing Regulation (EU) 2024/2956 and the EBA's answers on how to fill keys
//   buildRegister   the 15 templates (B_01.01 ... B_99.01) as rows of cells; each cell says who filled it: "us" (from the
//                   code, the check, or a date this account saved), "default" (a value the rules prescribe, such as
//                   9999-12-31 or "Not Applicable") or "you" (the company)
//   checkRegister   what is still missing or invalid before export: mandatory and conditional fields, closed lists,
//                   dates, LEI format and check digits, keys, links between templates, and the EBA validation rules
//                   that are active in the DORA 4.0 rule set (ids such as v8825_m given with each finding)
//   doraCsvPackage  the plain-csv report package supervisors take (EBA "Preparing Plain csv reporting package for DORA")
//   doraWorkbook    the same templates as an Excel workbook, with help, a "Still missing" sheet and dropdown lists
//
// Official texts (opened): DORA (EU) 2022/2554 Art. 28(3) https://eur-lex.europa.eu/eli/reg/2022/2554/oj ;
// ITS (EU) 2024/2956 https://eur-lex.europa.eu/eli/reg_impl/2024/2956/oj ; EBA reporting framework 4.0 (DORA module
// DORA010100) https://www.eba.europa.eu/risk-and-data-analysis/reporting-frameworks/reporting-framework-40 ; ESAs FAQ
// on reporting registers of information (28 March 2025), questions 58, 59, 64, 65.
// It never says a register is complete or compliant: a clean check means our rules found nothing, not that the
// authority will accept it.
import { DORA_DPM } from './dora-dpm.js';
import { zipStore } from './zip.js';
import { buildXlsx, STYLE, colName } from './xlsx.js';

export const REGISTER_SCHEMA = 'scriptsold-dora-register/1';
export const TEMPLATES = Object.keys(DORA_DPM.templates);
const T = DORA_DPM.templates;
const LISTS = DORA_DPM.lists;
export const NOT_APPLICABLE = 'Not Applicable';
export const OPEN_END = '9999-12-31';
export const FAQ_URL = 'https://www.eba.europa.eu/sites/default/files/2025-03/31bb6e60-7d10-4405-a8c5-9f04934630ac/20250328%20-%20DORA%20RoI%20reporting%20FAQ%20%28updated%29.pdf';

const colOf = (tpl, col) => T[tpl].find((c) => c.col === col);
const listOf = (tpl, col) => LISTS[colOf(tpl, col)?.list] || null;
const codes = (name) => new Set((LISTS[name] || []).map((m) => m[0]));
const YES = 'eba_BT:x28';
const NO = 'eba_BT:x29';

// A field the company fills. at: the template columns it goes into; first one gives the type, list and ITS help.
// need: 'always' | 'critical' (ITS: mandatory if the service supports a critical or important function) | 'optional'
// | a function (values, ctx) -> true when mandatory. scope: entity | function | provider | product | plan
const F = (key, scope, label, at, extra = {}) => ({ key, scope, label, at, need: 'always', ...extra });
export const FIELDS = [
  // The entity (B_01.01, B_01.02; its LEI is the key in most templates)
  F('lei', 'entity', 'LEI of the entity', [['B_01.01', 'c0010'], ['B_01.02', 'c0010']], { note: 'The 20-character Legal Entity Identifier (ISO 17442). We check its format and check digits, not whether GLEIF lists it as active.' }),
  F('name', 'entity', 'Legal name of the entity', [['B_01.01', 'c0020'], ['B_01.02', 'c0020']]),
  F('country', 'entity', 'Country of the entity', [['B_01.01', 'c0030'], ['B_01.02', 'c0030']]),
  F('type', 'entity', 'Type of financial entity (register keeper)', [['B_01.01', 'c0040']]),
  F('scope_type', 'entity', 'Type of financial entity (entities in scope)', [['B_01.02', 'c0040']], { note: 'The same type as above in most cases; this list (B_01.02) also has non-financial group entities.' }),
  F('authority', 'entity', 'Competent authority', [['B_01.01', 'c0050']]),
  F('ref_date', 'entity', 'Reference date of the register', [['B_01.01', 'c0060']], { type: 'date', note: 'The date the authority asked for. It also names the report package.' }),
  F('hierarchy', 'entity', 'Hierarchy of the entity within the group', [['B_01.02', 'c0050']]),
  F('parent_lei', 'entity', 'LEI of the direct parent undertaking', [['B_01.02', 'c0060']], { type: 'lei', note: 'With no direct parent, repeat the entity\'s own LEI (ESAs FAQ 58).' }),
  F('assets_currency', 'entity', 'Currency of total assets', [['B_01.02', 'c0100']], { need: (v) => v.total_assets !== '' && v.total_assets !== undefined }),
  F('total_assets', 'entity', 'Value of total assets', [['B_01.02', 'c0110']], { need: (v) => !['eba_CT:x317', 'eba_CT:x318'].includes(v.scope_type), rule: 'v8804_m' }),
  F('consolidation', 'entity', 'Register level', [], { type: 'enum', options: [['IND', 'Individual entity'], ['CON', 'Consolidated or sub-consolidated']], note: 'IND or CON in the package name, as the EBA plain-csv guide sets out.' }),
  // B_99.01: how the entity defines the options it uses (optional)
  ...T['B_99.01'].map((c) => F(`def_${c.col}`, 'entity', `Definition: ${c.name}`, [['B_99.01', c.col]], { need: 'optional', type: 'text' })),

  // Functions (B_06.01)
  F('fn_id', 'function', 'Function identifier', [['B_06.01', 'c0010']], { note: 'Your own short code, such as F-PAY. Every service row names one.' }),
  F('fn_activity', 'function', 'Licensed activity', [['B_06.01', 'c0020']]),
  F('fn_name', 'function', 'Function name', [['B_06.01', 'c0030']]),
  F('fn_critical', 'function', 'Critical or important?', [['B_06.01', 'c0050']]),
  F('fn_reasons', 'function', 'Reasons for criticality or importance', [['B_06.01', 'c0060']], { need: 'optional' }),
  F('fn_assessed', 'function', 'Date of the last criticality assessment', [['B_06.01', 'c0070']]),
  F('fn_rto', 'function', 'Recovery time objective (hours)', [['B_06.01', 'c0080']]),
  F('fn_rpo', 'function', 'Recovery point objective (hours)', [['B_06.01', 'c0090']]),
  F('fn_impact', 'function', 'Impact of discontinuing the function', [['B_06.01', 'c0100']]),

  // A provider's service: one per third-party API the check found (B_02.01, B_02.02, B_03.x, B_04.01, B_05.x, B_07.01)
  F('include', 'provider', 'In the register', [], { type: 'bool', need: 'optional', note: 'Leave on for a paid or contracted ICT service. Turn off for a free public service the entity has no arrangement with.' }),
  F('contract_ref', 'provider', 'Contract reference number', [['B_02.01', 'c0010'], ['B_02.02', 'c0010']], { note: 'Your internal reference for the contract with this provider; the same number in every template.' }),
  F('contract_type', 'provider', 'Type of contractual arrangement', [['B_02.01', 'c0020']]),
  F('overarching_ref', 'provider', 'Overarching arrangement reference', [['B_02.01', 'c0030']], { need: (v) => v.contract_type === 'eba_CO:x3', rule: 'v8805_m' }),
  F('currency', 'provider', 'Currency of the annual cost', [['B_02.01', 'c0040']]),
  F('annual_cost', 'provider', 'Annual expense or estimated cost', [['B_02.01', 'c0050']], { note: 'In units, not thousands. Also summed per provider into B_05.01.' }),
  F('provider_code', 'provider', 'Provider identification code', [['B_05.01', 'c0010'], ['B_02.02', 'c0030']], { note: 'The provider\'s LEI where it has one; else its EUID or a national registration or VAT number.' }),
  F('code_type', 'provider', 'Type of that code', [['B_05.01', 'c0020'], ['B_02.02', 'c0040']]),
  F('extra_code', 'provider', 'Additional identification code', [['B_05.01', 'c0030']], { need: 'optional' }),
  F('extra_code_type', 'provider', 'Type of the additional code', [['B_05.01', 'c0040']], { need: (v) => Boolean(v.extra_code) }),
  F('legal_name', 'provider', 'Legal name of the provider', [['B_05.01', 'c0050']], { note: 'We fill the name the code calls it by; put the legal name from the contract or invoice.' }),
  F('latin_name', 'provider', 'Name in Latin alphabet', [['B_05.01', 'c0060']]),
  F('person_type', 'provider', 'Type of person', [['B_05.01', 'c0070']]),
  F('hq_country', 'provider', 'Country of the provider\'s headquarters', [['B_05.01', 'c0080']]),
  F('parent_code', 'provider', 'Code of the provider\'s ultimate parent', [['B_05.01', 'c0110']], { note: 'If the provider is not part of a group, repeat its own code (ITS B_05.01.0110). Left empty, we repeat it.' }),
  F('parent_code_type', 'provider', 'Type of the parent\'s code', [['B_05.01', 'c0120']], { need: 'optional' }),
  F('function_id', 'provider', 'Function it supports', [['B_02.02', 'c0050']], { type: 'text', note: 'One of the function identifiers above.' }),
  F('service_type', 'provider', 'Type of ICT service', [['B_02.02', 'c0060']]),
  F('start_date', 'provider', 'Start date of the contract', [['B_02.02', 'c0070']]),
  F('end_date', 'provider', 'End date of the contract', [['B_02.02', 'c0080']], { note: 'Indefinite: 9999-12-31 (ITS B_02.02.0080).' }),
  F('termination_reason', 'provider', 'Reason the contract ended', [['B_02.02', 'c0090']], { need: (v, x) => Boolean(v.end_date && x.refDate && v.end_date !== OPEN_END && v.end_date <= x.refDate) }),
  F('notice_entity', 'provider', 'Notice period for the entity (days)', [['B_02.02', 'c0100']], { need: 'critical' }),
  F('notice_provider', 'provider', 'Notice period for the provider (days)', [['B_02.02', 'c0110']], { need: 'critical' }),
  F('governing_law', 'provider', 'Country of the governing law', [['B_02.02', 'c0120']], { need: 'critical' }),
  F('provision_country', 'provider', 'Country where the service is provided', [['B_02.02', 'c0130']], { need: 'critical', note: 'Not supporting a critical function: "Not applicable" (ESAs FAQ 59); we fill that then.' }),
  F('stores_data', 'provider', 'Does the provider store data?', [['B_02.02', 'c0140']], { need: 'critical' }),
  F('data_location', 'provider', 'Location of the data at rest', [['B_02.02', 'c0150']], { need: (v) => v.stores_data === YES }),
  F('processing_location', 'provider', 'Location where data is processed', [['B_02.02', 'c0160']], { need: 'critical' }),
  F('sensitivity', 'provider', 'Sensitiveness of the data stored', [['B_02.02', 'c0170']], { need: (v, x) => v.stores_data === YES && x.critical }),
  F('reliance', 'provider', 'Level of reliance on the service', [['B_02.02', 'c0180']], { need: 'critical' }),
  F('substitutability', 'provider', 'Substitutability of the provider', [['B_07.01', 'c0050']]),
  F('subst_reason', 'provider', 'Why not (easily) substitutable', [['B_07.01', 'c0060']], { need: (v) => ['eba_ZZ:x959', 'eba_ZZ:x960'].includes(v.substitutability), rule: 'v8825_m' }),
  F('last_audit', 'provider', 'Date of the last audit of the provider', [['B_07.01', 'c0070']]),
  F('exit_plan', 'provider', 'Does an exit plan exist?', [['B_07.01', 'c0080']], { note: 'The pack drafts an exit plan for critical items. Answer Yes only once yours is adopted (DORA Art. 28(8)).' }),
  F('reintegration', 'provider', 'Possibility of bringing the service in-house', [['B_07.01', 'c0090']]),
  F('discontinue_impact', 'provider', 'Impact of discontinuing the service', [['B_07.01', 'c0100']]),
  F('alternatives', 'provider', 'Alternative providers identified?', [['B_07.01', 'c0110']]),
  F('alternatives_named', 'provider', 'Alternative providers (names)', [['B_07.01', 'c0120']], { need: 'optional' }),
  // The exit plan (DORA Art. 28(8)): not register columns, kept with the provider and printed in the pack
  F('exit_owner', 'plan', 'Exit plan owner', [], { type: 'text', need: 'optional' }),
  F('exit_last_tested', 'plan', 'Exit plan last tested on', [], { type: 'date', need: 'optional', note: 'Art. 28(8): exit plans are to be sufficiently tested and reviewed periodically.' }),
  F('exit_every_months', 'plan', 'Test it every (months)', [], { type: 'int', need: 'optional', note: 'Default 12. The pack adds a calendar reminder for the next test.' }),

  // The product, for the Cyber Resilience Act file
  F('product_name', 'product', 'Product name', [], { type: 'text', need: 'optional' }),
  F('product_version', 'product', 'Product version', [], { type: 'text', need: 'optional' }),
  F('manufacturer', 'product', 'Manufacturer (legal name)', [], { type: 'text', need: 'optional' }),
  F('main_establishment', 'product', 'Member State of main establishment', [], { type: 'country', list: 'GA:GA5_4', need: 'optional', note: 'Its CSIRT is the coordinator that receives the notifications (CRA Art. 14(7)).' }),
  F('placed_on_market', 'product', 'First placed on the market', [], { type: 'date', need: 'optional' }),
  F('support_end', 'product', 'End of the support period', [], { type: 'date', need: 'optional', note: 'At least month and year must be stated to buyers (CRA Art. 13(19)); at least 5 years unless the product is expected to be used for less (Art. 13(8)).' }),
  F('support_reason', 'product', 'Why the support period was chosen', [], { type: 'text', need: 'optional' }),
  F('security_contact', 'product', 'Single point of contact for vulnerabilities', [], { type: 'text', need: 'optional' }),
];
export const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
for (const f of FIELDS) {
  const c = f.at[0] ? colOf(...f.at[0]) : null;
  f.type = f.type || c?.type || 'text';
  if (f.type === 'lei' && c && c.type === 'text') f.type = 'lei';
  f.list = f.list || c?.list || null;
  f.its = f.at.map(([t, col]) => colOf(t, col)?.its).filter(Boolean);
  f.help = c?.help || '';
  f.rule_text = c?.rule || '';
}
export const optionsOf = (f) => f.options || LISTS[f.list] || null;

// ---------- values ----------
const s = (v) => (v === undefined || v === null ? '' : String(v).trim());
export function leiCheck(lei) {   // ISO 17442: ISO 7064 MOD 97-10 over the 20 characters, letters as 10..35
  if (!/^[A-Z0-9]{18}[0-9]{2}$/.test(lei)) return false;
  let r = 0;
  for (const ch of lei) {
    const d = /[0-9]/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const x of d) r = (r * 10 + Number(x)) % 97;
  }
  return r === 1;
}
export function isDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export function badValue(type, list, v) {
  if (v === '') return null;
  if (type === 'lei') return /^[A-Z0-9]{18}[0-9]{2}$/.test(v) ? (leiCheck(v) ? null : 'its check digits do not match (ISO 17442)') : 'an LEI is 18 letters or digits and 2 check digits';
  if (type === 'date') return isDate(v) ? null : 'use a date written yyyy-mm-dd';
  if (type === 'money') return /^\d+(\.\d+)?$/.test(v) ? null : 'a number of units, 0 or more, without thousands separators';
  if (type === 'int') return /^\d+$/.test(v) ? null : 'a whole number, 0 or more';
  if (type === 'bool') return null;
  if (list || type === 'enum' || type === 'country' || type === 'currency') {
    const ok = list ? codes(list) : null;
    return !ok || ok.has(v) ? null : 'not one of the options in the official list';
  }
  return v.length > 255 ? 'at most 255 characters' : null;
}

// Clean what the browser sends: only known keys, strings at most 500 characters, at most 200 providers and 100 functions.
export function cleanCompany(raw) {
  const pick = (o, scope) => {
    const out = {};
    for (const f of FIELDS) if (f.scope === scope || (scope === 'provider' && f.scope === 'plan')) {
      const v = o?.[f.key];
      if (f.type === 'bool') { if (typeof v === 'boolean') out[f.key] = v; continue; }
      if (v !== undefined && v !== null && s(v) !== '') out[f.key] = s(v).replace(/[\u0000-\u001f]/g, ' ').slice(0, 500);
    }
    return out;
  };
  const r = raw && typeof raw === 'object' ? raw : {};
  const providers = {};
  for (const [k, v] of Object.entries(r.providers || {}).slice(0, 200)) if (/^[\w:@./+=~-]{1,300}$/.test(k)) providers[k] = pick(v, 'provider');
  return {
    entity: pick(r.entity, 'entity'),
    functions: (Array.isArray(r.functions) ? r.functions : []).slice(0, 100).map((x) => pick(x, 'function')).filter((x) => Object.keys(x).length),
    providers,
    product: pick(r.product, 'product'),
  };
}

// The services the check found that go to the register: the third-party APIs in the code (kind api). Packages and
// runtimes are open-source software without a contract and stay out; the company can turn any API off.
export function providerItems(result) {
  return (result?.items || []).filter((i) => i.kind === 'api' || (i.kind === 'tool' && i.hand));   // row 6256: tools the company listed by hand (paid tools, hosting, databases)
}

// ---------- the register ----------
// projects: [{ project, result, company, saved: { created_at, updated_at } }]; several projects share the entity of the first.
// -> { refDate, entity, providers: [{ key, item, project, v, critical }], functions, tables: { tpl: [ { cells: { col: { v, by } }, ref } ] } }
export function buildRegister(projects, { today = '1970-01-01', apiOptions = {} } = {}) {
  const first = projects[0] || {};
  const entity = { ...(first.company?.entity || {}) };
  const refDate = s(entity.ref_date);
  const functions = [];
  const fnSeen = new Set();
  for (const p of projects) for (const fn of p.company?.functions || []) {
    const id = s(fn.fn_id);
    if (id && fnSeen.has(id)) continue;
    if (id) fnSeen.add(id);
    functions.push(fn);
  }
  const fnById = new Map(functions.map((fn) => [s(fn.fn_id), fn]));
  const providers = [];
  for (const p of projects) {
    for (const item of providerItems(p.result)) {
      const v = { ...(p.company?.providers?.[item.key] || {}) };
      if (v.include === false) continue;
      const fn = fnById.get(s(v.function_id));
      providers.push({ key: item.key, item, project: p.project, v, critical: fn ? fn.fn_critical === YES : null, alternatives: (apiOptions[String(item.key).replace(/^api:/, '')] || []).map((o) => o.name) });
    }
  }
  const tables = Object.fromEntries(TEMPLATES.map((t) => [t, []]));
  const lei = s(entity.lei);
  const cell = (v, by) => ({ v: s(v), by: s(v) === '' ? 'you' : by });
  const you = (v) => cell(v, 'you');
  const row = (tpl, cells, ref) => { tables[tpl].push({ cells, ref }); };

  // B_01.01 and B_01.02: the entity
  row('B_01.01', { c0010: you(lei), c0020: you(entity.name), c0030: you(entity.country), c0040: you(entity.type), c0050: you(entity.authority), c0060: you(refDate) }, 'entity');
  row('B_01.02', {
    c0010: you(lei), c0020: you(entity.name), c0030: you(entity.country), c0040: you(entity.scope_type), c0050: you(entity.hierarchy),
    c0060: you(entity.parent_lei),
    c0070: cell(first.saved?.updated_at ? String(first.saved.updated_at).slice(0, 10) : '', 'us'),
    c0080: cell(first.saved?.created_at ? String(first.saved.created_at).slice(0, 10) : '', 'us'),
    c0090: cell(OPEN_END, 'default'),
    c0100: you(entity.assets_currency), c0110: you(entity.total_assets),
  }, 'entity');
  // B_06.01: functions
  for (const fn of functions) row('B_06.01', { c0010: you(fn.fn_id), c0020: you(fn.fn_activity), c0030: you(fn.fn_name), c0040: you(lei), c0050: you(fn.fn_critical), c0060: you(fn.fn_reasons), c0070: you(fn.fn_assessed), c0080: you(fn.fn_rto), c0090: you(fn.fn_rpo), c0100: you(fn.fn_impact) }, `function ${s(fn.fn_id) || '(no id)'}`);
  // per provider service
  const once = new Set();
  const costByProvider = new Map();
  for (const pr of providers) {
    const v = pr.v;
    const ref = s(v.contract_ref);
    const code = s(v.provider_code);
    const type = s(v.code_type);
    const service = s(v.service_type);
    const label = pr.item.name;
    const notCritical = pr.critical === false;
    const dedupe = (k) => { if (once.has(k)) return false; once.add(k); return true; };
    if (dedupe(`B_02.01|${ref || pr.key}`)) row('B_02.01', { c0010: you(ref), c0020: you(v.contract_type), c0030: you(v.overarching_ref), c0040: you(v.currency), c0050: you(v.annual_cost) }, label);
    row('B_02.02', {
      c0010: you(ref), c0020: you(lei), c0030: you(code), c0040: you(type), c0050: you(v.function_id), c0060: you(service),
      c0070: you(v.start_date), c0080: you(v.end_date), c0090: you(v.termination_reason), c0100: you(v.notice_entity), c0110: you(v.notice_provider),
      c0120: you(v.governing_law),
      c0130: s(v.provision_country) ? you(v.provision_country) : notCritical ? cell('eba_GA:qx2007', 'default') : you(''),
      c0140: you(v.stores_data),
      c0150: s(v.data_location) ? you(v.data_location) : (notCritical || v.stores_data === NO) ? cell('eba_GA:qx2007', 'default') : you(''),
      c0160: s(v.processing_location) ? you(v.processing_location) : notCritical ? cell('eba_GA:qx2007', 'default') : you(''),
      c0170: you(v.sensitivity), c0180: you(v.reliance),
    }, label);
    if (dedupe(`B_03.01|${ref}|${lei}`)) row('B_03.01', { c0010: you(ref), c0020: you(lei), c0030: cell('true', 'default') }, label);
    if (dedupe(`B_03.02|${ref}|${code}`)) row('B_03.02', { c0010: you(ref), c0020: you(code), c0030: you(type) }, label);
    if (dedupe(`B_04.01|${ref}|${lei}`)) row('B_04.01', { c0010: you(ref), c0020: you(lei), c0030: cell('eba_ZZ:x839', 'default'), c0040: cell(NOT_APPLICABLE, 'default') }, label);
    // Rank 1 (the direct provider): the recipient code repeats the provider's own (ESAs FAQ 65)
    if (dedupe(`B_05.02|${ref}|${service}|${code}`)) row('B_05.02', { c0010: you(ref), c0020: you(service), c0030: you(code), c0040: you(type), c0050: cell('1', 'default'), c0060: s(code) ? cell(code, 'default') : you(''), c0070: s(type) ? cell(type, 'default') : you('') }, label);
    const alt = s(v.alternatives_named) || pr.alternatives.join('; ');
    if (dedupe(`B_07.01|${ref}|${code}|${service}`)) row('B_07.01', {
      c0010: you(ref), c0020: you(code), c0030: you(type), c0040: you(service), c0050: you(v.substitutability), c0060: you(v.subst_reason), c0070: you(v.last_audit),
      c0080: you(v.exit_plan), c0090: you(v.reintegration), c0100: you(v.discontinue_impact),
      c0110: s(v.alternatives) ? you(v.alternatives) : pr.alternatives.length ? cell(YES, 'us') : you(''),
      c0120: s(v.alternatives_named) ? you(alt) : cell(alt, 'us'),
    }, label);
    if (code) {
      const c = costByProvider.get(code) || { total: 0, any: false, v, label, currency: s(v.currency) };
      if (s(v.annual_cost) && /^\d+(\.\d+)?$/.test(s(v.annual_cost))) { c.total += Number(v.annual_cost); c.any = true; }
      costByProvider.set(code, c);
    } else if (dedupe(`B_05.01|${pr.key}`)) {
      costByProvider.set(`?${pr.key}`, { total: Number(v.annual_cost) || 0, any: Boolean(s(v.annual_cost)), v, label, currency: s(v.currency) });
    }
  }
  // B_05.01: one row per provider code; the name the code uses is our suggestion until the legal name is put in
  for (const [code, c] of costByProvider) {
    const v = c.v;
    const own = code.startsWith('?') ? '' : code;
    row('B_05.01', {
      c0010: you(own), c0020: you(v.code_type), c0030: you(v.extra_code), c0040: you(v.extra_code_type),
      c0050: s(v.legal_name) ? you(v.legal_name) : cell(c.label, 'us'),
      c0060: s(v.latin_name) ? you(v.latin_name) : s(v.legal_name) ? cell(v.legal_name, 'default') : cell(c.label, 'us'),
      c0070: you(v.person_type), c0080: you(v.hq_country),
      c0090: c.any ? you(c.currency) : you(''), c0100: c.any ? cell(String(Math.round(c.total * 100) / 100), 'us') : you(''),
      c0110: s(v.parent_code) ? you(v.parent_code) : own ? cell(own, 'default') : you(''),
      c0120: s(v.parent_code_type) ? you(v.parent_code_type) : s(v.code_type) ? cell(v.code_type, 'default') : you(''),
    }, c.label);
  }
  // B_99.01: the entity's own definitions, one row when any is given
  const defs = T['B_99.01'].map((c) => [c.col, s(entity[`def_${c.col}`])]);
  if (defs.some(([, x]) => x)) row('B_99.01', Object.fromEntries(defs.map(([c, x]) => [c, you(x)])), 'definitions');
  return { schema: REGISTER_SCHEMA, refDate, entity, functions, providers, tables, today };
}

// ---------- the check ----------
const MANDATORY = {   // the ITS "Mandatory" columns plus the existence rules of the EBA rule set that are active
  'B_01.01': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0060'],
  'B_01.02': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0060', 'c0070', 'c0080', 'c0090'],
  'B_02.01': ['c0010', 'c0020', 'c0040', 'c0050'],
  'B_02.02': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0060', 'c0070', 'c0080', 'c0130', 'c0150', 'c0160'],
  'B_03.01': ['c0010', 'c0020'],
  'B_03.02': ['c0010', 'c0020', 'c0030'],
  'B_04.01': ['c0010', 'c0020', 'c0030', 'c0040'],
  'B_05.01': ['c0010', 'c0020', 'c0050', 'c0060', 'c0070', 'c0080', 'c0110'],
  'B_05.02': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0060', 'c0070'],
  'B_06.01': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0070', 'c0080', 'c0090', 'c0100'],
  'B_07.01': ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0070', 'c0080', 'c0090', 'c0100', 'c0110'],
};
// The EBA existence rules (active in the DORA 4.0 rule set) and the columns each one covers
const EXISTENCE = {
  e23677_e: ['B_01.01', ['c0010', 'c0020', 'c0030', 'c0040', 'c0050', 'c0060']],
  e23676_e: ['B_01.02', ['c0020', 'c0030', 'c0040', 'c0050', 'c0060', 'c0070', 'c0080', 'c0090']],
  e23792_e: ['B_02.01', ['c0020', 'c0040', 'c0050']],
  e23680_e: ['B_02.02', ['c0040', 'c0050', 'c0060', 'c0070', 'c0080']],
  e23683_e: ['B_04.01', ['c0030']],
  e23674_e: ['B_05.01', ['c0020', 'c0050', 'c0060', 'c0070', 'c0080', 'c0110']],
  e23682_e: ['B_06.01', ['c0020', 'c0030', 'c0050', 'c0070', 'c0080', 'c0090', 'c0100']],
};
const ruleFor = (tpl, col) => Object.entries(EXISTENCE).find(([, [t, cols]]) => t === tpl && cols.includes(col))?.[0] || '';
const isKey = (tpl, col) => Boolean(colOf(tpl, col)?.key);
const fieldFor = (tpl, col) => FIELDS.find((f) => f.at.some(([t, c]) => t === tpl && c === col)) || null;
const SCOPE_OF = { 'B_01.01': 'entity', 'B_01.02': 'entity', 'B_99.01': 'entity', 'B_06.01': 'function' };

/** -> [{ level: 'missing'|'invalid', template, its, col, field, scope, where, message, rule }] in template order */
export function checkRegister(reg) {
  const out = [];
  const add = (level, tpl, col, where, message, rule = '') => {
    const c = colOf(tpl, col);
    const f = fieldFor(tpl, col);
    out.push({ level, template: tpl, its: c?.its || `${tpl}.${col.slice(1)}`, col, field: f?.key || null, label: f?.label || c?.itsName || c?.name || col, scope: f?.scope || SCOPE_OF[tpl] || 'provider', where, message, rule });
  };
  const x = { refDate: reg.refDate };
  // values: types and lists, every cell
  for (const tpl of TEMPLATES) for (const r of reg.tables[tpl]) for (const [col, cl] of Object.entries(r.cells)) {
    const c = colOf(tpl, col);
    if (!c || c.type === 'true' || cl.v === '' || cl.v === NOT_APPLICABLE) continue;
    const f = fieldFor(tpl, col);
    const type = f?.type === 'lei' || c.type === 'lei' ? 'lei' : c.type;
    const bad = badValue(type, c.list, cl.v);
    if (bad) add('invalid', tpl, col, r.ref, `${cl.v.slice(0, 60)}: ${bad}`, type === 'lei' && tpl === 'B_01.02' && col === 'c0060' ? 'v8826_m' : '');
  }
  // mandatory columns
  for (const [tpl, cols] of Object.entries(MANDATORY)) for (const r of reg.tables[tpl]) for (const col of cols) {
    if ((!r.cells[col] || r.cells[col].v === '') && tpl === 'B_01.02' && (col === 'c0070' || col === 'c0080')) { add('missing', tpl, col, r.ref, 'filled with the date you save these fields', ruleFor(tpl, col)); continue; }
    if (!r.cells[col] || r.cells[col].v === '') add('missing', tpl, col, r.ref, isKey(tpl, col) ? 'mandatory (a key column: the EBA data model does not accept it empty)' : 'mandatory', ruleFor(tpl, col));
  }
  if (!reg.tables['B_06.01'].length) add('missing', 'B_06.01', 'c0010', 'functions', 'list at least one function: every service row names the function it supports');
  // conditional columns
  const ent = reg.entity;
  for (const f of FIELDS) if (typeof f.need === 'function' && f.scope === 'entity' && f.need(ent, x) && !s(ent[f.key])) add('missing', f.at[0][0], f.at[0][1], 'entity', 'mandatory here', f.rule || '');
  for (const pr of reg.providers) {
    const xx = { ...x, critical: pr.critical === true };
    for (const f of FIELDS) {
      if (f.scope !== 'provider' || !f.at.length) continue;
      const [tpl, col] = f.at[0];
      if (MANDATORY[tpl]?.includes(col)) continue;   // already checked on the rows
      const need = f.need === 'critical' ? pr.critical === true : typeof f.need === 'function' ? f.need(pr.v, xx) : false;
      if (need && !s(pr.v[f.key])) add('missing', tpl, col, pr.item.name, f.need === 'critical' ? 'mandatory because the function it supports is critical or important' : 'mandatory here', f.rule || '');
    }
    if (pr.critical === null && s(pr.v.function_id)) add('invalid', 'B_02.02', 'c0050', pr.item.name, `${s(pr.v.function_id)} is not one of the function identifiers in B_06.01`);
  }
  for (const fn of reg.functions) for (const f of FIELDS) if (f.scope === 'function' && typeof f.need === 'function' && f.need(fn, x) && !s(fn[f.key])) add('missing', f.at[0][0], f.at[0][1], `function ${s(fn.fn_id)}`, 'mandatory here', f.rule || '');
  // EBA rules that compare columns
  for (const r of reg.tables['B_02.02']) {
    const st = r.cells.c0070.v;
    const en = r.cells.c0080.v;
    if (isDate(st) && isDate(en) && en < st) add('invalid', 'B_02.02', 'c0080', r.ref, `ends ${en}, before it starts (${st})`);
  }
  for (const r of reg.tables['B_05.01']) {
    if (r.cells.c0020.v === 'eba_qCO:qx2000' && r.cells.c0010.v && !/^[A-Z0-9]{18}[0-9]{2}$/.test(r.cells.c0010.v)) add('invalid', 'B_05.01', 'c0010', r.ref, 'the code type is LEI but the code is not an LEI');
    if (r.cells.c0070.v === 'eba_CT:x212' && r.cells.c0020.v && !['eba_qCO:qx2000', 'eba_qCO:qx2002'].includes(r.cells.c0020.v)) add('invalid', 'B_05.01', 'c0020', r.ref, 'a legal person is identified by its LEI or EUID (ITS B_05.01.0020)');
  }
  // keys: unique in each template, as the EBA data model sets them
  const KEYS = Object.fromEntries(TEMPLATES.map((t) => [t, T[t].filter((c) => c.key).map((c) => c.col)]));
  for (const tpl of TEMPLATES) {
    if (!KEYS[tpl].length) continue;
    const seen = new Map();
    for (const r of reg.tables[tpl]) {
      const k = KEYS[tpl].map((c) => r.cells[c]?.v || '').join('|');
      if (KEYS[tpl].some((c) => !(r.cells[c]?.v))) continue;   // reported as missing above
      if (seen.has(k)) add('invalid', tpl, KEYS[tpl][0], r.ref, `the same key as ${seen.get(k)}: rows must differ in ${KEYS[tpl].join(', ')}`, '');
      else seen.set(k, r.ref);
    }
  }
  // the same contract reference must carry the same contract values
  const byRef = new Map();
  for (const pr of reg.providers) {
    const ref = s(pr.v.contract_ref);
    if (!ref) continue;
    const sig = ['contract_type', 'currency', 'annual_cost'].map((k) => s(pr.v[k])).join('|');
    if (byRef.has(ref) && byRef.get(ref).sig !== sig) add('invalid', 'B_02.01', 'c0010', pr.item.name, `contract ${ref} is also used for ${byRef.get(ref).name} with a different type, currency or cost`);
    else if (!byRef.has(ref)) byRef.set(ref, { sig, name: pr.item.name });
  }
  // links between templates (the EBA data model's foreign keys)
  const fnIds = new Set(reg.tables['B_06.01'].map((r) => r.cells.c0010.v));
  const leis = new Set(reg.tables['B_01.02'].map((r) => r.cells.c0010.v));
  for (const r of reg.tables['B_02.02']) if (r.cells.c0020.v && !leis.has(r.cells.c0020.v)) add('invalid', 'B_02.02', 'c0020', r.ref, 'this LEI is not in B_01.02');
  for (const r of reg.tables['B_06.01']) if (r.cells.c0040.v && !leis.has(r.cells.c0040.v)) add('invalid', 'B_06.01', 'c0040', r.ref, 'this LEI is not in B_01.02');
  if (fnIds.size) for (const pr of reg.providers) if (s(pr.v.function_id) && !fnIds.has(s(pr.v.function_id)) && pr.critical !== null) add('invalid', 'B_02.02', 'c0050', pr.item.name, 'function not in B_06.01');
  const order = new Map(TEMPLATES.map((t, i) => [t, i]));
  return out.sort((a, b) => order.get(a.template) - order.get(b.template) || a.col.localeCompare(b.col));
}

export function checkSummary(problems) {
  const missing = problems.filter((p) => p.level === 'missing').length;
  const invalid = problems.filter((p) => p.level === 'invalid').length;
  return { missing, invalid, ready: missing + invalid === 0, text: missing + invalid === 0 ? 'Our checks found nothing missing or invalid. The authority runs its own checks (LEI against GLEIF, and more) on receipt.' : `${missing} field${missing === 1 ? '' : 's'} still to fill, ${invalid} value${invalid === 1 ? '' : 's'} to correct.` };
}

// ---------- plain-csv package ----------
const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** -> { name (without .zip), files: [{ name, data }], zip } */
export function doraCsvPackage(reg, { generatedAt }) {
  const lei = s(reg.entity.lei) || 'LEI_MISSING_00000000';
  const country = (s(reg.entity.country).match(/^eba_GA:([A-Z]{2})$/) || [])[1] || 'XX';
  const level = s(reg.entity.consolidation) === 'CON' ? 'CON' : 'IND';
  const ref = isDate(reg.refDate) ? reg.refDate : '0000-00-00';
  const d = new Date(generatedAt);
  const stamp = d.toISOString().replace(/[-:TZ.]/g, '').slice(0, 17);
  const name = `${lei}.${level}_${country}_DORA010100_DORA_${ref}_${stamp}`;
  const files = [
    { name: `${name}/META-INF/reportPackage.json`, data: '{"documentInfo":{"documentType":"https://xbrl.org/report-package/2023"}}' },
    { name: `${name}/reports/report.json`, data: `{"documentInfo":{"documentType":"https://xbrl.org/2021/xbrl-csv","extends":["${DORA_DPM.entry}"]}}` },
    { name: `${name}/reports/parameters.csv`, data: `name,value\r\nentityID,rs:${lei}.${level}\r\nrefPeriod,${ref}\r\nbaseCurrency,iso4217:EUR\r\ndecimalsInteger,0\r\ndecimalsMonetary,-3\r\n` },
    { name: `${name}/reports/FilingIndicators.csv`, data: `templateID,reported\r\n${TEMPLATES.map((t) => `${t},true`).join('\r\n')}\r\n` },
  ];
  for (const tpl of TEMPLATES) {
    const cols = T[tpl].map((c) => c.col);
    const lines = [cols.join(',')];
    for (const r of reg.tables[tpl]) lines.push(cols.map((c) => csvCell(r.cells[c]?.v || '')).join(','));
    files.push({ name: `${name}/reports/${tpl.toLowerCase()}.csv`, data: `${lines.join('\r\n')}\r\n` });
  }
  return { name, files, zip: zipStore(files, generatedAt) };
}

// ---------- Excel workbook ----------
const BY_STYLE = { us: STYLE.us, default: STYLE.us, you: STYLE.you };

export function doraWorkbook(reg, problems, { generatedAt, projectNames = [] }) {
  const sum = checkSummary(problems);
  const sheets = [];
  const listNames = [...new Set(TEMPLATES.flatMap((t) => T[t].map((c) => c.list).filter(Boolean)))];
  const listCol = new Map(listNames.map((n, i) => [n, i]));
  const maxList = Math.max(...listNames.map((n) => LISTS[n].length));
  sheets.push({
    name: 'Read me', widths: [110],
    rows: [
      [{ v: 'Register of information (DORA Art. 28(3)), templates of Implementing Regulation (EU) 2024/2956', s: STYLE.title }],
      [`Made by Scriptsold on ${String(generatedAt).slice(0, 10)} from: ${projectNames.join(', ') || 'one project'}. Reference date: ${reg.refDate || 'not set yet'}.`],
      [`Check: ${sum.text}`],
      ['Green cells: filled from your code, the check, the dates this account saved, or a value the rules prescribe (9999-12-31, Not Applicable, rank 1). Yellow cells: only your company knows them; fill them in Scriptsold so they are saved for next time.'],
      ['Each template sheet has: row 1 the template, row 2 the ITS field codes, row 3 the plain-csv column codes, row 4 the field names, row 5 the ITS help text, data from row 6. Closed lists use the EBA codes (eba_...); the Lists sheet gives each code\'s meaning.'],
      ['The same data, as the plain-csv package supervisors take, is in the dora folder of the pack (DORA010100, EBA reporting framework 4.0).'],
      ['This is evidence that helps you keep your register. It is not a statement that the register is complete, correct or compliant, and Scriptsold does not send it to anyone.'],
      ['Sources: https://eur-lex.europa.eu/eli/reg_impl/2024/2956/oj ; https://eur-lex.europa.eu/eli/reg/2022/2554/oj ; https://www.eba.europa.eu/risk-and-data-analysis/reporting-frameworks/reporting-framework-40'],
    ],
  });
  for (const tpl of TEMPLATES) {
    const cols = T[tpl];
    const rows = [
      [{ v: `${tpl} ${DORA_DPM.titles[tpl] || ''}`, s: STYLE.title }],
      cols.map((c) => ({ v: c.its || '(link column)', s: STYLE.help })),
      cols.map((c) => ({ v: c.col, s: STYLE.help })),
      cols.map((c) => ({ v: c.itsName || c.name, s: STYLE.head })),
      cols.map((c) => ({ v: [c.rule, c.help].filter(Boolean).join('. ').slice(0, 400), s: STYLE.help })),
    ];
    for (const r of reg.tables[tpl]) rows.push(cols.map((c) => { const cl = r.cells[c.col] || { v: '', by: 'you' }; return { v: cl.v, s: BY_STYLE[cl.by] }; }));
    const end = Math.max(rows.length + 50, 60);
    sheets.push({
      name: tpl, rows, freeze: 5, widths: cols.map((c) => (c.type === 'text' ? 28 : 18)),
      lists: cols.map((c, i) => (c.list ? { col: i, from: 6, to: end, source: `'Lists'!$${colName(listCol.get(c.list) * 2)}$3:$${colName(listCol.get(c.list) * 2)}$${LISTS[c.list].length + 2}` } : null)).filter(Boolean),
    });
  }
  const miss = [['What', 'Template', 'Field code', 'Column', 'Field', 'Where', 'Problem', 'EBA rule'].map((v) => ({ v, s: STYLE.head }))];
  for (const p of problems) miss.push([p.level, p.template, p.its, p.col, p.label, p.where, p.message, p.rule]);
  if (!problems.length) miss.push(['nothing', '', '', '', '', '', 'Our checks found nothing missing or invalid.', '']);
  sheets.push({ name: 'Still missing', rows: miss, freeze: 1, widths: [10, 10, 16, 8, 40, 28, 60, 12] });
  const lrows = [listNames.flatMap((n) => [{ v: n, s: STYLE.head }, { v: '', s: STYLE.head }]), listNames.flatMap(() => [{ v: 'Code', s: STYLE.head }, { v: 'Meaning', s: STYLE.head }])];
  for (let i = 0; i < maxList; i += 1) lrows.push(listNames.flatMap((n) => (LISTS[n][i] ? [LISTS[n][i][0], LISTS[n][i][1]] : ['', ''])));
  sheets.push({ name: 'Lists', rows: lrows, freeze: 2, widths: listNames.flatMap(() => [18, 34]) });
  return buildXlsx(sheets, { iso: generatedAt, title: 'Register of information (DORA)' });
}
