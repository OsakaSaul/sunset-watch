// GET /site/<domain> (row 5886): the shareable page for a website scan. Server-rendered, noindex (meta and header)
// until the result is reviewed for quality, with a removal request for the site's owner.
import { fromCall } from '../../public/scan/report-model.js';   // row 7124
import { htmlResponse } from '../lib/http.js';
import { mainNav } from '../lib/main-nav.js';   // release 12-23: one menu

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const STATUS_WORDS = {
  ended: ['Ended', 'st-ended', 'Past its end-of-life date: no more fixes from the maintainers.'],
  scheduled: ['Scheduled', 'st-scheduled', 'Its end-of-life date is within a year.'],
  vulnerable: ['Known vulnerable', 'st-ended', 'This version is named in public security advisories (OSV.dev).'],
  deprecated: ['Deprecated', 'st-scheduled', 'The maintainers deprecated or closed it.'],
  behind: ['Behind latest major', 'st-behind', 'A newer major version exists. Not a problem by itself.'],
  current: ['Current', 'st-current', 'No end of life, advisory or deprecation found for this version.'],
  unknown: ['Not checked', 'st-behind', 'Could not be looked up.'],
};
const ORDER = { ended: 1, vulnerable: 2, scheduled: 3, deprecated: 4, behind: 5, current: 6, unknown: 7 };

