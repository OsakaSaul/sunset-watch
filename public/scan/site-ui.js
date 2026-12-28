// Scriptsold Scan v0.3.0 (row 5886): the website half. Sends only the address to /scan/api/site and draws the answer.
import { callApi } from '/scan/lib/api.js';
import { reportView } from '/scan/report-ui.js?v=0.3.4';   // row 6685: 0.3.3 "Soon" only for things that end; row 6609: 0.3.2 security lines; row 6597: 0.3.1 broken links; row 6596: versioned so a cached copy from before the price lines is not used; row 6556: the one report, four sections and a ranked to-do list
import { shareBox } from '/scan/share-ui.js';   // row 6588
import { linksLine } from '/scan/links-model.js';   // row 6597

const WORDS = {
  ended: ['Ended', 'st-ended'],
  scheduled: ['Scheduled', 'st-scheduled'],
  vulnerable: ['Known vulnerable', 'st-ended'],
  deprecated: ['Deprecated', 'st-scheduled'],
  behind: ['Behind latest major', 'st-behind'],
  current: ['Current', 'st-current'],
  unknown: ['Not checked', 'st-behind'],
};
const ORDER = { ended: 1, vulnerable: 2, scheduled: 3, deprecated: 4, behind: 5, current: 6, unknown: 7 };

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function status(f) {
  const [w, cls] = WORDS[f.status] || WORDS.unknown;
  let extra = '';
  if ((f.status === 'scheduled' || f.status === 'ended') && f.eolDate) extra = ` (${f.eolDate})`;
  if (f.vulns && f.vulns.count) extra += f.status === 'vulnerable' ? ` (${f.vulns.count})` : `, ${f.vulns.count} advisories`;
  const td = el('td');
  td.append(el('span', { class: `st ${cls}` }, w + extra));
  // Row 6001: CVEs on CISA's Known Exploited Vulnerabilities list, marked as the repository scan marks them.
  for (const k of f.vulns?.kev || []) {
    td.append(document.createTextNode(' '), el('span', { class: 'st st-ended', title: `On CISA's Known Exploited Vulnerabilities list since ${k.added}: attackers use it.` }, `Exploited: ${k.cve}`));
  }
  const more = f.deprecated || f.note || (f.vulns?.ids?.length ? f.vulns.ids.join(', ') : '');
  if (more) { td.append(el('br'), el('span', { class: 'muted' }, more)); }
  return td;
}
function table(rows) {
  const wrap = el('div', { class: 'table-wrap' });
  const t = el('table', { class: 'deps-table' });
  const thead = el('thead');
  const hr = el('tr');
  for (const h of ['Found', 'Version', 'Status', 'Fix version', 'Evidence', 'Source']) hr.append(el('th', { scope: 'col' }, h));
  thead.append(hr);
  const tb = el('tbody');
  for (const f of rows) {
    const tr = el('tr');
    const ev = el('td', { class: 'evidence' });
    (f.evidence ? (Array.isArray(f.evidence) ? f.evidence : [f.evidence]) : []).forEach((e, i) => { if (i) ev.append(el('br')); ev.append(el('code', {}, e)); });
    const src = el('td');
    (f.sources || []).forEach(([href, text], i) => { if (i) src.append(document.createTextNode(' · ')); src.append(el('a', { href, target: '_blank', rel: 'noopener nofollow', title: 'Opens the source in a new tab' }, text)); });
    if (!(f.sources || []).length) src.textContent = '-';
    tr.append(el('td', {}, f.name || f.slug), el('td', { class: 'mono' }, f.version || '-'), status(f), el('td', { class: 'mono' }, f.fixVersion || '-'), ev, src);
    tb.append(tr);
  }
  t.append(thead, tb);
  wrap.append(t);
  return wrap;
}

