// Row 6227: the DORA register of information (Excel and the EBA plain-csv package), the check before export, the CRA
// file, the supplier evidence sheet, exit-plan test reminders, quarterly hash-chained packs, and the API around them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DORA_DPM } from '../src/lib/dora-dpm.js';
import { FIELDS, buildRegister, checkRegister, checkSummary, doraCsvPackage, doraWorkbook, leiCheck, cleanCompany, TEMPLATES } from '../src/lib/dora-register.js';
import { buildExitPack, verifyPack } from '../src/lib/exit-pack.js';
import { quarterOf, addMonths, testReminders, changesSince } from '../src/lib/compliance-pack.js';
import { projectSpdx } from '../src/lib/project-export.js';
import { handle } from '../src/worker.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/eba-dora-sample-layout.json', import.meta.url), 'utf8'));
const LEI = 'SCRIPTSOLDTEST000131';   // made up, with valid ISO 17442 check digits
const PROVIDER_LEI = 'SCRIPTSOLDTESTPRV193';

// A stored zip (method 0, as zip.js writes) read back: name -> bytes.
function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = {};
  let i = 0;
  while (dv.getUint32(i, true) === 0x04034b50) {
    assert.equal(dv.getUint16(i + 8, true), 0, 'stored, not compressed');
    const size = dv.getUint32(i + 18, true);
    const nlen = dv.getUint16(i + 26, true);
    const xlen = dv.getUint16(i + 28, true);
    const name = new TextDecoder().decode(b.subarray(i + 30, i + 30 + nlen));
    out[name] = b.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + size);
    i += 30 + nlen + xlen + size;
  }
  return out;
}
const text = (u8) => new TextDecoder().decode(u8);
const csvRows = (s) => s.trim().split('\r\n').map((l) => l.split(','));

