// Exit-plan evidence pack (row 6137). From a project's stored check: a register of every third-party API, service,
// package and runtime the project depends on (suggested criticality, health, end dates with the notice link, named
// replacements), an exit plan for each critical one, and a manifest that makes the pack tamper-evident: the SHA-256 of
// every file, linked in a hash chain that ends in one pack hash (change one byte anywhere and the pack hash changes).
// Evidence to SUPPORT a team's own register and exit planning (DORA Art. 28(3) and 28(8), SOC 2 CC9.2, ISO/IEC 27001
// Annex A 5.19-5.23). It never says a team is compliant: criticality is a suggestion the team confirms, and the owner,
// contract and test fields are left for the team to fill in.
import { textPdf } from './pdf.js';
import { communityAdvice, ALTERNATIVES } from './site-audit.js';
import { companyReport, reportBlocks } from './company-report.js';
import { repoWebUrl } from './repo-host.js';
import { zipStore, toBytes } from './zip.js';
import { complianceFiles, planInfo, COMPLIANCE_VERSION } from './compliance-pack.js';   // row 6227
import { geoFiles, geoBlocks } from './geo-check.js';   // row 6460: AI-search readiness

export const PACK_SCHEMA = 'scriptsold-exit-pack/1';
export const PACK_VERSION = '0.3.0';   // 0.3.0 row 6197: the company report (cover, score, charts, top risks, critical items, tools to upgrade, exit plans, also checked, sources). 0.2.0: row 6195: API version, mobile apps, job posts, extensions, Discord community
// 0.1.1:   // row 6194: neglect signs, tool stack and switch plan, cover and top risks (company packs)
const STATUS_WORDS = { ended: 'Ended', scheduled: 'Ending (date announced)', moved: 'Moved (no end date published)', deprecated: 'Deprecated', vulnerable: 'Known vulnerability', behind: 'Behind latest major', ok: 'No warning found', unknown: 'Not checked yet', example: 'Invented example company' };   // row 6226: the six example packs
const KIND_WORDS = { api: 'Outside API or service', vendor: 'Company', package: 'Package', library: 'Library on the site', runtime: 'Runtime or platform', game: 'Game', tool: 'Outside tool or service' };   // tool: row 6256
export const DISCLAIMER = 'Evidence to support your own register of third-party providers and your exit planning (for example DORA Article 28(3) and 28(8), SOC 2 criterion CC9.2, ISO/IEC 27001:2022 Annex A 5.19 to 5.23). It is not a statement that you comply with any of them. Criticality is a suggestion: confirm it against your own critical or important functions. Owner, contract and test fields are left for you to fill in.';

const DAY = 86400000;
export function daysLeft(date, nowIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(String(nowIso).slice(0, 10) + 'T00:00:00Z')) / DAY);
}

/** Suggested criticality and why. The team confirms it; the pack never treats it as final. */
export function suggestCriticality(i) {
  if (i.status === 'example') return { level: 'low', why: 'An invented example company: its own business checks do not apply; the findings are about its example site.' };
  if (i.kind === 'api' || i.kind === 'vendor') return { level: 'high', why: 'An outside service the code calls: if it stops, the feature that uses it stops.' };
  if (i.status === 'ended') return { level: 'high', why: 'Already past its end of support.' };
  if (i.status === 'scheduled') return { level: 'high', why: 'An end date has been announced.' };
  if (i.status === 'vulnerable') return { level: 'high', why: 'A known vulnerability is published for this version.' };
  if (i.kind === 'tool') return { level: 'medium', why: i.hand ? 'A tool your company added by hand: if it stops, the work it does stops.' : 'An outside tool the website loads: if it stops, that part of the site stops.' };   // row 6256
  if (['deprecated', 'moved', 'behind'].includes(i.status)) return { level: 'medium', why: i.status === 'behind' ? 'A newer major version exists; this one will stop getting fixes first.' : 'Its owner has deprecated or moved it.' };
  return { level: 'low', why: i.status === 'unknown' ? 'Not checked yet; review when it is.' : 'No warning sign found at the last check.' };
}

