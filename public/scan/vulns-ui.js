// Scriptsold Scan v0.3.0 (row 5894): known vulnerabilities for exact package versions (from lock files and exact pins).
// Sends only ecosystem, name and version to /scan/api/vulns (OSV.dev, flagged when on CISA's Known Exploited list).
import { callApi } from '/scan/lib/api.js';

const ECOS = new Set(['npm', 'pypi', 'gem', 'composer', 'cargo', 'maven', 'go']);
const CHUNK = 100;
const MAX = 400;
const SEV_RANK = { critical: 1, high: 2, medium: 3, low: 4 };

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const exactVersion = (v) => /^\d+(\.\d+){0,3}([.+-][0-9A-Za-z.]+)?$/.test(String(v || ''));

// manifests: [{ file, packages }] -> { section, findings: [{ file, what, version, kev, severity, ... }] }
export async function vulnResults(manifests, setStatus = () => {}) {
  const want = [];
  const seen = new Set();
  const files = new Map();
  for (const m of manifests) for (const p of m.packages) {
    // Only an exact version (a lock file or an == pin): a range's lowest version would report holes the project may not have.
    if (!ECOS.has(p.eco) || !p.exact || !exactVersion(p.version)) continue;
    const k = `${p.eco}:${p.name}:${p.version}`;
    if (!files.has(k)) files.set(k, []);
    files.get(k).push(m.file);
    if (seen.has(k)) continue;
    seen.add(k);
    want.push({ eco: p.eco, name: p.name, version: p.version });
  }
  const section = el('section', { class: 'deps vulns', 'aria-labelledby': 'vulns-h' });
  section.append(el('h2', { id: 'vulns-h' }, 'Known vulnerabilities'));
  if (!want.length) {
    section.append(el('p', { class: 'muted' }, 'No exact package versions to check (a lock file or exact pins give them).'));
    return { section, findings: [], answers: [], rows: new Map(), gaps: false };
  }
  const list = want.slice(0, MAX);
  let failed = 0;
  let capped = false;
  let checkedOn = '';
  const answers = [];
  for (let i = 0; i < list.length; i += CHUNK) {
    setStatus(`Checking ${list.length} exact versions for known vulnerabilities...`);
    const r = await callApi(window, 'POST', '/scan/api/vulns', { packages: list.slice(i, i + CHUNK) });
    if (!r.ok) { failed += Math.min(CHUNK, list.length - i); continue; }
    answers.push(...r.data.packages);
    capped = capped || r.data.details_capped;
    checkedOn = r.data.checked_on;
  }
  const findings = [];
  for (const p of answers) for (const v of p.vulns) {
    findings.push({ file: (files.get(`${p.eco}:${p.name}:${p.version}`) || [''])[0], eco: p.eco, what: p.name, version: p.version, ...v });
  }
  findings.sort((a, b) => (b.kev ? 1 : 0) - (a.kev ? 1 : 0) || (SEV_RANK[a.severity] || 5) - (SEV_RANK[b.severity] || 5));
  const pkgs = new Set(findings.map((f) => `${f.what}@${f.version}`)).size;
  section.append(el('p', { class: 'status-line' }, `${list.length} exact versions checked${checkedOn ? ` on ${checkedOn}` : ''}: ${findings.length} known vulnerabilit${findings.length === 1 ? 'y' : 'ies'} in ${pkgs} package${pkgs === 1 ? '' : 's'}${findings.some((f) => f.kev) ? `, ${findings.filter((f) => f.kev).length} on the list of vulnerabilities attackers are known to use` : ''}.`));
  if (want.length > MAX) section.append(el('p', { class: 'muted' }, `Only the first ${MAX} were checked.`));
  if (failed) section.append(el('p', { class: 'muted' }, `${failed} could not be checked just now. Scan again in a minute.`));
  if (capped) section.append(el('p', { class: 'muted' }, 'Some entries show only their id: open it for the details.'));
  const rows = new Map();   // row 6848: package -> its first row, for the button at the top
  if (findings.length) {
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'deps-table' });
    const head = el('tr');
    for (const h of ['Label', 'Package', 'Version', 'Severity', 'What', 'Fixed in', 'Source']) head.append(el('th', { scope: 'col' }, h));
    const thead = el('thead');
    thead.append(head);
    table.append(thead);
    const tb = el('tbody');
    for (const f of findings.slice(0, 200)) {
      const tr = el('tr');
      const k = `${f.eco}:${f.what}:${f.version}`;
      if (!rows.has(k)) rows.set(k, tr);
      const tdL = el('td');
      const b = el('span', { class: `st ${f.kev ? 'st-ended' : 'st-scheduled'}`, title: f.kev ? `On CISA's Known Exploited Vulnerabilities list since ${f.kev.added}: attackers use it.` : 'A published vulnerability in this exact version.' }, f.kev ? 'Exploited' : 'Vulnerable');
      tdL.append(b);
      const tdS = el('td');
      tdS.append(el('a', { href: f.url, target: '_blank', rel: 'noopener', title: 'Open the advisory in a new tab' }, f.cve || f.id));
      if (f.kev) { tdS.append(document.createTextNode(' · ')); tdS.append(el('a', { href: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', target: '_blank', rel: 'noopener', title: "Open CISA's Known Exploited Vulnerabilities catalog in a new tab" }, `CISA, added ${f.kev.added}`)); }
      tr.append(tdL, el('td', {}, f.what), el('td', { class: 'mono' }, f.version), el('td', {}, f.severity || '-'), el('td', {}, `${f.summary || 'See the advisory.'}${f.file ? ` (in ${f.file})` : ''}`), el('td', { class: 'mono' }, f.fixed || '-'), tdS);
      tb.append(tr);
    }
    table.append(tb);
    wrap.append(table);
    section.append(wrap);
    if (findings.length > 200) section.append(el('p', { class: 'muted' }, `${findings.length - 200} more not shown.`));
  }
  section.append(el('p', { class: 'muted small' }, 'Vulnerabilities from OSV.dev; "Exploited" means the CVE is on CISA\'s Known Exploited Vulnerabilities catalog.'));
  return { section, findings, answers, rows, gaps: failed > 0 || want.length > MAX };   // answers: per package, read by the risk score (row 6005)
}