const result = {
  checked_at: '2026-12-21T02:00:00.000Z',
  items: [
    { key: 'api:proxycurl', kind: 'api', name: 'Proxycurl API', version: '', status: 'ended', date: '2025-07-04', note: 'Shut down.', url: 'https://example.org/notice', where: 'src/a.js:3' },
    { key: 'api:payco', kind: 'api', name: 'PayCo API', version: '', status: 'ok', date: '', note: '', url: '', where: 'src/pay.js:1' },
    { key: 'pkg:npm:request@2.88.0', kind: 'package', eco: 'npm', name: 'request', version: '2.88.0', status: 'deprecated', date: '', note: 'deprecated', url: 'https://www.npmjs.com/package/request', fix: '' },
    { key: 'rt:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'scheduled', date: '2027-04-30', note: '', url: 'https://endoflife.date/nodejs', fix: 'move to nodejs 24' },
  ],
};
const project = { id: 1, name: 'demo', kind: 'repo', target: 'octo/demo' };
const fullCompany = () => ({
  entity: { lei: LEI, name: 'Demo Pay GmbH', country: 'eba_GA:DE', type: 'eba_CT:x300', scope_type: 'eba_CT:x300', authority: 'BaFin', ref_date: '2026-12-31', hierarchy: 'eba_RP:x53', parent_lei: LEI, assets_currency: 'eba_CU:EUR', total_assets: '1200000' },
  functions: [{ fn_id: 'F-PAY', fn_activity: 'eba_TA:x141', fn_name: 'Payments', fn_critical: 'eba_BT:x28', fn_reasons: 'Customer payments', fn_assessed: '2026-10-01', fn_rto: '4', fn_rpo: '1', fn_impact: 'eba_ZZ:x793' }],
  providers: {
    'api:payco': {
      contract_ref: 'C-001', contract_type: 'eba_CO:x1', currency: 'eba_CU:EUR', annual_cost: '24000', provider_code: PROVIDER_LEI, code_type: 'eba_qCO:qx2000', legal_name: 'PayCo Europe Ltd', person_type: 'eba_CT:x212', hq_country: 'eba_GA:IE',
      function_id: 'F-PAY', service_type: 'eba_TA:S19', start_date: '2024-01-01', end_date: '9999-12-31', notice_entity: '90', notice_provider: '180', governing_law: 'eba_GA:IE', provision_country: 'eba_GA:IE', stores_data: 'eba_BT:x28', data_location: 'eba_GA:IE', processing_location: 'eba_GA:IE', sensitivity: 'eba_ZZ:x791', reliance: 'eba_ZZ:x797',
      substitutability: 'eba_ZZ:x960', subst_reason: 'eba_ZZ:x964', last_audit: '2026-06-30', exit_plan: 'eba_BT:x28', reintegration: 'eba_ZZ:x966', discontinue_impact: 'eba_ZZ:x793', alternatives: 'eba_BT:x28', alternatives_named: 'OtherPay',
      exit_owner: 'CTO', exit_last_tested: '2025-11-01', exit_every_months: '12',
    },
    'api:proxycurl': { include: false },
  },
  product: { product_name: 'Demo Pay app', product_version: '3.2', manufacturer: 'Demo Pay GmbH', main_establishment: 'eba_GA:DE', placed_on_market: '2025-03-01', support_end: '2028-03-31', security_contact: 'security@example.org' },
});
const saved = { created_at: '2026-11-02T00:00:00.000Z', updated_at: '2026-12-20T00:00:00.000Z' };
const GEN = '2026-12-22T03:00:00.000Z';

test('dora data: the 15 templates of the ITS, each data column mapped to its ITS code, closed lists with EBA codes', () => {
  assert.deepEqual(TEMPLATES, ['B_01.01', 'B_01.02', 'B_01.03', 'B_02.01', 'B_02.02', 'B_02.03', 'B_03.01', 'B_03.02', 'B_03.03', 'B_04.01', 'B_05.01', 'B_05.02', 'B_06.01', 'B_07.01', 'B_99.01']);
  for (const [tpl, cols] of Object.entries(DORA_DPM.templates)) for (const c of cols) if (c.its) assert.equal(c.its.slice(0, 7), tpl);
  // the plain-csv columns of every template are exactly those of the EBA's own sample package
  for (const tpl of TEMPLATES) assert.deepEqual(DORA_DPM.templates[tpl].map((c) => c.col).sort(), [...SAMPLE.files[`reports/${tpl.toLowerCase()}.csv`].header].sort(), tpl);
  assert.equal(DORA_DPM.lists['TA:TA4'].length, 19, 'ICT service types S01 to S19 (Annex III)');
  assert.deepEqual(DORA_DPM.lists['ZZ:ZZ110'].map((m) => m[0]), ['eba_ZZ:x959', 'eba_ZZ:x960', 'eba_ZZ:x961', 'eba_ZZ:x962']);
  // every field the company fills points at real template columns
  for (const f of FIELDS) for (const [t, c] of f.at) assert.ok(DORA_DPM.templates[t].some((x) => x.col === c), `${f.key} ${t} ${c}`);
});

test('dora check: LEI check digits (ISO 17442), dates, lists, conditional and key columns, EBA rule ids', () => {
  assert.equal(leiCheck(LEI), true);
  assert.equal(leiCheck(`${LEI.slice(0, 18)}00`), false);
  const empty = buildRegister([{ project, result, company: cleanCompany({}), saved: null }], { today: '2026-12-22' });
  const p0 = checkRegister(empty);
  assert.ok(p0.some((p) => p.its === 'B_01.01.0010' && p.level === 'missing'));
  assert.ok(p0.some((p) => p.template === 'B_06.01' && /at least one function/.test(p.message)));
  assert.ok(p0.some((p) => p.its === 'B_02.02.0050' && p.where === 'PayCo API'));
  assert.equal(empty.providers.length, 2, 'both APIs are in until the company turns one off');
  // complete: our check finds nothing
  const full = buildRegister([{ project, result, company: fullCompany(), saved }], { today: '2026-12-22' });
  assert.deepEqual(checkRegister(full), []);
  assert.equal(checkSummary([]).ready, true);
  assert.doesNotMatch(checkSummary([]).text, /compliant|complete/i);
  // broken values and rules
  const c = fullCompany();
  c.entity.lei = `${LEI.slice(0, 18)}00`;
  c.providers['api:payco'].start_date = '2026-02-30';
  c.providers['api:payco'].subst_reason = '';
  c.providers['api:payco'].service_type = 'eba_TA:S99';
  c.providers['api:payco'].notice_entity = '';
  c.providers['api:payco'].function_id = 'F-NONE';
  const bad = checkRegister(buildRegister([{ project, result, company: c, saved }], { today: '2026-12-22' }));
  assert.ok(bad.some((p) => p.its === 'B_01.01.0010' && /check digits/.test(p.message)));
  assert.ok(bad.some((p) => p.its === 'B_02.02.0070' && /yyyy-mm-dd/.test(p.message)));
  assert.ok(bad.some((p) => p.its === 'B_02.02.0060' && /official list/.test(p.message)));
  assert.ok(bad.some((p) => p.its === 'B_02.02.0050' && /F-NONE is not one of the function/.test(p.message)));
  const c2 = fullCompany();
  c2.providers['api:payco'].subst_reason = '';
  c2.providers['api:payco'].notice_entity = '';
  const bad2 = checkRegister(buildRegister([{ project, result, company: c2, saved }], { today: '2026-12-22' }));
  assert.deepEqual(bad2.map((p) => [p.its, p.rule || p.message.slice(0, 30)]), [['B_02.02.0100', 'mandatory because the function'], ['B_07.01.0060', 'v8825_m']]);
  // not critical: the location keys take "Not applicable" (ESAs FAQ 59), the notice periods are not asked
  const c3 = fullCompany();
  c3.functions[0].fn_critical = 'eba_BT:x29';
  for (const k of ['notice_entity', 'notice_provider', 'governing_law', 'provision_country', 'stores_data', 'data_location', 'processing_location', 'sensitivity', 'reliance']) delete c3.providers['api:payco'][k];
  const r3 = buildRegister([{ project, result, company: c3, saved }], { today: '2026-12-22' });
  assert.deepEqual(checkRegister(r3), []);
  assert.equal(r3.tables['B_02.02'][0].cells.c0130.v, 'eba_GA:qx2007');
  // two services under one contract with different costs
  const c4 = fullCompany();
  c4.providers['api:proxycurl'] = { ...c4.providers['api:payco'], annual_cost: '10' };
  const r4 = checkRegister(buildRegister([{ project, result, company: c4, saved }], { today: '2026-12-22' }));
  assert.ok(r4.some((p) => /contract C-001 is also used/.test(p.message)));
});

test('dora export: the plain-csv package has the EBA sample\'s layout, files and parameters; keys and links hold', () => {
  const reg = buildRegister([{ project, result, company: fullCompany(), saved }], { today: '2026-12-22' });
  const pkg = doraCsvPackage(reg, { generatedAt: GEN });
  assert.equal(pkg.name, `${LEI}.IND_DE_DORA010100_DORA_2026-12-31_20261222030000000`);
  const files = unzip(pkg.zip);
  const rel = Object.keys(files).map((n) => n.slice(pkg.name.length + 1)).sort();
  assert.ok(Object.keys(files).every((n) => n.startsWith(`${pkg.name}/`)), 'one top folder named like the package, as the sample');
  assert.deepEqual(rel, Object.keys(SAMPLE.files).sort());
  for (const [r, spec] of Object.entries(SAMPLE.files)) {
    const body = text(files[`${pkg.name}/${r}`]);
    assert.ok(!body.startsWith('\ufeff'), `${r}: no BOM`);
    if (spec.json) assert.deepEqual(JSON.parse(body), spec.json, r);
    else assert.deepEqual([...csvRows(body)[0]].sort(), [...spec.header].sort(), r);
  }
  const fi = csvRows(text(files[`${pkg.name}/reports/FilingIndicators.csv`]));
  assert.deepEqual(fi, [['templateID', 'reported'], ...SAMPLE.files['reports/FilingIndicators.csv'].rows]);
  const par = Object.fromEntries(csvRows(text(files[`${pkg.name}/reports/parameters.csv`])).slice(1));
  assert.deepEqual(Object.keys(par).sort(), SAMPLE.files['reports/parameters.csv'].rows.map((x) => x[0]).sort());
  assert.equal(par.entityID, `rs:${LEI}.IND`);
  assert.equal(par.refPeriod, '2026-12-31');
  // rank 1 in the supply chain repeats the provider as the recipient (ESAs FAQ 65); a non-branch says Not Applicable (FAQ 64)
  const b0502 = csvRows(text(files[`${pkg.name}/reports/b_05.02.csv`]));
  const row = Object.fromEntries(b0502[0].map((h, i) => [h, b0502[1][i]]));
  assert.equal(row.c0050, '1');
  assert.equal(row.c0060, PROVIDER_LEI);
  const b0401 = csvRows(text(files[`${pkg.name}/reports/b_04.01.csv`]));
  assert.equal(Object.fromEntries(b0401[0].map((h, i) => [h, b0401[1][i]])).c0040, 'Not Applicable');
  const b0301 = csvRows(text(files[`${pkg.name}/reports/b_03.01.csv`]));
  assert.equal(Object.fromEntries(b0301[0].map((h, i) => [h, b0301[1][i]])).c0030, 'true');
  // the company turned Proxycurl off: it is not in the register
  assert.doesNotMatch(text(files[`${pkg.name}/reports/b_05.01.csv`]), /Proxycurl/);
  // a comma inside a value is quoted
  const c = fullCompany();
  c.providers['api:payco'].legal_name = 'PayCo, Europe Ltd';
  const p2 = unzip(doraCsvPackage(buildRegister([{ project, result, company: c, saved }], { today: '2026-12-22' }), { generatedAt: GEN }).zip);
  assert.match(text(p2[`${pkg.name}/reports/b_05.01.csv`]), /"PayCo, Europe Ltd"/);
});

test('dora export: the Excel workbook has every template, the help, the still-missing sheet and dropdown lists', () => {
  const c = fullCompany();
  c.providers['api:payco'].last_audit = '';
  const reg = buildRegister([{ project, result, company: c, saved }], { today: '2026-12-22' });
  const problems = checkRegister(reg);
  const files = unzip(doraWorkbook(reg, problems, { generatedAt: GEN, projectNames: ['demo'] }));
  for (const n of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'docProps/core.xml']) assert.ok(files[n], n);
  const wb = text(files['xl/workbook.xml']);
  const names = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ['Read me', ...TEMPLATES, 'Still missing', 'Lists']);
  const s0202 = text(files[`xl/worksheets/sheet${names.indexOf('B_02.02') + 1}.xml`]);
  assert.match(s0202, /B_02\.02\.0060/);
  assert.match(s0202, /<dataValidation type="list"/);
  assert.match(s0202, /<pane ySplit="5"/);
  const miss = text(files[`xl/worksheets/sheet${names.indexOf('Still missing') + 1}.xml`]);
  assert.match(miss, /B_07\.01\.0070/);
  const readme = text(files['xl/worksheets/sheet1.xml']);
  assert.match(readme, /not a statement that the register is complete, correct or compliant/);
  // every part is well-formed enough to have one root and no raw control characters
  for (const [n, b] of Object.entries(files)) if (n.endsWith('.xml') || n.endsWith('.rels')) { const s = text(b); assert.match(s, /^<\?xml version="1\.0" encoding="UTF-8" standalone="yes"\?>\n</, n); assert.doesNotMatch(s, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/, n); }
});