const pkgKey = (i) => `${i.eco || 'npm'}:${i.name}`;
/** Named replacements, only from a source: the API replacement table, the package's own deprecation message, the
 * maintainer pages on record, or the runtime's next supported line. Nothing invented. */
export function replacementsFor(i, { apiOptions = {}, packageReplacements = {} } = {}) {
  if (i.kind === 'api') {
    const id = String(i.key || '').replace(/^api:/, '');
    return (apiOptions[id] || []).map((o) => ({ name: o.name, url: o.url || '' }));
  }
  if (i.kind === 'package') {
    const out = [];
    const named = /^use (.+)$/.exec(i.fix || '');
    if (named) out.push({ name: named[1], url: i.url || '' });
    const rec = packageReplacements[pkgKey(i)];
    for (const n of rec?.names || []) if (!out.some((o) => o.name === n)) out.push({ name: n, url: rec.source || '' });
    if (!out.length && i.latest && i.status === 'behind') out.push({ name: `${i.name} ${i.latest}`, url: i.url || '' });
    return out.slice(0, 5);
  }
  if (i.kind === 'runtime' && i.fix) return [{ name: i.fix.replace(/^move to /, ''), url: i.url || '' }];
  if (i.kind === 'tool') return (ALTERNATIVES[i.cat] || []).filter((a) => a.name.toLowerCase() !== String(i.name).toLowerCase()).slice(0, 3).map((a) => ({ name: a.name, url: a.url || '' }));   // row 6256
  if (i.kind === 'library' && i.fix) return [{ name: i.fix.replace(/^update to /, `${i.name} `), url: i.url || '' }];
  return [];
}

const ecoOf = (i) => (i.kind === 'package' ? (i.eco || '') : i.kind === 'runtime' ? 'endoflife.date' : i.kind === 'api' ? 'vendor service' : i.kind === 'vendor' || i.kind === 'tool' ? (i.domain || '') : '');

export function registerRows(result, opts = {}) {
  const nowIso = opts.generatedAt || new Date().toISOString();
  const items = (result?.items || []).filter((i) => i.kind !== 'game');
  const rank = { high: 0, medium: 1, low: 2 };
  return items.map((i) => {
    const c = suggestCriticality(i);
    return {
      item: i.name,
      type: KIND_WORDS[i.kind] || i.kind,
      version: i.version || '',
      ecosystem_or_provider: ecoOf(i),
      status: STATUS_WORDS[i.status] || i.status,
      status_code: i.status,
      end_date: i.status === 'ended' || i.status === 'scheduled' ? (i.date || '') : '',
      days_left: i.status === 'ended' || i.status === 'scheduled' ? daysLeft(i.date, nowIso) : null,
      notice_url: i.url || '',
      detail: String(i.note || '').slice(0, 400),
      suggested_criticality: c.level,
      criticality_reason: c.why,
      replacements: replacementsFor(i, opts),
      where_used: i.where || '',
    };
  }).sort((a, b) => rank[a.suggested_criticality] - rank[b.suggested_criticality] || (a.days_left ?? 1e9) - (b.days_left ?? 1e9) || a.item.localeCompare(b.item));
}

/** One exit plan per high-criticality row. Facts come from the row; the rest are blanks for the team, or (row 6227)
 * what the team saved: owner, contract, substitutability, alternatives, whether the plan exists, last and next test. */