function statusCell(f) {
  const [word, cls, tip] = STATUS_WORDS[f.status] || STATUS_WORDS.unknown;
  let extra = '';
  if (f.status === 'scheduled' && f.eolDate) extra = ` (${f.eolDate})`;
  if (f.status === 'ended' && f.eolDate) extra = ` (${f.eolDate})`;
  if (f.vulns && f.vulns.count) extra += f.status === 'vulnerable' ? ` (${f.vulns.count})` : `, ${f.vulns.count} advisories`;
  // Row 6001: CVEs on CISA's Known Exploited Vulnerabilities list, marked as the repository scan marks them.
  const kev = (f.vulns?.kev || []).map((k) => ` <span class="st st-ended" title="${esc(`On CISA's Known Exploited Vulnerabilities list since ${k.added}: attackers use it.`)}">${esc(`Exploited: ${k.cve}`)}</span>`).join('');
  return `<span class="st ${cls}" title="${esc(tip)}">${esc(word + extra)}</span>${kev}`;
}
const sourcesCell = (src) => (src || []).map(([href, text]) => `<a href="${esc(href)}" target="_blank" rel="noopener nofollow">${esc(text)}</a>`).join(' · ') || '-';

export function renderSite(row, maintainer) {
  const r = JSON.parse(row.result_json);
  // Row 7124: dead and dying APIs the site's own scripts call, said as the report says it
  const calls = (r.calls || []).map((c) => fromCall(c, r.scanned_at.slice(0, 10))).map((i) => `<li><b>${esc(i.title)}</b>. ${esc(i.why)} Seen: <code>${esc(i.seen)}</code>. ${i.why_url ? `<a href="${esc(i.why_url)}" target="_blank" rel="noopener nofollow">Vendor notice</a>. ` : ''}${esc(i.fix)}${i.links.map((l) => ` <a href="${esc(l.url)}" target="_blank" rel="noopener nofollow">${esc(l.text)}</a>`).join('')}</li>`).join('\n');
  const rows = [...r.findings].sort((a, b) => (ORDER[a.status] || 9) - (ORDER[b.status] || 9));
  const findingRows = rows.map((f) => `<tr><td>${esc(f.name)}</td><td class="mono">${esc(f.version)}${f.guessed ? ' <span class="muted" title="Read from a core file address, not the generator tag">(from asset)</span>' : ''}</td><td>${statusCell(f)}${f.deprecated ? `<br><span class="muted">${esc(f.deprecated)}</span>` : ''}${f.vulns?.ids?.length ? `<br><span class="muted mono">${esc(f.vulns.ids.join(', '))}</span>` : ''}</td><td class="mono">${esc(f.fixVersion || '-')}</td><td class="evidence">${f.evidence.map((e) => `<code>${esc(e)}</code>`).join('<br>')}</td><td>${sourcesCell(f.sources)}</td></tr>`).join('\n');
  const pluginRows = (r.plugins || []).map((p) => `<tr><td>${esc(p.slug)}</td><td class="mono">${esc(p.version || '-')}</td><td>${statusCell(p)}${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ''}</td><td class="mono">${esc(p.fixVersion || '-')}</td><td class="evidence"><code>${esc(p.evidence)}</code></td><td>${sourcesCell(p.sources)}</td></tr>`).join('\n');
  const problems = rows.filter((f) => ['ended', 'vulnerable', 'scheduled', 'deprecated'].includes(f.status)).length + (r.plugins || []).filter((p) => p.status === 'deprecated').length;
  const head = '<tr><th scope="col">Found</th><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Fix version</th><th scope="col">Evidence</th><th scope="col">Source</th></tr>';
  const removal = `mailto:${maintainer}?subject=${encodeURIComponent(`Remove scriptsold.com/site/${r.domain}`)}&body=${encodeURIComponent(`Please remove the scan page for ${r.domain}. I run this site.`)}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${row.reviewed ? 'index, follow' : 'noindex, nofollow'}">
<title>${esc(r.domain)}: front-end and server versions | Scriptsold Scan</title>
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/scan/scan.css">
</head>
<body>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('scan')}</div></header>
<main id="main-content">
<h1>${esc(r.domain)}</h1>
<p class="sub">Scanned <span class="mono">${esc(r.scanned_at.slice(0, 16).replace('T', ' '))} UTC</span>: one page, <a href="${esc(r.url)}" rel="nofollow noopener" target="_blank">${esc(r.url)}</a>, and ${esc(r.assets_read)} of its own scripts and stylesheets (${esc(r.assets_seen)} linked). ${problems ? `${problems} item${problems === 1 ? '' : 's'} need attention.` : 'Nothing past end of life, deprecated or named in an advisory was found.'}</p>
${calls ? `<h2>APIs that ended or will end</h2>\n<ul class="r-list">\n${calls}\n</ul>` : ''}
${rows.length ? `<div class="table-wrap"><table class="deps-table"><thead>${head}</thead><tbody>\n${findingRows}\n</tbody></table></div>` : '<p>No library or server version could be read from this page. Many sites bundle their code without version marks.</p>'}
${pluginRows ? `<h2>WordPress plugins</h2><div class="table-wrap"><table class="deps-table"><thead>${head}</thead><tbody>\n${pluginRows}\n</tbody></table></div>${r.plugins_more ? `<p class="muted">${esc(r.plugins_more)} more plugins were seen and not checked.</p>` : ''}` : ''}
${r.themes?.length ? `<p>WordPress theme: ${r.themes.map(esc).join(', ')}.</p>` : ''}
${(r.cdn || []).some((c) => c.name !== 'Cloudflare') ? `<p>In front of the site: ${r.cdn.filter((c) => c.name !== 'Cloudflare').map((c) => `${esc(c.name)} <span class="muted">(${esc(c.evidence)})</span>`).join(', ')}.</p>` : ''}
<p class="muted small">What this is: versions read from public files the page loads, checked against <a href="https://endoflife.date/" target="_blank" rel="noopener">endoflife.date</a>, the npm registry, <a href="https://osv.dev/" target="_blank" rel="noopener">OSV.dev</a> and the WordPress.org plugin directory. A version in a file name can be out of date with what runs; a known advisory does not mean the site can be attacked through it.</p>
<p class="small">Run this site? <a href="${esc(removal)}" title="Email us to take this page down">Ask us to remove this page</a>, or <a href="/scan/" title="Scan your own site">scan another site</a>.</p>
<p class="disclaimer">Not affiliated with, endorsed by or sponsored by the services or sites named here.</p>
</main>
</body>
</html>`;
}

export async function sitePage(ctx, request, domain) {
  const d = String(domain || '').toLowerCase().replace(/^www\./, '').replace(/\/$/, '');
  const notFound = () => htmlResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not scanned | Scriptsold</title><link rel="stylesheet" href="/scan/styles.css"></head><body><main id="main-content"><h1>No scan for this site</h1><p><a href="/scan/">Scan a website</a></p></main></body></html>', 404, { 'x-robots-tag': 'noindex' });
  if (!/^[a-z0-9.-]{3,253}$/.test(d)) return notFound();
  const row = await ctx.db.prepare('SELECT domain, scanned_at, result_json, reviewed, removed FROM site_scans WHERE domain = ?').bind(d).first();
  if (row && row.removed) return notFound();
  // Row 5973: the Chrome extension's "Scan this site in full" opens /site/<domain>; with no scan yet, offer one.
  if (!row) return htmlResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Scan ${esc(d)} | Scriptsold</title><link rel="stylesheet" href="/scan/styles.css"></head><body><main id="main-content"><h1>No scan for ${esc(d)} yet</h1><p>A full scan reads that site's public home page and its own scripts and stylesheets (robots.txt respected), checks every library and server version it shows, and keeps the result on this page. One new website scan a day per network.</p><p><a class="btn" href="/scan/?site=${encodeURIComponent(d)}" title="Run the full website scan for ${esc(d)} now">Scan ${esc(d)} now</a></p></main></body></html>`, 404, { 'x-robots-tag': 'noindex' });
  return htmlResponse(renderSite(row, ctx.env.MAINTAINER_EMAIL || 'hello@scriptsold.com'), 200, { 'x-robots-tag': row.reviewed ? 'all' : 'noindex, nofollow' });
}