test('exit pack with compliance: DORA, CRA and supplier files, chained to last quarter, nothing says compliant', async () => {
  const vulns = { checked_on: '2026-12-22', kev_loaded: true, packages: [{ eco: 'npm', name: 'request', version: '2.88.0', vulns: [{ id: 'GHSA-xxxx', cve: 'CVE-2023-28155', severity: 'medium', fixed: null, summary: 'Server-side request forgery', kev: { cve: 'CVE-2023-28155', added: '2026-01-02' } }] }] };
  const previous = { quarter: '2026-Q3', generated_at: '2026-09-30T00:00:00.000Z', pack_hash: 'ab'.repeat(32), snapshot: { items: { 'Package|request': { status: 'ok', end_date: '', version: '2.87.0' } }, missing: 30, invalid: 1, kev: 0, support_end: '' } };
  const opts = { generatedAt: GEN, apiOptions: { proxycurl: [{ name: 'FoxAPIs: Enrich person', url: 'https://foxapis.com/docs/' }] }, previousPack: previous.pack_hash, compliance: { company: fullCompany(), saved, vulns, previous } };
  const pack = await buildExitPack(project, result, opts);
  const names = pack.files.map((f) => f.name);
  assert.deepEqual(names, ['register.csv', 'register.json', 'exit-plan.pdf', 'dora/register-of-information.xlsx', `dora/${LEI}.IND_DE_DORA010100_DORA_2026-12-31_20261222030000000.zip`, 'dora/still-missing.csv', 'cra/sbom.cdx.json', 'cra/sbom.spdx.json', 'cra/support-period.csv', 'cra/exploited-vulnerabilities.csv', 'cra/reporting-checklist.txt', 'cra/early-warning-draft.txt', 'evidence/supplier-evidence.csv', 'evidence/exit-plan-tests.ics', 'evidence/changes-since-last-pack.txt', 'README.txt', 'manifest.json']);
  assert.equal(pack.quarter, '2026-Q4');
  assert.equal(pack.manifest.quarter, '2026-Q4');
  assert.equal(pack.manifest.previous_pack, previous.pack_hash);
  assert.deepEqual(await verifyPack(pack.files.filter((f) => f.name !== 'manifest.json'), pack.manifest), { ok: true, problems: [] });
  const again = await buildExitPack(project, result, opts);
  assert.equal(again.pack_hash, pack.pack_hash, 'same input, same bytes');
  const get = (n) => { const f = pack.files.find((x) => x.name === n).data; return typeof f === 'string' ? f : text(f); };
  // exit plans carry what the company saved, and the test reminder
  const plan = pack.plans.find((p) => p.item === 'PayCo API');
  assert.equal(plan.owner, 'CTO');
  assert.equal(plan.last_tested, '2025-11-01');
  assert.equal(plan.next_test, '2026-11-01');
  assert.equal(plan.test_due, true);
  assert.equal(plan.substitutability, 'Highly complex');
  assert.equal(plan.plan_exists, 'yes');
  const ics = get('evidence/exit-plan-tests.ics');
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /SUMMARY:Test exit plan EXIT-\d{3}: PayCo API/);
  assert.match(ics, /RRULE:FREQ=MONTHLY;INTERVAL=12/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270105/, 'overdue: two weeks from the pack, on a weekday');
  for (const line of ics.split('\r\n')) assert.ok(line.length <= 75, line);
  // CRA
  const spdx = JSON.parse(get('cra/sbom.spdx.json'));
  assert.equal(spdx.spdxVersion, 'SPDX-2.3');
  assert.deepEqual(spdx.packages.map((p) => p.name), ['demo', 'request', 'nodejs'], 'APIs are services, not packages in the product');
  assert.match(get('cra/exploited-vulnerabilities.csv'), /request,npm,2\.88\.0,CVE-2023-28155,GHSA-xxxx,2026-01-02/);
  const support = get('cra/support-period.csv');
  assert.match(support, /product,Demo Pay app,3\.2,2028-03-31/);
  assert.match(support, /nodejs,18,2027-04-30,.*Ends before your product's support period ends \(2028-03-31\)/);
  assert.match(support, /Shorter than 5 years from 2025-03-01/);
  const list = get('cra/reporting-checklist.txt');
  assert.match(list, /Within 24 hours of becoming aware: early warning/);
  assert.match(list, /Within 72 hours/);
  assert.match(list, /No later than 14 days after a corrective or mitigating measure is available: final report/);
  assert.match(list, /Within one month after the incident notification/);
  assert.match(list, /Member State of your main establishment in the Union \(DE\)/);
  assert.match(list, /Scriptsold does not send any notice/);
  const draft = get('cra/early-warning-draft.txt');
  assert.match(draft, /^DRAFT: not sent\./);
  assert.match(draft, /request 2\.88\.0: CVE-2023-28155/);
  // supplier evidence
  const sup = get('evidence/supplier-evidence.csv');
  assert.match(sup, /PayCo API,Outside API or service,S19,F-PAY,high,critical or important/);
  assert.match(sup, /SOC 2 CC9\.2; ISO\/IEC 27001 A\.5\.19/);
  // what changed since last quarter
  const ch = get('evidence/changes-since-last-pack.txt');
  assert.match(ch, /Previous pack: 2026-Q3/);
  assert.match(ch, /request: version 2\.87\.0 -> 2\.88\.0, status ok -> deprecated/);
  assert.match(ch, /Known exploited vulnerabilities in exact versions: 0 -> 1/);
  assert.match(get('README.txt'), /Quarter: 2026-Q4\. Register check: Our checks found nothing missing or invalid/);
  // the words: "compliant" or "comply" only ever in a "not" sentence
  for (const f of pack.files) {
    if (!/\.(txt|csv|json)$/.test(f.name) || /\.zip$/.test(f.name)) continue;
    const body = get(f.name);
    for (const m of body.matchAll(/\bcompliant\b|\bcompl(y|ies)\b/gi)) assert.match(body.slice(Math.max(0, m.index - 80), m.index), /\bnot\b|never/i, `${f.name}: ${body.slice(m.index - 40, m.index + 20)}`);
  }
  // with no previous pack: the first of the chain
  assert.match(changesSince(null, pack.snapshot, { quarter: '2026-Q4', generated_at: GEN }), /This is the first pack of the chain/);
});