export function exitPlans(rows, info = {}) {
  return rows.filter((r) => r.suggested_criticality === 'high').map((r, n) => ({
    ref: `EXIT-${String(n + 1).padStart(3, '0')}`,
    item: r.item,
    type: r.type,
    trigger: r.status_code === 'ended' ? `Ended${r.end_date ? ` on ${r.end_date}` : ''}: leave now.`
      : r.status_code === 'scheduled' ? `End announced for ${r.end_date || 'a date in the notice'}${r.days_left != null ? ` (${r.days_left} days from this pack)` : ''}: finish before then.`
        : r.status_code === 'vulnerable' ? 'Known vulnerability: update or replace.'
          : 'Provider failure, a big drop in quality, a security event or the end of the contract (the risks the exit plan has to cover).',
    notice_url: r.notice_url,
    where_used: r.where_used,
    replacement_candidates: r.replacements,
    steps: [
      `List every place that uses ${r.item}${r.where_used ? ` (found first in ${r.where_used})` : ''} and the business function it supports.`,
      r.type === KIND_WORDS.api || r.type === KIND_WORDS.vendor ? 'Check the contract: notice period, termination rights, and how your data is returned or deleted at exit.' : 'Check the licence and who maintains it; note any support contract.',
      r.replacements.length ? `Pick a replacement (candidates: ${r.replacements.map((x) => x.name).join(', ')}) and test it on a copy of the real workload.` : 'No replacement is named on record: list candidates, or plan to bring it in-house.',
      'Write the switch-over and the way back (rollback), and who approves each.',
      'Test the plan, record the result, and set the next review date.',
    ],
    owner: info[r.item]?.owner || '',
    contract_reference: info[r.item]?.contract_reference || '',
    last_tested: info[r.item]?.last_tested || '',
    next_review: info[r.item]?.next_test || '',
    ...(info[r.item] ? { plan_exists: info[r.item].plan_exists, substitutability: info[r.item].substitutability, alternatives_identified: info[r.item].alternatives_identified, test_every_months: info[r.item].test_every_months, next_test: info[r.item].next_test, test_due: info[r.item].test_due } : {}),
  }));
}