// -> a DOM section, or throws with the server's message
export async function websiteResults(address, setStatus) {
  setStatus('Reading the page and its scripts (up to 30 seconds)...');
  const r = await callApi(window, 'POST', '/scan/api/site', { url: address });
  if (!r.ok) throw new Error(r.error);
  const res = r.data.result;
  const s = el('section', { class: 'deps', 'aria-labelledby': 'site-h' });
  s.append(el('h2', { id: 'site-h' }, `Website: ${res.domain}`));
  const findings = [...res.findings].sort((a, b) => (ORDER[a.status] || 9) - (ORDER[b.status] || 9));
  const problems = findings.filter((f) => ORDER[f.status] <= 4).length + (res.plugins || []).filter((p) => p.status === 'deprecated').length;
  const p = el('p', { class: 'status-line' }, `${r.data.cached ? 'Scanned in the last 24 hours' : 'Scanned now'}: one page and ${res.assets_read} of its own scripts and stylesheets. ${findings.length} version${findings.length === 1 ? '' : 's'} found, ${problems} need${problems === 1 ? 's' : ''} attention. ${(res.calls || []).length ? `${res.calls.length} dead or dying API${res.calls.length === 1 ? '' : 's'} called. ` : ''}`);
  p.append(el('a', { href: r.data.page, title: 'A page with this result you can share; not shown in search engines' }, 'Shareable result page'));
  s.append(p);
  const report = reportView(res, { pack: `/doomsday/${res.domain}` });
  s.append(report);
  s.append(shareBox(address, res.domain));   // row 6588: opt-in public report card
  s.append(el('h3', {}, 'Every version found'));
  if (findings.length) s.append(table(findings));
  else s.append(el('p', {}, 'No library or server version could be read from this page. Many sites bundle their code without version marks.'));
  if (res.plugins?.length) { s.append(el('h3', {}, 'WordPress plugins')); s.append(table(res.plugins)); }
  const cdn = (res.cdn || []).filter((c) => c.name !== 'Cloudflare');   // row 6685: read from our own request, not the site's
  if (cdn.length) s.append(el('p', {}, `In front of the site: ${cdn.map((c) => c.name).join(', ')}.`));
  s.append(geoSection(address, report));
  s.append(linksSection(address, report));   // row 6597
  return s;
}

// Row 6597: broken links and images on this page and up to 3 of its own pages; the items join the report's "Broken now".
function linksSection(address, report) {
  const line = el('p', { class: 'muted', role: 'status', id: 'links-check' }, 'Links and images: checking this page and up to 3 of its own pages...');
  callApi(window, 'POST', '/scan/api/links', { url: address }).then((r) => {
    if (!r.ok) { line.textContent = `Links and images: not checked (${r.error})`; return; }
    report.links(r.data.links);
    line.textContent = linksLine(r.data.links);
  }).catch(() => { line.textContent = 'Links and images: the check did not finish.'; });
  return line;
}

// Row 6460: AI-search readiness, the fourth group. Free: the count, the top three and every check, passed or failed.
// It loads after the scan (up to 13 pages read), so the scan result shows at once.
function geoSection(address, report) {
  const g = el('div', { class: 'geo', id: 'ai-search' });
  g.append(el('h3', {}, 'AI search readiness'));
  const line = el('p', { class: 'muted', role: 'status' }, 'Reading robots.txt, the sitemap and up to 12 main pages...');
  g.append(line);
  callApi(window, 'POST', '/scan/api/geo', { url: address }).then((r) => {
    if (!r.ok) { line.textContent = `Not read: ${r.error}`; report.failed(); return; }
    const d = r.data.geo;
    report.update(d, r.data.extra);
    line.textContent = `${d.pages} page${d.pages === 1 ? '' : 's'} read: ${d.passed} checks passed, ${d.failed} failed, ${d.count} finding${d.count === 1 ? '' : 's'}. No check can make an assistant name a site; these show what AI search services can read and need.`;
    if (d.top.length) {
      const ol = el('ol');
      for (const f of d.top) {
        const li = el('li');
        li.append(el('b', {}, `${f.effect_word}: `), document.createTextNode(`${f.title} `));
        if (f.page) li.append(el('span', { class: 'muted' }, `(${f.page}) `));
        li.append(el('a', { href: f.why_url, target: '_blank', rel: 'noopener nofollow', title: 'Why it matters, in the search service\'s own words (new tab)' }, 'why'));
        ol.append(li);
      }
      g.append(ol);
    }
    const det = el('details');
    det.append(el('summary', {}, 'Every check'));
    const ul = el('ul');
    for (const c of d.checks) ul.append(el('li', {}, `${c.passed ? 'Passed' : c.passed === null ? 'Not judged' : 'Failed'}: ${c.label}`));
    det.append(ul);
    g.append(det);
    if (d.count) {
      const more = d.count - d.top.length;
      const p = el('p');
      p.append(document.createTextNode(`${more > 0 ? `${more} more finding${more === 1 ? '' : 's'}, and the` : 'The'} page, the line seen and the fix ready to paste for each are in the `));
      p.append(el('a', { href: r.data.pack, title: 'The exit-plan pack for this site, with the AI-search findings and the files to paste' }, 'exit-plan pack'));
      p.append(document.createTextNode('.'));
      g.append(p);
    }
  }).catch(() => { line.textContent = 'Not read: the check did not finish.'; report.failed(); });
  return g;
}