test('compliance helpers: quarters, months, reminder dates', () => {
  assert.equal(quarterOf('2026-12-22T00:00:00Z'), '2026-Q4');
  assert.equal(quarterOf('2027-01-01'), '2027-Q1');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-11-01', 12), '2027-11-01');
  const ics = testReminders([{ ref: 'EXIT-001', item: 'X, Y; Z', next_test: '2027-06-01', test_every_months: 6, last_tested: '2026-12-01', owner: '' }], { generatedAt: GEN, project: 'p' });
  assert.match(ics, /DTSTART;VALUE=DATE:20270601/);
  assert.match(ics, /SUMMARY:Test exit plan EXIT-001: X\\, Y\\; Z/);
  const spdx = projectSpdx(project, result, { uuid: 'u' });
  assert.ok(spdx.packages.every((p) => /^SPDXRef-[A-Za-z0-9.-]+$/.test(p.SPDXID)));
});

// ---------- API ----------
const SITE = 'https://scriptsold.com';
function siteReq(path, { method = 'POST', body, cookie, origin = SITE } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9' };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined });
}
async function signUp(t, email = 'cfo@example.com') {
  await handle(t.ctx, siteReq('/projects/api/signin', { body: { email } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, siteReq('/projects/api/confirm', { body: { token } }));
  return c.headers.get('set-cookie').split(';')[0];
}
async function newProject(t, cookie, name) {
  const p = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'manifest', files: [`${name}/package.json`], packages: [{ eco: 'npm', name: 'left-pad', version: '1.3.0', exact: true }] }, cookie }))).json()).project;
  await t.db.prepare('UPDATE projects SET result_json = ?, checked_at = ? WHERE id = ?').bind(JSON.stringify(result), result.checked_at, p.id).run();
  return p;
}