const csvCell = (v) => { let s = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function registerCsv(rows, meta) {
  const head = ['ref', 'item', 'type', 'version', 'ecosystem_or_provider', 'status', 'end_date', 'days_left', 'notice_url', 'suggested_criticality', 'criticality_reason', 'replacement_candidates', 'where_used', 'checked_at', 'pack_generated_at'];
  const lines = [head];
  rows.forEach((r, n) => lines.push([`REG-${String(n + 1).padStart(3, '0')}`, r.item, r.type, r.version, r.ecosystem_or_provider, r.status, r.end_date, r.days_left ?? '', r.notice_url, r.suggested_criticality, r.criticality_reason, r.replacements.map((x) => x.name).join('; '), r.where_used, meta.checked_at || '', meta.generated_at]));
  return `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// ── Row 6194: the site audit in the company pack ─────────────────────────────────────────────────────────────────────
const KIND_LABEL = { library: 'Code on the site', updates: 'No sign of updates', sdk: 'Package', docs: 'Docs', code: 'Public code', cert: 'Certificate', api: 'API version', apps: 'Mobile app', jobs: 'Job posts', extension: 'Browser extension' };
export function neglectCsv(audit, meta) {
  const lines = [['ref', 'kind', 'finding', 'neglect_sign', 'date', 'source_url', 'checked_at', 'pack_generated_at']];
  (audit?.neglect || []).forEach((n, k) => lines.push([`NEG-${String(k + 1).padStart(3, '0')}`, KIND_LABEL[n.kind] || n.kind, n.text, n.sign ? 'yes' : 'no', n.date || '', n.url || '', audit.checked_at || '', meta.generated_at]));
  return `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
/** One switch plan per tool: what to replace, with what, effort S/M/L, links. */
export function switchPlan(audit) {
  return (audit?.tools || []).map((t, k) => ({
    ref: `TOOL-${String(k + 1).padStart(3, '0')}`, kind: t.category, tool: t.name, seen_as: t.evidence || '', flags: t.flags || [], effort: t.effort,
    replace_with: (t.alternatives || []).map((a) => ({ name: a.name, url: a.url, why: a.why || '', recommended: Boolean(a.recommended) })),
    action: (t.flags || []).length ? 'Replace: it carries a flag.' : 'Keep, or switch when the contract allows.',
  }));
}
export function toolsCsv(plan, meta) {
  const lines = [['ref', 'kind', 'tool', 'seen_as', 'flags', 'action', 'replace_with', 'replace_with_links', 'effort', 'pack_generated_at']];
  for (const t of plan) lines.push([t.ref, t.kind, t.tool, t.seen_as, t.flags.map((f) => `${f.text}${f.url ? ` ${f.url}` : ''}`).join('; '), t.action, t.replace_with.map((r) => r.name).join('; '), t.replace_with.map((r) => r.url).join(' '), t.effort, meta.generated_at]);
  return `${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export async function sha256Hex(data) {
  const buf = await crypto.subtle.digest('SHA-256', toBytes(data));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hash chain: link 0 seals the pack's identity, each file's link covers the one before it. */
export async function chain(files, { generated_at, project, previous_pack = null }) {
  let link = await sha256Hex(`${PACK_SCHEMA}|${generated_at}|${project}|${previous_pack || ''}`);
  const genesis = link;
  const out = [];
  for (const f of files) {
    const sha = await sha256Hex(f.data);
    link = await sha256Hex(`${link}|${f.name}|${sha}`);
    out.push({ name: f.name, bytes: toBytes(f.data).length, sha256: sha, chain: link });
  }
  return { genesis, files: out, pack_hash: link };
}

/** Recompute a manifest from the files: { ok, problems }. */
export async function verifyPack(files, manifest) {
  const problems = [];
  const got = await chain(files, manifest);
  if (got.genesis !== manifest.genesis) problems.push('the pack identity (time, project or previous pack) does not match');
  for (const f of manifest.files) {
    const g = got.files.find((x) => x.name === f.name);
    if (!g) problems.push(`${f.name} is missing`);
    else if (g.sha256 !== f.sha256) problems.push(`${f.name} was changed`);
  }
  if (got.pack_hash !== manifest.pack_hash) problems.push('the pack hash does not match');
  return { ok: problems.length === 0, problems };
}

function readme(meta) {
  return [
    `Scriptsold exit-plan evidence pack (${PACK_SCHEMA}, version ${PACK_VERSION})`,
    `Project: ${meta.project}${meta.source ? ` (${meta.source})` : ''}`,
    `Dependencies checked: ${meta.checked_at || 'not yet'}`,
    `Pack generated: ${meta.generated_at}`,
    ...(meta.compliance ? [`Quarter: ${meta.compliance.quarter}. Register check: ${meta.compliance.summary}`] : []),
    '',
    DISCLAIMER,
    '',
    'Files',
    '  register.csv      the register: one line per API, service, package and runtime, with suggested criticality, status, end date, notice link and replacements',
    '  register.json     the same register and the exit plans, for tools',
    meta.audit ? '  exit-plan.pdf     the report: risk score, top risks, critical items, tools to upgrade, an exit plan per critical item, everything checked, sources and hashes' : '  exit-plan.pdf     the register summary and one exit plan per critical item, to read, fill in and sign off',
    ...(meta.audit ? [
      '  neglect-signs.csv signs that nobody looks after the site and code: old libraries, no updates, an API left on v1, stale mobile apps and browser extensions, job posts disappearing, each dated and linked',
      '  tool-stack.csv    the outside tools its site and email records show, with flags and a switch plan (replace with, effort S/M/L, links)',
    ] : []),
      ...(meta.compliance ? [
      '  dora/register-of-information.xlsx   the register of information in the templates of Implementing Regulation (EU) 2024/2956: green cells filled from your code and saved dates, yellow cells only your company knows',
      `  dora/${meta.compliance.package}.zip   the same register as the EBA plain-csv report package (DORA010100, reporting framework 4.0)`,
      '  dora/still-missing.csv              what is still missing or invalid before you file, with the field code and the EBA rule',
      '  cra/sbom.cdx.json, cra/sbom.spdx.json   the components, as CycloneDX 1.5 and SPDX 2.3 (CRA Annex I Part II(1))',
      '  cra/support-period.csv              your product\'s support period and the end dates of what it is built on',
      '  cra/exploited-vulnerabilities.csv   exact component versions on the CISA known exploited vulnerabilities list',
      '  cra/reporting-checklist.txt         CRA Article 14: the 24-hour, 72-hour and final reports, where they go, and users',
      '  cra/early-warning-draft.txt         a draft early warning to complete; you send it, Scriptsold never does',
      '  evidence/supplier-evidence.csv      one line per supplier and component for SOC 2 (CC9.2) and ISO/IEC 27001 (A.5.19 to A.5.23) reviews',
      '  evidence/exit-plan-tests.ics        calendar reminders to test each exit plan (import into your calendar)',
      `  evidence/changes-since-last-pack.txt   what changed since the last quarter\'s pack (${meta.compliance.quarter})`,
    ] : []),
    ...(meta.geo ? [
      '  ai-search-findings.txt   AI-search readiness: each finding with the page, the line seen, why it matters (linked) and the fix; every check, passed or failed',
      ...(meta.geo.includes('ai-search-robots.txt') ? ['  ai-search-robots.txt     lines to add to robots.txt'] : []),
      ...(meta.geo.includes('ai-search-organization.html') ? ['  ai-search-organization.html   Organization JSON-LD built from your own home page (a suggestion: check it)'] : []),
      ...(meta.geo.includes('ai-search-first-lines.txt') ? ['  ai-search-first-lines.txt     suggested opening paragraphs from your own meta descriptions'] : []),
    ] : []),
    ...(meta.moves ? ['  moves.json       the dated records of finished moves this project was part of (Team move tracker), each hash-chained to the team\'s previous record'] : []),
  '  manifest.json     SHA-256 of every file above and the hash chain that ends in the pack hash',
    '',
    'How to check nothing was changed',
    '  1. sha256sum register.csv register.json exit-plan.pdf README.txt (PowerShell: Get-FileHash <file>) and compare with "sha256" in manifest.json.',
    '  2. The chain: genesis = SHA-256 of "<schema>|<generated_at>|<project>|<previous_pack>"; each link = SHA-256 of "<previous link>|<file name>|<file sha256>", in the order listed. The last link is the pack hash.',
    '  3. Keep the pack hash with your records (for example in your ticket or audit log). A later pack can name it as previous_pack, so packs form one chain over time.',
    '',
    'Sources: vendor notices, package registries, endoflife.date and OSV.dev, as linked on each line. Scriptsold, hello@scriptsold.com.',
  ].join('\r\n') + '\r\n';
}

