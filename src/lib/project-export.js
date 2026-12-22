// Project exports (row 5919): CSV, a CycloneDX 1.5 SBOM (JSON) and a PDF report, all built from the stored check.
import { textPdf } from './pdf.js';
import { withEstimates, estimateLine } from './project-estimate.js';
import { counts } from './project-check.js';
import { repoWebUrl } from './repo-host.js';   // row 6032
import { projectFutures, futuresBlocks } from './project-futures.js';   // row 6067

export const EXPORT_VERSION = '0.1.0';
const STATUS_WORDS = { ended: 'Ended', scheduled: 'Ending', moved: 'Moved', deprecated: 'Deprecated', vulnerable: 'Vulnerable', behind: 'Behind latest major', ok: 'OK', unknown: 'Not checked' };
const KIND_WORDS = { repo: 'GitHub repository', site: 'Website', manifest: 'Dependency files' };
export const fileBase = (p) => `scriptsold-${String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project'}`;

// A cell that starts with = + - @ (or a tab or return) is read as a formula by spreadsheets; a leading ' stops that.
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function projectCsv(p, result) {
  const rows = [['project', 'type', 'item', 'version', 'status', 'date', 'detail', 'where', 'source', 'checked_at']];
  for (const i of result?.items || []) rows.push([p.name, i.kind, i.name, i.version, i.status, i.date, i.note, i.where || '', i.url, result.checked_at]);
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

// Package URLs (purl spec) for the ecosystems the scan reads.
export function purlOf(eco, name, version) {
  const v = version ? `@${encodeURIComponent(version)}` : '';
  const seg = (s) => encodeURIComponent(s);
  if (eco === 'npm') { const m = /^@([^/]+)\/(.+)$/.exec(name); return m ? `pkg:npm/%40${seg(m[1])}/${seg(m[2])}${v}` : `pkg:npm/${seg(name)}${v}`; }
  if (eco === 'pypi') return `pkg:pypi/${seg(String(name).toLowerCase().replace(/[-_.]+/g, '-'))}${v}`;
  if (eco === 'gem') return `pkg:gem/${seg(name)}${v}`;
  if (eco === 'cargo') return `pkg:cargo/${seg(name)}${v}`;
  if (eco === 'composer') { const [a, b] = String(name).split('/'); return b ? `pkg:composer/${seg(a)}/${seg(b)}${v}` : `pkg:composer/${seg(a)}${v}`; }
  if (eco === 'go') return `pkg:golang/${String(name).split('/').map(seg).join('/')}${v}`;
  if (eco === 'maven') { const [g, a] = String(name).split(':'); return a ? `pkg:maven/${seg(g)}/${seg(a)}${v}` : null; }
  return null;
}

const props = (i) => [
  { name: 'scriptsold:status', value: i.status },
  ...(i.date ? [{ name: 'scriptsold:date', value: i.date }] : []),
  ...(i.note ? [{ name: 'scriptsold:detail', value: String(i.note).slice(0, 500) }] : []),
  ...(i.url ? [{ name: 'scriptsold:source', value: i.url }] : []),
];

export function projectCycloneDx(p, result, { uuid = crypto.randomUUID() } = {}) {
  const components = [];
  const services = [];
  const refs = new Set();
  const ref = (k) => { let r = k; let n = 2; while (refs.has(r)) r = `${k}#${n++}`; refs.add(r); return r; };
  for (const i of result?.items || []) {
    if (i.kind === 'api' || i.kind === 'tool') { services.push(   // tool: an outside tool or service (row 6256)
      { 'bom-ref': ref(i.key), name: i.name, ...(i.url ? { externalReferences: [{ type: 'documentation', url: i.url }] } : {}), properties: props(i) }); continue; }
    const purl = i.kind === 'package' ? purlOf(i.eco, i.name, i.version) : i.npm ? purlOf('npm', i.npm, i.version) : null;
    components.push({
      type: i.kind === 'runtime' ? 'platform' : i.kind === 'library' && !i.npm ? 'application' : 'library',
      'bom-ref': ref(i.key),
      name: i.name,
      ...(i.version ? { version: String(i.version) } : {}),
      ...(purl ? { purl } : {}),
      properties: props(i),
    });
  }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${uuid}`,
    version: 1,
    metadata: {
      timestamp: result?.checked_at || new Date().toISOString(),
      tools: { components: [{ type: 'application', name: 'Scriptsold', version: EXPORT_VERSION, externalReferences: [{ type: 'website', url: 'https://scriptsold.com/' }] }] },
      component: { type: 'application', 'bom-ref': 'project', name: p.name, properties: [{ name: 'scriptsold:project-type', value: p.kind }, ...(p.kind === 'site' ? [{ name: 'scriptsold:address', value: p.target }] : [])] },
    },
    components,
    services,
  };
}

export function projectPdf(p, result, brand = null, vendors = null) {
  const est = withEstimates(result?.items || [], result?.checked_at);
  const items = est.items;
  const c = counts(items);
  const blocks = [
    { text: `Scriptsold report: ${p.name}`, size: 16, bold: true, gap: 6 },
    { text: `${KIND_WORDS[p.kind] || p.kind}${p.kind === 'site' ? `: ${p.target}` : p.kind === 'repo' ? `: ${repoWebUrl(p.target)}` : ''}`, size: 10 },
    { text: `Checked ${result?.checked_at ? `${result.checked_at.slice(0, 16).replace('T', ' ')} UTC` : 'not yet'}. ${Object.entries(c).map(([k, n]) => `${STATUS_WORDS[k] || k}: ${n}`).join(', ') || 'Nothing found.'}`, size: 10, gap: 10 },
    ...(est.total ? [{ text: est.total.text, size: 10, bold: true, gap: 6 }] : []),
    ...(result?.notes || []).map((n) => ({ text: n, size: 9 })),
    { text: 'Findings', size: 13, bold: true, gap: 4 },
  ];
  const attention = items.filter((i) => !['ok', 'unknown'].includes(i.status));
  if (!attention.length) blocks.push({ text: 'Nothing ended, ending, moved, deprecated, vulnerable or behind its latest major among what was checked.', size: 10 });
  for (const i of attention) {
    blocks.push({ text: `${STATUS_WORDS[i.status] || i.status}${i.date ? ` (${i.date})` : ''}: ${i.name}${i.version ? ` ${i.version}` : ''}`, size: 10, bold: true, gap: 1 });
    const detail = [i.note, i.where ? `Found in ${i.where}.` : '', i.url ? `Source: ${i.url}` : '', estimateLine(i.estimate)].filter(Boolean).join(' ');
    if (detail) blocks.push({ text: detail, size: 9, gap: 5 });
  }
  const fine = items.filter((i) => ['ok', 'unknown'].includes(i.status));
  if (fine.length) {
    blocks.push({ text: `Also checked (${fine.length})`, size: 13, bold: true, gap: 4 });
    blocks.push({ text: fine.map((i) => `${i.name}${i.version ? ` ${i.version}` : ''}${i.status === 'unknown' ? ' (not checked)' : ''}`).join(', '), size: 9 });
  }
  // Row 6067: Futures (Dies for sure / Likely / Safe for now), sorted by what breaks first.
  blocks.push(...futuresBlocks(projectFutures(items, { checked_at: result?.checked_at, vendors })));
  // Row 6047: Vendor health, one block per vendor.
  if (vendors && vendors.length) {
    blocks.push({ text: 'Vendor health', size: 13, bold: true, gap: 4 });
    for (const v of vendors) {
      blocks.push({ text: `${v.label}: ${v.name} (${v.domain})${v.via ? `, ${String(v.via).replace(/^package /, 'package ')}` : ''}`, size: 10, bold: true, gap: 1 });
      const detail = [v.signals.map((s) => `${s.label}${s.date ? ` ${s.date}` : ''}${s.url ? ` (${s.url})` : ''}`).join('; '), v.replacement ? `Named replacement: ${v.replacement.name}${v.replacement.url ? ` (${v.replacement.url})` : ''}.` : '', v.tier === 'healthy' ? 'No warning sign at the last check.' : v.tier === 'unknown' ? 'Not checked yet.' : ''].filter(Boolean).join(' ');
      if (detail) blocks.push({ text: detail, size: 9, gap: 5 });
    }
    blocks.push({ text: 'From public filings and company signals, checked once a week. Signals, not an announcement: nothing here says a vendor is closing.', size: 8, gap: 6 });
  }
  if (est.total) blocks.push({ text: 'Estimates are rules and counts, never guessed: the band comes from the replacement on record (or the version distance), one or two bands more for many call lines or files, one more for fields with no equivalent. Breaking changes say unknown where we hold no changelog.', size: 8, gap: 4 });
  blocks.push({ text: 'Statuses come from vendor notices, package registries, endoflife.date and OSV.dev, as linked. Scriptsold, hello@scriptsold.com.', size: 8, gap: 0 });
  // Row 6043: white-label: the account's company, logo and accent on a cover page; "Made with Scriptsold" stays in the footer.
  if (brand) {
    blocks[0] = { ...blocks[0], text: `Report: ${p.name}`, accent: true };
    const cover = { title: `Report: ${p.name}`, lines: [blocks[1].text, blocks[2].text, ...(est.total ? [est.total.text] : [])] };
    return textPdf({ title: `Report: ${p.name}`, blocks, brand, cover });
  }
  return textPdf({ title: `Scriptsold report: ${p.name}`, blocks });
}

// Row 6227: an SPDX 2.3 SBOM (JSON) of the same items, for the Cyber Resilience Act file (Annex I Part II(1) asks for
// an SBOM "in a commonly used and machine-readable format"). Outside APIs are not software in the product: they stay
// in the CycloneDX services list and the register, not here. Versions and licences we do not know say NOASSERTION.
export function projectSpdx(p, result, { created = result?.checked_at || new Date().toISOString(), uuid = crypto.randomUUID() } = {}) {
  const ids = new Set();
  const spdxId = (k) => { const base = `SPDXRef-${String(k).replace(/[^A-Za-z0-9.-]+/g, '-').slice(0, 80)}`; let id = base; let n = 2; while (ids.has(id)) id = `${base}-${n++}`; ids.add(id); return id; };
  const root = 'SPDXRef-project';
  const packages = [{ SPDXID: root, name: p.name, versionInfo: 'NOASSERTION', downloadLocation: p.kind === 'repo' ? repoWebUrl(p.target) : p.kind === 'site' ? p.target : 'NOASSERTION', filesAnalyzed: false, licenseConcluded: 'NOASSERTION', licenseDeclared: 'NOASSERTION', copyrightText: 'NOASSERTION', primaryPackagePurpose: 'APPLICATION' }];
  const relationships = [{ spdxElementId: 'SPDXRef-DOCUMENT', relationshipType: 'DESCRIBES', relatedSpdxElement: root }];
  for (const i of result?.items || []) {
    if (!['package', 'runtime', 'library'].includes(i.kind)) continue;
    const purl = i.kind === 'package' ? purlOf(i.eco, i.name, i.version) : i.npm ? purlOf('npm', i.npm, i.version) : null;
    const id = spdxId(i.key || `${i.kind}-${i.name}`);
    packages.push({
      SPDXID: id, name: i.name, versionInfo: i.version ? String(i.version) : 'NOASSERTION', downloadLocation: 'NOASSERTION', filesAnalyzed: false,
      licenseConcluded: 'NOASSERTION', licenseDeclared: 'NOASSERTION', copyrightText: 'NOASSERTION',
      primaryPackagePurpose: i.kind === 'runtime' ? 'OPERATING-SYSTEM' : 'LIBRARY',
      ...(purl ? { externalRefs: [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: purl }] } : {}),
      comment: [`scriptsold:status=${i.status}`, i.date ? `scriptsold:date=${i.date}` : '', i.url ? `scriptsold:source=${i.url}` : ''].filter(Boolean).join('; '),
    });
    relationships.push({ spdxElementId: root, relationshipType: i.kind === 'runtime' ? 'DEPENDS_ON' : 'DEPENDS_ON', relatedSpdxElement: id });
  }
  return {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: `${p.name} SBOM`,
    documentNamespace: `https://scriptsold.com/spdx/${encodeURIComponent(String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'))}-${uuid}`,
    creationInfo: { created: String(created).replace(/\.\d{3}Z$/, 'Z'), creators: [`Tool: Scriptsold-${EXPORT_VERSION}`] },
    packages,
    relationships,
  };
}