test('compliance api: fields saved per project and reused by the next one; exports gated with the exit-plan pack', async () => {
  const t = await makeTestCtx({ start: '2026-12-22T03:00:00.000Z' });
  const cookie = await signUp(t);
  const p1 = await newProject(t, cookie, 'one');
  const g = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/compliance`, { method: 'GET', cookie }))).json();
  assert.equal(g.reused, false);
  assert.ok(g.fields.find((f) => f.key === 'lei').help.includes('ISO 17442'));
  assert.deepEqual(g.services.map((s) => s.name), ['Proxycurl API', 'PayCo API']);
  assert.ok(g.check.missing > 10);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/compliance`, { body: { company: fullCompany() }, cookie, origin: 'https://evil.example' }))).status, 403, 'same-origin only');
  const s = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/compliance`, { body: { company: { ...fullCompany(), junk: 'x', entity: { ...fullCompany().entity, evil: '<script>' } } }, cookie }))).json();
  assert.equal(s.ok, true);
  assert.equal(s.check.ready, true);
  assert.equal(s.company.entity.evil, undefined);
  // another project of the same account starts from the entity, functions, product and any shared provider
  const p2 = await newProject(t, cookie, 'two');
  const g2 = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p2.id}/compliance`, { method: 'GET', cookie }))).json();
  assert.equal(g2.reused, true);
  assert.equal(g2.company.entity.lei, LEI);
  assert.equal(g2.company.providers['api:payco'].contract_ref, 'C-001');
  // another account sees none of it
  const other = await signUp(t, 'someone@example.com');
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/compliance`, { method: 'GET', cookie: other }))).status, 404);
  // exports: Free gets the upgrade, Pro gets the files
  const free = await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/export.dora.xlsx`, { method: 'GET', cookie }));
  assert.equal(free.status, 403);
  assert.equal((await free.json()).upgrade.plan, 'pro');
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/export.spdx.json`, { method: 'GET', cookie }))).status, 200, 'the SPDX SBOM is free like the CycloneDX one');
  await t.db.prepare("UPDATE subscribers SET plan = 'pro' WHERE email = 'cfo@example.com'").run();
  const x = await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/export.dora.xlsx`, { method: 'GET', cookie }));
  assert.equal(x.status, 200);
  assert.equal(x.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const z = await handle(t.ctx, siteReq(`/projects/api/projects/${p1.id}/export.dora.zip`, { method: 'GET', cookie }));
  assert.match(z.headers.get('content-disposition'), new RegExp(`${LEI}\\.IND_DE_DORA010100_DORA_2026-12-31_\\d{17}\\.zip`));
  // the register across all projects is Team
  assert.equal((await handle(t.ctx, siteReq('/projects/api/register.dora.zip', { method: 'GET', cookie }))).status, 403);
  await t.db.prepare("UPDATE subscribers SET plan = 'team' WHERE email = 'cfo@example.com'").run();
  const all = await handle(t.ctx, siteReq('/projects/api/register.dora.zip', { method: 'GET', cookie }));
  assert.equal(all.status, 200);
  const files = unzip(new Uint8Array(await all.arrayBuffer()));
  const b0201 = Object.entries(files).find(([n]) => n.endsWith('reports/b_02.01.csv'))[1];
  assert.equal(csvRows(text(b0201)).length - 1, 3, 'p1 has PayCo under C-001; p2 has both APIs open, one row each until filled');
});