function planPdf(meta, rows, plans, hashes, extra = null) {
  if (extra?.report) {
    return textPdf({ title: extra.report.heading, footer: `${extra.report.heading} - Scriptsold exit-plan report, ${extra.report.today}`, blocks: [...reportBlocks(extra.report, { hashes, disclaimer: DISCLAIMER, register: rows }), ...geoBlocks(extra.geo)] });
  }
  const n = { high: 0, medium: 0, low: 0 };
  for (const r of rows) n[r.suggested_criticality] += 1;
  const blocks = [
    { text: `Exit-plan evidence pack: ${meta.project}`, size: 16, bold: true, gap: 6 },
    { text: `${meta.source ? `${meta.source}. ` : ''}Dependencies checked ${meta.checked_at ? `${meta.checked_at.slice(0, 16).replace('T', ' ')} UTC` : 'not yet'}. Pack generated ${meta.generated_at.slice(0, 19).replace('T', ' ')} UTC.`, size: 10, gap: 6 },
    { text: DISCLAIMER, size: 9, gap: 8 },
    { text: `Register: ${rows.length} third-part${rows.length === 1 ? 'y' : 'ies'} (suggested criticality: ${n.high} high, ${n.medium} medium, ${n.low} low). Full register in register.csv.`, size: 11, bold: true, gap: 4 },
  ];
  for (const r of rows.filter((x) => x.suggested_criticality !== 'low')) {
    blocks.push({ text: `[${r.suggested_criticality}] ${r.item}${r.version ? ` ${r.version}` : ''}: ${r.status}${r.end_date ? ` ${r.end_date}` : ''}${r.days_left != null ? ` (${r.days_left} days)` : ''}`, size: 9, bold: true, gap: 1 });
    blocks.push({ text: [r.type, r.criticality_reason, r.notice_url ? `Notice: ${r.notice_url}` : '', r.replacements.length ? `Replacements on record: ${r.replacements.map((x) => x.name).join(', ')}.` : ''].filter(Boolean).join(' '), size: 8, gap: 4 });
  }
  const low = rows.filter((x) => x.suggested_criticality === 'low');
  if (low.length) blocks.push({ text: `Low (${low.length}): ${low.map((r) => `${r.item}${r.version ? ` ${r.version}` : ''}`).join(', ')}`, size: 8, gap: 8 });
  blocks.push({ text: `Exit plans (${plans.length})`, size: 13, bold: true, gap: 4 });
  if (!plans.length) blocks.push({ text: 'No item is suggested as high criticality. If one supports a critical or important function for you, write its exit plan the same way.', size: 9, gap: 6 });
  for (const p of plans) {
    blocks.push({ text: `${p.ref} ${p.item} (${p.type})`, size: 11, bold: true, gap: 2 });
    blocks.push({ text: `When: ${p.trigger}${p.notice_url ? ` Notice: ${p.notice_url}` : ''}`, size: 9, gap: 2 });
    blocks.push({ text: `Replacement candidates: ${p.replacement_candidates.length ? p.replacement_candidates.map((x) => `${x.name}${x.url ? ` (${x.url})` : ''}`).join('; ') : 'none on record'}`, size: 9, gap: 2 });
    p.steps.forEach((s, k) => blocks.push({ text: `${k + 1}. ${s}`, size: 9, gap: 1 }));
    if (p.plan_exists !== undefined) {
      blocks.push({ text: `Substitutability: ${p.substitutability || '(not assessed yet)'}. Alternatives identified: ${p.alternatives_identified || '(not answered yet)'}. Exit plan adopted: ${p.plan_exists || '(not answered yet)'}.`, size: 9, gap: 2 });
      blocks.push({ text: `Owner: ${p.owner || '____________'}   Contract ref: ${p.contract_reference || '____________'}   Last tested: ${p.last_tested || 'not yet'}   Next test: ${p.next_test || 'test it now'}${p.test_due ? ' (due)' : ''}`, size: 9, bold: Boolean(p.test_due), gap: 8 });
    } else blocks.push({ text: 'Owner: ____________   Contract ref: ____________   Last tested: ________   Next review: ________', size: 9, gap: 8 });
  }
  blocks.push({ text: 'Integrity', size: 13, bold: true, gap: 4 });
  blocks.push({ text: `SHA-256 register.csv ${hashes['register.csv']}`, size: 8, gap: 1 });
  blocks.push({ text: `SHA-256 register.json ${hashes['register.json']}`, size: 8, gap: 1 });
  if (hashes['neglect-signs.csv']) blocks.push({ text: `SHA-256 neglect-signs.csv ${hashes['neglect-signs.csv']}`, size: 8, gap: 1 });
  if (hashes['tool-stack.csv']) blocks.push({ text: `SHA-256 tool-stack.csv ${hashes['tool-stack.csv']}`, size: 8, gap: 1 });
  blocks.push({ text: 'This PDF\'s own SHA-256 and the pack hash (the end of the hash chain over every file) are in manifest.json; README.txt says how to check them.', size: 8, gap: 6 });
  blocks.push({ text: 'Statuses come from vendor notices, package registries, endoflife.date and OSV.dev, as linked. Scriptsold, hello@scriptsold.com.', size: 8, gap: 0 });
  return textPdf({ title: `Exit-plan evidence pack: ${meta.project}`, blocks });
}

