// Row 6227: the compliance files of the exit-plan pack, from the same check and the fields the company saved.
//   dora/      the register of information: Excel workbook, the EBA plain-csv package, and what is still missing
//   cra/       the Cyber Resilience Act file for software makers: SBOM (CycloneDX and SPDX), support period and the
//              end dates of what the product is built on, known exploited vulnerabilities, the reporting checklist and a
//              draft early warning. The company sends any notice itself; Scriptsold never sends anything.
//   evidence/  a supplier evidence sheet for SOC 2 (CC9.2) and ISO/IEC 27001:2022 (Annex A 5.19 to 5.23) reviews,
//              exit-plan test reminders (calendar file), and what changed since the last quarter's pack
// Texts opened for this: Regulation (EU) 2024/2847 (CRA) Art. 13(8), 13(19), 14(1)-(4), (7), (8), 16, 71(2), Annex I
// Part II(1), Annex II(7): https://eur-lex.europa.eu/eli/reg/2024/2847/oj ; DORA Art. 28(8). The SOC 2 criteria and
// ISO/IEC 27001 are not public texts: they are named by reference only, never quoted.
import { buildRegister, checkRegister, checkSummary, doraCsvPackage, doraWorkbook, providerItems, isDate } from './dora-register.js';
import { projectCycloneDx, projectSpdx } from './project-export.js';