test('compliance api: the owner\'s pack is chained quarter to quarter; a shared link\'s pack has no company fields', async () => {
  const t = await makeTestCtx({ start: '2026-09-29T03:00:00.000Z' });
  const cookie = await signUp(t);
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();
  const p = await newProject(t, cookie, 'one');
  await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/compliance`, { body: { company: fullCompany() }, cookie }));
  const q3 = await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.exit-pack.zip`, { method: 'GET', cookie }));
  assert.equal(q3.headers.get('x-pack-quarter'), '2026-Q3');
  const h3 = q3.headers.get('x-pack-hash');
  const f3 = unzip(new Uint8Array(await q3.arrayBuffer()));
  assert.match(text(f3['evidence/changes-since-last-pack.txt']), /first pack of the chain/);
  assert.equal(JSON.parse(text(f3['manifest.json'])).previous_pack, null);
  t.clock.set('2026-10-02T03:00:00.000Z');   // the next quarter; the sign-in still holds
  const q4 = await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.exit-pack.zip`, { method: 'GET', cookie }));
  const f4 = unzip(new Uint8Array(await q4.arrayBuffer()));
  assert.equal(JSON.parse(text(f4['manifest.json'])).previous_pack, h3);
  assert.match(text(f4['evidence/changes-since-last-pack.txt']), new RegExp(`Previous pack: 2026-Q3, 2026-09-29T03:00:00.000Z, pack hash ${h3}`));
  const again = await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.exit-pack.zip`, { method: 'GET', cookie }));
  assert.equal(JSON.parse(text(unzip(new Uint8Array(await again.arrayBuffer()))['manifest.json'])).previous_pack, h3, 'a second download in Q4 still chains to Q3');
  const rows = (await t.db.prepare('SELECT quarter, previous_pack FROM compliance_packs WHERE project_id = ? ORDER BY quarter').bind(p.id).all()).results;
  assert.deepEqual(rows.map((r) => [r.quarter, r.previous_pack]), [['2026-Q3', null], ['2026-Q4', h3]]);
  // the shared link: the plain pack, never the company's fields
  const share = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/share`, { body: { on: true }, cookie }))).json();
  const token = share.project.share_url.split('/').pop();
  const pub = unzip(new Uint8Array(await (await handle(t.ctx, siteReq(`/projects/share/${token}/export.exit-pack.zip`, { method: 'GET' }))).arrayBuffer()));
  assert.ok(!Object.keys(pub).some((n) => n.startsWith('dora/') || n.startsWith('cra/') || n.startsWith('evidence/')));
  assert.ok(!Object.values(pub).some((b) => text(b).includes(LEI)));
  assert.equal((await handle(t.ctx, siteReq(`/projects/share/${token}/export.dora.zip`, { method: 'GET' }))).status, 404);
  // deleting the project deletes its fields and packs
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}`, { method: 'DELETE', cookie }))).status, 200);
  assert.equal((await t.db.prepare('SELECT COUNT(*) AS n FROM compliance_fields').first()).n, 0);
  assert.equal((await t.db.prepare('SELECT COUNT(*) AS n FROM compliance_packs').first()).n, 0);
});