/** Build every file of the pack. Returns { files: [{name,data}], manifest, zip, pack_hash }. */
export async function buildExitPack(p, result, opts = {}) {
  const generated_at = opts.generatedAt || new Date().toISOString();
  const source = p.kind === 'repo' ? repoWebUrl(p.target) : p.kind === 'site' ? p.target : '';
  const meta = { project: p.name, source, checked_at: result?.checked_at || '', generated_at, audit: Boolean(opts.audit) };
  const rows = registerRows(result, { ...opts, generatedAt: generated_at });
  // Row 6227: with opts.compliance ({ company, saved, vulns, previous }) the pack adds the DORA register, the CRA file,
  // the supplier evidence sheet, test reminders and what changed since the previous quarter's pack.
  const cx = opts.compliance || null;
  const info = cx ? planInfo(result, cx.company, generated_at.slice(0, 10)) : {};
  const plans = exitPlans(rows, info);
  const comp = cx ? complianceFiles({ p, result, company: cx.company, saved: cx.saved, vulns: cx.vulns || null, previous: cx.previous || null, generatedAt: generated_at, rows, plans, info, apiOptions: opts.apiOptions || {} }) : null;
  if (comp) meta.compliance = { quarter: comp.quarter, summary: comp.check.summary.text, package: comp.files.find((f) => /^dora\/.+\.zip$/.test(f.name)).name.slice(5, -4) };
  const csv = registerCsv(rows, meta);
  const plan = opts.audit ? switchPlan(opts.audit) : null;
  // Row 6197: a company pack (it has a site audit) is the full report.
  const report = opts.audit ? companyReport({ domain: opts.domain || p.target, name: opts.companyName || p.target, heading: opts.heading || `Exit plan: ${opts.companyName || p.target}`, checked_at: generated_at, doom: opts.doom || null, graveyard: opts.graveyard || [], audit: opts.audit }) : null;
  const risks = report ? report.risks.map((r) => ({ text: r.text, why: r.why, date: r.date, url: r.url })) : null;
  const json = JSON.stringify({ schema: PACK_SCHEMA, version: PACK_VERSION, ...meta, ...(comp ? { compliance_version: COMPLIANCE_VERSION, register_check: comp.check.summary } : {}), disclaimer: DISCLAIMER, ...(opts.audit ? { top_risks: risks, neglect_signs: opts.audit.neglect || [], not_readable: opts.audit.unread || [], tool_stack: plan, risk_score: report.score, risk_word: report.word, critical_items: report.critical, tools_to_upgrade: report.tools, also_checked: report.checked, sources: report.sources, community: opts.audit.community ? { ...opts.audit.community, ...communityAdvice(opts.audit.community) } : null } : {}), register: rows, exit_plans: plans }, null, 2) + '\n';
  // Row 6260: opts.extraFiles (moves.json, the finished moves' dated records) go into the manifest and hash chain too.
  // Row 6460: with opts.geo (a geo-check.js result) a company pack adds the AI-search findings and the ready-to-paste files.
  const geo = opts.audit && opts.geo && opts.geo.findings ? opts.geo : null;
  const gFiles = geo ? geoFiles(geo) : [];
  if (geo) meta.geo = gFiles.map((f) => f.name);
  const extraFiles = [...(opts.audit ? [{ name: 'neglect-signs.csv', data: neglectCsv(opts.audit, meta) }, { name: 'tool-stack.csv', data: toolsCsv(plan, meta) }] : []), ...gFiles, ...(opts.extraFiles || []).filter((f) => f && /^[a-z0-9.-]{1,40}$/.test(f.name) && typeof f.data === 'string')];
  const hashes = { 'register.csv': await sha256Hex(csv), 'register.json': await sha256Hex(json) };
  for (const f of extraFiles) hashes[f.name] = await sha256Hex(f.data);
  const pdf = planPdf(meta, rows, plans, hashes, report ? { report, geo } : null);
  const files = [
    { name: 'register.csv', data: csv },
    { name: 'register.json', data: json },
    ...extraFiles,
    { name: 'exit-plan.pdf', data: pdf },
    ...(comp ? comp.files : []),
    { name: 'README.txt', data: readme({ ...meta, moves: extraFiles.some((f) => f.name === 'moves.json') }) },
  ];
  const c = await chain(files, { generated_at, project: p.name, previous_pack: opts.previousPack || null });
  const manifest = { schema: PACK_SCHEMA, version: PACK_VERSION, project: p.name, generated_at, ...(comp ? { quarter: comp.quarter } : {}), previous_pack: opts.previousPack || null, algorithm: 'SHA-256', genesis: c.genesis, files: c.files, pack_hash: c.pack_hash };
  const all = [...files, { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' }];
  return { files: all, manifest, pack_hash: c.pack_hash, zip: zipStore(all, generated_at), rows, plans, ...(comp ? { quarter: comp.quarter, snapshot: comp.snapshot, check: comp.check } : {}) };
}