export const COMPLIANCE_VERSION = '1.0.0';
export const CRA_URL = 'https://eur-lex.europa.eu/eli/reg/2024/2847/oj';
const csvCell = (v) => { let s = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
const s = (v) => (v === undefined || v === null ? '' : String(v).trim());

/** 2026-12-22 -> 2026-Q4 */
export const quarterOf = (iso) => { const d = String(iso).slice(0, 10); return `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`; };
export function addMonths(date, months) {
  if (!isDate(date)) return '';
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

// ---------- exit plans (DORA Art. 28(8)) ----------
/** The company's exit-plan fields for each register row, by item name: what the plan lists and when to test again. */
export function planInfo(result, company, today) {
  const out = {};
  for (const i of providerItems(result)) {
    const v = company?.providers?.[i.key] || {};
    if (v.include === false) continue;
    const every = Number(s(v.exit_every_months)) > 0 ? Math.min(60, Number(s(v.exit_every_months))) : 12;
    const last = isDate(s(v.exit_last_tested)) ? s(v.exit_last_tested) : '';
    const next = last ? addMonths(last, every) : '';
    out[i.name] = {
      owner: s(v.exit_owner), contract_reference: s(v.contract_ref), last_tested: last, test_every_months: every,
      next_test: next, test_due: !last || next <= today,
      plan_exists: v.exit_plan === 'eba_BT:x28' ? 'yes' : v.exit_plan === 'eba_BT:x29' ? 'no' : '',
      substitutability: SUBST[v.substitutability] || '', alternatives_identified: BT13[v.alternatives] || '',
    };
  }
  return out;
}
const SUBST = { 'eba_ZZ:x959': 'Not substitutable', 'eba_ZZ:x960': 'Highly complex', 'eba_ZZ:x961': 'Medium complexity', 'eba_ZZ:x962': 'Easily substitutable' };
const BT13 = { 'eba_BT:x28': 'yes', 'eba_BT:x29': 'no', 'eba_BT:x21': 'assessment not performed' };

/** An iCalendar file with one yearly (or every N months) reminder per exit plan to test it (RFC 5545). */
export function testReminders(plans, { generatedAt, project }) {
  const stamp = String(generatedAt).replace(/[-:]/g, '').replace(/\.\d{3}/, '').slice(0, 15) + 'Z';
  const esc = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const fold = (line) => { const out = []; let l = line; while (l.length > 74) { out.push(l.slice(0, 74)); l = ` ${l.slice(74)}`; } out.push(l); return out.join('\r\n'); };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scriptsold//Exit plan tests//EN', 'CALSCALE:GREGORIAN'];
  const today = String(generatedAt).slice(0, 10);
  for (const p of plans) {
    const due = p.next_test && p.next_test > today ? p.next_test : nextWorkday(today, 14);
    const every = p.test_every_months || 12;
    lines.push('BEGIN:VEVENT', `UID:${esc(`${p.ref}-${project}`).replace(/[^A-Za-z0-9.-]/g, '-')}@scriptsold.com`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${due.replace(/-/g, '')}`, `RRULE:FREQ=MONTHLY;INTERVAL=${every}`,
      fold(`SUMMARY:${esc(`Test exit plan ${p.ref}: ${p.item}`)}`),
      fold(`DESCRIPTION:${esc(`${project}: test the exit plan for ${p.item} and record the result (DORA Art. 28(8): exit plans are to be sufficiently tested and reviewed periodically). ${p.last_tested ? `Last tested ${p.last_tested}.` : 'Not tested yet.'}${p.owner ? ` Owner: ${p.owner}.` : ''}`)}`),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P7D', fold(`DESCRIPTION:${esc(`Exit plan test ${p.ref} in a week`)}`), 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
function nextWorkday(date, plusDays) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plusDays);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// ---------- CRA ----------
export function supportCsv(p, result, product, today) {
  const end = s(product.support_end);
  const rows = [['what', 'name', 'version', 'end_of_support', 'source', 'note']];
  rows.push(['product', s(product.product_name) || p.name, s(product.product_version), end, 'your entry', end ? supportNote(product, today) : 'Not set yet: CRA Art. 13(19) asks for at least the month and year at the time of purchase.']);
  for (const i of result?.items || []) {
    if (!['runtime', 'package', 'library'].includes(i.kind)) continue;
    const ends = i.status === 'ended' || i.status === 'scheduled' ? s(i.date) : '';
    if (!ends && !['deprecated', 'moved'].includes(i.status)) continue;
    const note = ends && end && ends < end ? `Ends before your product's support period ends (${end}): plan the move or a fix path.` : ends && ends <= today ? 'Already past its end of support.' : ['deprecated', 'moved'].includes(i.status) ? 'Deprecated by its maintainer: no end date published.' : '';
    rows.push([i.kind, i.name, s(i.version), ends, s(i.url), note]);
  }
  return csv(rows);
}
function supportNote(product, today) {
  const start = s(product.placed_on_market);
  const end = s(product.support_end);
  if (end <= today) return 'This date has passed.';
  if (isDate(start) && isDate(end) && addMonths(start, 60) > end) return `Shorter than 5 years from ${start}: CRA Art. 13(8) allows that only where the product is expected to be used for less; keep the reason${s(product.support_reason) ? ' (given)' : ' (not given yet)'}.`;
  return '';
}

/** vulns: the result of vulnsFor (OSV + the CISA KEV list) for the exact versions, or null when not looked up. */
export function exploitedCsv(vulns, checkedOn) {
  const rows = [['component', 'ecosystem', 'version', 'cve', 'osv_id', 'on_kev_list_since', 'severity', 'fixed_in', 'summary', 'checked_on']];
  for (const p of vulns?.packages || []) for (const v of p.vulns || []) if (v.kev) rows.push([p.name, p.eco, p.version, v.kev.cve || v.cve || '', v.id, v.kev.added || v.kev.dateAdded || '', v.severity || '', v.fixed || '', v.summary || '', vulns.checked_on || checkedOn]);
  if (rows.length === 1) rows.push(['', '', '', '', '', '', '', '', vulns ? (vulns.kev_loaded ? 'None of the exact versions checked is on the known exploited list.' : 'The known exploited list did not load: check again before relying on this.') : 'Not looked up for this pack: the project has no exact package versions, or the lookup did not answer.', checkedOn]);
  return csv(rows);
}
export function vulnCount(vulns) {
  let all = 0; let kev = 0;
  for (const p of vulns?.packages || []) for (const v of p.vulns || []) { all += 1; if (v.kev) kev += 1; }
  return { all, kev };
}

export function reportingChecklist(product, p) {
  const who = s(product.manufacturer) || '[manufacturer]';
  const state = s(product.main_establishment) ? s(product.main_establishment).replace('eba_GA:', '') : '[Member State of main establishment]';
  return [
    `Cyber Resilience Act: reporting checklist for ${s(product.product_name) || p.name}`,
    `Regulation (EU) 2024/2847, Article 14. Applies from 11 September 2026 (Article 71(2)). Text: ${CRA_URL}`,
    '',
    'This is a working list to help you report on time. Scriptsold does not send any notice: the manufacturer does, through the single reporting platform (Article 16).',
    '',
    'A. An actively exploited vulnerability in the product (Article 14(1) and (2))',
    '  [ ] Within 24 hours of becoming aware: early warning. Say, where applicable, the Member States where the product is made available.',
    '  [ ] Within 72 hours of becoming aware: vulnerability notification. General information about the product, the general nature of the exploit and of the vulnerability, any corrective or mitigating measures taken, those users can take, and how sensitive you consider the information.',
    '  [ ] No later than 14 days after a corrective or mitigating measure is available: final report. Description of the vulnerability (severity and impact), where available information about any malicious actor that exploited it, and details of the security update or other corrective measures made available.',
    '',
    'B. A severe incident having an impact on the security of the product (Article 14(3) and (4))',
    '  [ ] Within 24 hours of becoming aware: early warning, including whether the incident is suspected to be caused by unlawful or malicious acts and, where applicable, the Member States where the product is made available.',
    '  [ ] Within 72 hours: incident notification (general information about the nature of the incident, an initial assessment, corrective or mitigating measures taken and those users can take, and how sensitive you consider the information).',
    '  [ ] Within one month after the incident notification: final report (detailed description including severity and impact, the type of threat or root cause, applied and ongoing mitigation measures).',
    '',
    'C. Where it goes (Article 14(7))',
    `  [ ] To the CSIRT designated as coordinator of the Member State of your main establishment in the Union (${state}), through the single reporting platform; it is made available to ENISA at the same time.`,
    '',
    'D. Users (Article 14(8))',
    '  [ ] After becoming aware, inform the impacted users (and where appropriate all users) of the vulnerability or incident and of risk mitigation and corrective measures, in a structured, machine-readable format where appropriate.',
    '',
    'E. Before it happens',
    `  [ ] Single point of contact for vulnerability reports published: ${s(product.security_contact) || 'not set yet'}.`,
    '  [ ] SBOM kept current (cra/sbom.cdx.json, cra/sbom.spdx.json; Annex I Part II(1)).',
    '  [ ] Known exploited vulnerabilities in exact component versions checked (cra/exploited-vulnerabilities.csv).',
    `  [ ] End of the support period stated to buyers, at least month and year (Article 13(19)): ${s(product.support_end) || 'not set yet'}.`,
    `  [ ] Who decides and who sends, with a deputy for weekends: ${who}.`,
    '',
    'The deadlines and contents above are summarised from Article 14; read the Article itself before you file. This list is evidence that helps, not a statement that you comply.',
  ].join('\r\n') + '\r\n';
}

export function earlyWarningDraft(product, p, vulns, generatedAt) {
  const kev = [];
  for (const x of vulns?.packages || []) for (const v of x.vulns || []) if (v.kev) kev.push(`${x.name} ${x.version}: ${v.kev.cve || v.cve || v.id}`);
  return [
    'DRAFT: not sent. Check every line, complete the brackets, and send it yourself through the single reporting platform (CRA Article 16).',
    '',
    'Early warning notification of an actively exploited vulnerability (Regulation (EU) 2024/2847, Article 14(2)(a))',
    '',
    `Manufacturer: ${s(product.manufacturer) || '[legal name]'}`,
    `Member State of main establishment: ${s(product.main_establishment).replace('eba_GA:', '') || '[country]'}`,
    `Contact for this notification: ${s(product.security_contact) || '[name, email, phone]'}`,
    `Product with digital elements: ${s(product.product_name) || p.name}${s(product.product_version) ? `, version ${s(product.product_version)}` : ''}`,
    'Date and time we became aware: [yyyy-mm-dd hh:mm UTC]',
    'Vulnerability: [CVE or other identifier, component and version]',
    ...(kev.length ? ['  Components on the known exploited vulnerabilities list at the last check (confirm each applies to your product):', ...kev.slice(0, 20).map((k) => `  - ${k}`)] : []),
    'Member States where the product is made available: [list]',
    'Is the vulnerability being exploited against our users, as far as we know: [yes / no / unknown]',
    'Immediate measures taken or planned: [text]',
    '',
    `Prepared with Scriptsold on ${String(generatedAt).slice(0, 10)}. The 72-hour vulnerability notification and the final report follow (see reporting-checklist.txt).`,
  ].join('\r\n') + '\r\n';
}

// ---------- supplier evidence (SOC 2 CC9.2, ISO/IEC 27001:2022 A 5.19 to 5.23) ----------
export function supplierCsv(rows, plans, info, reg, generatedAt) {
  const plansBy = new Map(plans.map((p) => [p.item, p]));
  const provBy = new Map(reg.providers.map((x) => [x.item.name, x]));
  const out = [['ref', 'supplier_or_component', 'type', 'service_type', 'function_supported', 'criticality_suggested', 'criticality_confirmed', 'status', 'end_date', 'contract_reference', 'last_audit_or_review', 'exit_plan', 'exit_plan_exists', 'exit_plan_last_tested', 'exit_plan_next_test', 'alternatives', 'notice_or_source', 'where_used', 'helps_with', 'pack_generated_at']];
  rows.forEach((r, n) => {
    const pr = provBy.get(r.item);
    const v = pr?.v || {};
    const pl = plansBy.get(r.item);
    const i = info[r.item] || {};
    out.push([
      `SUP-${String(n + 1).padStart(3, '0')}`, r.item, r.type, s(v.service_type).replace('eba_TA:', ''), s(v.function_id), r.suggested_criticality,
      pr ? (pr.critical === true ? 'critical or important' : pr.critical === false ? 'not critical' : '') : '',
      r.status, r.end_date, s(v.contract_ref), s(v.last_audit), pl?.ref || '', i.plan_exists || '', i.last_tested || '', i.next_test || '',
      (pr ? s(v.alternatives_named) || pr.alternatives.join('; ') : '') || r.replacements.map((x) => x.name).join('; '),
      r.notice_url, r.where_used,
      r.type === 'Outside API or service' ? 'SOC 2 CC9.2; ISO/IEC 27001 A.5.19, A.5.20, A.5.22; DORA Art. 28(3)' : 'ISO/IEC 27001 A.5.21 (ICT supply chain); CRA Annex I Part II(1)',
      generatedAt,
    ]);
  });
  return csv(out);
}

// ---------- what changed since the last pack ----------
/** A small, stable picture of the pack to compare with the next quarter's. */
export function snapshotOf(rows, problems, vulns, product) {
  return {
    items: Object.fromEntries(rows.map((r) => [`${r.type}|${r.item}`, { status: r.status_code, end_date: r.end_date, version: r.version, criticality: r.suggested_criticality }])),
    missing: problems.filter((p) => p.level === 'missing').length,
    invalid: problems.filter((p) => p.level === 'invalid').length,
    kev: vulnCount(vulns).kev,
    support_end: s(product?.support_end),
  };
}
export function changesSince(prev, now, meta) {
  const head = [`What changed since the last pack`, `This pack: ${meta.quarter}, ${meta.generated_at}, pack hash in manifest.json.`];
  if (!prev) return [...head, 'Previous pack: none on record for this project. This is the first pack of the chain.', ''].join('\r\n') + '\r\n';
  const lines = [...head, `Previous pack: ${prev.quarter}, ${prev.generated_at}, pack hash ${prev.pack_hash} (named as previous_pack in manifest.json).`, ''];
  const a = prev.snapshot?.items || {};
  const b = now.items;
  const added = Object.keys(b).filter((k) => !a[k]);
  const gone = Object.keys(a).filter((k) => !b[k]);
  const changed = Object.keys(b).filter((k) => a[k] && (a[k].status !== b[k].status || a[k].end_date !== b[k].end_date || a[k].version !== b[k].version));
  const name = (k) => k.split('|').slice(1).join('|');
  lines.push(`New (${added.length}): ${added.map(name).join(', ') || 'none'}`);
  lines.push(`No longer found (${gone.length}): ${gone.map(name).join(', ') || 'none'}`);
  lines.push(`Changed (${changed.length}):`);
  for (const k of changed) lines.push(`  ${name(k)}: ${[a[k].version !== b[k].version ? `version ${a[k].version || '-'} -> ${b[k].version || '-'}` : '', a[k].status !== b[k].status ? `status ${a[k].status} -> ${b[k].status}` : '', a[k].end_date !== b[k].end_date ? `end date ${a[k].end_date || '-'} -> ${b[k].end_date || '-'}` : ''].filter(Boolean).join(', ')}`);
  const ps = prev.snapshot || {};
  lines.push(`Register fields still to fill: ${ps.missing ?? '?'} -> ${now.missing}; values to correct: ${ps.invalid ?? '?'} -> ${now.invalid}`);
  lines.push(`Known exploited vulnerabilities in exact versions: ${ps.kev ?? '?'} -> ${now.kev}`);
  if ((ps.support_end || '') !== now.support_end) lines.push(`End of the product's support period: ${ps.support_end || 'not set'} -> ${now.support_end || 'not set'}`);
  return `${lines.join('\r\n')}\r\n`;
}

// ---------- all of it ----------
/**
 * input: { p, result, company, saved, vulns, previous: { quarter, generated_at, pack_hash, snapshot } | null, generatedAt,
 *          rows, plans, info }
 * -> { files: [{ name, data }], snapshot, quarter, check: { problems, summary } }
 */
export function complianceFiles(input) {
  const { p, result, company, saved, vulns, previous, generatedAt, rows, plans, info, apiOptions } = input;
  const today = String(generatedAt).slice(0, 10);
  const product = company?.product || {};
  const reg = buildRegister([{ project: p, result, company, saved }], { today, apiOptions });
  const problems = checkRegister(reg);
  const summary = checkSummary(problems);
  const pkg = doraCsvPackage(reg, { generatedAt });
  const missing = csv([['what', 'template', 'field_code', 'column', 'field', 'where', 'problem', 'eba_rule'], ...problems.map((x) => [x.level, x.template, x.its, x.col, x.label, x.where, x.message, x.rule])]);
  const quarter = quarterOf(generatedAt);
  const snap = snapshotOf(rows, problems, vulns, product);
  const files = [
    { name: 'dora/register-of-information.xlsx', data: doraWorkbook(reg, problems, { generatedAt, projectNames: [p.name] }) },
    { name: `dora/${pkg.name}.zip`, data: pkg.zip },
    { name: 'dora/still-missing.csv', data: missing },
    { name: 'cra/sbom.cdx.json', data: `${JSON.stringify(projectCycloneDx(p, result, { uuid: uuidFrom(generatedAt, p.name, 'cdx') }), null, 2)}\n` },
    { name: 'cra/sbom.spdx.json', data: `${JSON.stringify(projectSpdx(p, result, { uuid: uuidFrom(generatedAt, p.name, 'spdx') }), null, 2)}\n` },
    { name: 'cra/support-period.csv', data: supportCsv(p, result, product, today) },
    { name: 'cra/exploited-vulnerabilities.csv', data: exploitedCsv(vulns, today) },
    { name: 'cra/reporting-checklist.txt', data: reportingChecklist(product, p) },
    { name: 'cra/early-warning-draft.txt', data: earlyWarningDraft(product, p, vulns, generatedAt) },
    { name: 'evidence/supplier-evidence.csv', data: supplierCsv(rows, plans, info, reg, generatedAt) },
    { name: 'evidence/exit-plan-tests.ics', data: testReminders(plans, { generatedAt, project: p.name }) },
    { name: 'evidence/changes-since-last-pack.txt', data: changesSince(previous, snap, { quarter, generated_at: generatedAt }) },
  ];
  return { files, snapshot: snap, quarter, check: { problems, summary }, register: reg };
}

// A UUID made from the pack's own time and project, so the same pack always has the same bytes.
function uuidFrom(...parts) {
  let h1 = 0x811c9dc5; let h2 = 0x01000193; let h3 = 0x9e3779b9; let h4 = 0x7f4a7c15;
  for (const ch of parts.join('|')) {
    const c = ch.charCodeAt(0);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; h3 = Math.imul(h3 ^ c, 3266489917) >>> 0; h4 = Math.imul(h4 ^ c, 668265263) >>> 0;
  }
  const hex = [h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
