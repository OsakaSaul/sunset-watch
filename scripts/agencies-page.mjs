// Row 6043: writes public/for-agencies.html (scriptsold.com/for-agencies) and its sample white-label PDF
// public/for-agencies/sample-fleet-report.pdf. The sample fleet is made up (a fictional studio and its fictional
// clients), and labelled SAMPLE everywhere; the findings in it are real, dated records with their sources.
// Run: node scripts/agencies-page.mjs   (the date is fixed, so running it again gives the same files)
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { fleetReport, CATEGORIES, hoursRange } from '../src/lib/fleet.js';
import { fleetPdf } from '../src/api/fleet.js';
import { esc } from '../src/emails/common.js';
import { sitePdf, sampleSite, LIMITS_TEXT } from '../src/lib/agency.js';   // row 6258: client sites
import { mainNav } from '../src/lib/main-nav.js';   // release 12-23: one menu

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SAMPLE_DATE = '2026-12-20';
const STUDIO = 'Northwind Web Studio (sample)';

const api = (id, where) => {
  const a = REGISTRY.apis.find((x) => x.id === id);
  if (!a) throw new Error(`agencies-page: no registry entry ${id}`);
  return { key: `api:${a.id}`, kind: 'api', name: /\bAPIs?\b/.test(a.name) ? a.name : `${a.name} API`, version: '', status: a.status, date: a.date || '', note: '', url: a.source?.url || '', fix: a.successor?.name ? `move to ${a.successor.name}` : '', where };
};
const rt = (name, version, status, date, url, fix) => ({ key: `rt:${name}@${version}`, kind: 'runtime', name, version, status, date, note: '', url, fix });
const lib = (name, version, status, date, url, fix, note = '') => ({ key: `lib:${name.toLowerCase()}@${version}`, kind: 'library', name, version, status, date, note, url, fix });
const pkg = (eco, name, version, status, url, fix, note = '') => ({ key: `pkg:${eco}:${name}@${version}`, kind: 'package', eco, name, version, status, date: '', note, url, fix });

const project = (id, name, kind, target, items) => ({ id, name, kind, target, checked_at: `${SAMPLE_DATE}T06:00:00.000Z`, result_json: JSON.stringify({ checked_at: `${SAMPLE_DATE}T06:00:00.000Z`, items, notes: [] }) });

// Four made-up client projects.
export const SAMPLE_PROJECTS = [
  project(1, 'Lakeside Bakery shop', 'repo', 'example/lakeside-shop', [
    api('bing-search', 'src/search.js'),
    rt('Node.js', '16', 'ended', '2023-09-11', 'https://nodejs.org/en/about/previous-releases', 'move to Node.js 22'),
    pkg('npm', 'request', '2.88.2', 'deprecated', 'https://github.com/request/request/issues/3142', 'move to the built-in fetch', 'Deprecated by its maintainers.'),
    pkg('npm', 'express', '4.18.2', 'behind', 'https://expressjs.com/en/guide/migrating-5.html', 'update to 5'),
  ]),
  project(2, 'harbor-dental.example', 'site', 'https://harbor-dental.example/', [
    lib('AngularJS', '1.8.2', 'ended', '2021-12-31', 'https://docs.angularjs.org/misc/version-support-status', 'move to Angular'),
    lib('jQuery', '3.4.1', 'vulnerable', '', 'https://osv.dev/vulnerability/GHSA-gxr4-xjj5-5px2', 'update to 3.5.0', '2 known vulnerabilities'),
  ]),
  project(3, 'Fernway Travel booking API', 'repo', 'example/fernway-api', [
    api('google-custom-search', 'app/search/google.py'),
    api('bigquery-storage-v1beta1', 'app/reports/export.py'),
    rt('Python', '3.11', 'scheduled', '2027-10-31', 'https://devguide.python.org/versions/', 'move to Python 3.13'),
  ]),
  project(4, 'Orchard CRM plugins', 'manifest', '', [
    api('proxycurl', 'enrich.js'),
    pkg('npm', 'lodash', '4.17.15', 'vulnerable', 'https://osv.dev/vulnerability/GHSA-p6mc-m468-83gw', 'update to 4.17.21', 'Prototype pollution in zipObjectDeep; fixed in 4.17.21.'),
  ]),
];

export function sampleReport() {
  return fleetReport(SAMPLE_PROJECTS, SAMPLE_DATE);
}

export function agenciesPage(report) {
  const cats = CATEGORIES;
  const rows = report.projects.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.kind_label)}</td><td class="num"><span class="score s${p.risk_score >= 80 ? 'ok' : p.risk_score >= 50 ? 'mid' : 'bad'}">${p.risk_score}</span></td>${cats.map(([k]) => `<td class="num">${p.categories[k] || ''}</td>`).join('')}${report.estimate ? `<td>${p.estimate ? esc(hoursRange(p.estimate.lo, p.estimate.hi)) : '-'}</td>` : ''}</tr>`).join('\n');
  const top = report.top.slice(0, 5).map((f) => `<li><strong>${esc(f.what)}</strong> <span class="muted">in ${esc(f.project)}</span>: ${esc(f.status === 'ended' ? 'ended' : f.status === 'scheduled' ? 'shutting down' : f.status)}${f.date ? ` <time datetime="${esc(f.date)}">${esc(f.date)}</time>` : ''}${f.fix ? `. Fix: ${esc(f.fix)}` : ''}. ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener nofollow" title="The dated source, in a new tab">Source</a>` : ''}</li>`).join('\n');
  const tl = report.timeline.map((t) => `<li><time datetime="${esc(t.date)}">${esc(t.date)}</time> ${esc(t.what)} <span class="muted">(${esc(t.project)})</span></li>`).join('\n');
  const start = '/projects/?open=fleet';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scriptsold for agencies: fleet reports your clients pay for | Scriptsold</title>
<meta name="description" content="For dev shops and agencies that sell upgrade and modernization work: one Fleet report over every client project, with dead APIs, end-of-life runtimes, vulnerable and deprecated packages, dates and a white-label PDF.">
<link rel="canonical" href="https://scriptsold.com/for-agencies">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/for-agencies/agencies.css">
</head>
<body class="agencies">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('', { noPricing: true })}</div></header>
<main id="main-content">
<section class="hero">
<p class="eyebrow">For dev shops and agencies</p>
<h1>Turn every client's old code into a report they will pay you to fix</h1>
<p class="lead">Save each client's repositories and websites once. Scriptsold checks them every week and gives you one Fleet report: the APIs that already shut down or are about to, runtimes and libraries past end of life, known vulnerabilities, deprecated packages, the dates ahead and an estimate of the work. Under your name and logo.</p>
<p class="cta-row"><a class="cta" href="${start}" title="Create a free account and open the Fleet report (no card)">Start free</a> <a class="cta-ghost" href="/for-agencies/sample-fleet-report.pdf" download title="Download the sample Fleet report PDF (made-up clients)">Download the sample PDF</a></p>
</section>

<section class="who">
<h2>Who it is for</h2>
<div class="cards">
<div class="card c1"><h3>Agencies with many client sites</h3><p>Find the WordPress, jQuery and AngularJS sites that need work before the client finds out the hard way.</p></div>
<div class="card c2"><h3>Dev shops selling modernization</h3><p>Show a dated, sourced list of what is dying in each codebase, with the replacement and the effort, and quote from it.</p></div>
<div class="card c3"><h3>Maintenance retainers</h3><p>Watch every project weekly and get one email only when something new appears, so the retainer has something to show.</p></div>
</div>
</section>

<section class="shows">
<h2>What the report shows</h2>
<ul class="ticks">
<li><strong>A risk score for each project</strong>, 0 to 100, the same score as the Scan page.</li>
<li><strong>Totals</strong>: dead APIs, APIs shutting down (with the date), end of life, vulnerable, deprecated or abandoned, just behind.</li>
<li><strong>The 10 riskiest findings</strong> across all projects, each with its dated source link and the fix.</li>
<li><strong>A 12-month timeline</strong> of shutdown and end-of-life dates.</li>
<li><strong>Estimated upgrade work</strong> per project, from rules and counts, never guessed.</li>
<li><strong>White-label PDF</strong>: your company name, logo and colour on the cover and in the footer. A read-only share link you can turn off at any time.</li>
</ul>
<p class="muted small">Known vulnerabilities come from OSV.dev; the exploited ones from the CISA list.</p>
</section>

<section class="shows" aria-labelledby="clients-h">
<h2 id="clients-h">Every client website, checked from the outside</h2>
<p>Free WordPress plugins check one site at a time, from inside it, and paid plugins mostly go unwatched. Paste your client list once and Scriptsold reads each site from the outside every week, the way a visitor does: no login, nothing installed on the client's site.</p>
<ul class="ticks">
<li><strong>WordPress and its visible plugins and themes</strong>, with their versions, and the ones closed or not updated for 2 years at WordPress.org.</li>
<li><strong>Old libraries and server software</strong>: jQuery, AngularJS, PHP, nginx and the rest, past end of life or with known security holes.</li>
<li><strong>The certificate</strong>, from the public certificate logs, before it runs out.</li>
<li><strong>The domain</strong>: its registration end date from the domain registry, and a note when its name servers or its robots.txt change from one week to the next.</li>
<li><strong>Dead links and tags</strong>: app store links that lead nowhere, and tags that stopped working (Universal Analytics, Google Optimize, AddThis).</li>
<li><strong>Forms that send nowhere</strong>: a contact or sign-up form whose address is gone, so messages are lost. We only open the address; nothing is ever filled in or sent.</li>
<li><strong>One screen sorted by what needs doing first</strong>, with "3 clients have the same problem" groups, so you fix it once and roll it out.</li>
<li><strong>A client report per site</strong> under your name and logo: what was found, what to fix first, a rough time for each fix and what changed since last month. You download it and send it; we never email your clients.</li>
</ul>
${LIMITS_TEXT.map((t) => `<p class="muted small">${esc(t)}</p>`).join('\n')}
<p class="cta-row"><a class="cta-ghost" href="/for-agencies/sample-client-report.pdf" download title="Download a sample client report PDF (a made-up site)">Sample client report (PDF)</a></p>
</section>

<section class="sample" aria-labelledby="sample-h">
<p class="badge">SAMPLE: made-up clients, real dated records</p>
<h2 id="sample-h">Sample Fleet report: ${esc(STUDIO)}</h2>
<p class="sub">${report.projects.length} projects. Average risk score ${report.fleet_score}/100 (100 = nothing to fix).${report.estimate ? ` Estimated upgrade work: ${esc(report.estimate.text)}.` : ''} As of ${esc(report.generated_on)}.</p>
<ul class="totals">${cats.map(([k, t, tip], i) => `<li class="t${i}" title="${esc(tip)}"><span class="n">${report.totals[k]}</span>${esc(t)}</li>`).join('')}</ul>
<div class="table-wrap"><table class="fleet"><caption class="vh">Sample projects</caption><thead><tr><th scope="col">Project</th><th scope="col">Type</th><th scope="col" title="100 minus points for each finding; 100 = nothing to fix">Risk score</th>${cats.map(([, t, tip]) => `<th scope="col" title="${esc(tip)}">${esc(t)}</th>`).join('')}${report.estimate ? '<th scope="col" title="Upgrade work estimated from rules and counts (a day is 8 hours)">Estimated work</th>' : ''}</tr></thead>
<tbody>
${rows}
</tbody></table></div>
<div class="two">
<div><h3>Riskiest findings</h3><ol class="top">
${top}
</ol></div>
<div><h3>Next 12 months</h3><ul class="timeline">
${tl}
</ul></div>
</div>
</section>

<section class="final">
<h2>Start with your own clients</h2>
<p>Free to start, no card. Add your clients' repositories and websites, then open the Fleet report.</p>
<p class="cta-row"><a class="cta" href="${start}" title="Create a free account and open the Fleet report (no card)">Start free</a></p>
</section>
</main>
<footer class="foot"><p class="disclaimer">Not affiliated with, endorsed by or sponsored by the services named here. The sample studio and its clients are made up.</p><p><a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a></p></footer>
</body>
</html>
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = sampleReport();
  writeFileSync(join(root, 'public', 'for-agencies.html'), agenciesPage(report));
  mkdirSync(join(root, 'public', 'for-agencies'), { recursive: true });
  const pdf = fleetPdf(report, { company: STUDIO, accent: '#7c3aed', logo: null }, { sample: true });
  writeFileSync(join(root, 'public', 'for-agencies', 'sample-fleet-report.pdf'), pdf);
  const site = sitePdf(sampleSite(SAMPLE_DATE), { company: STUDIO, accent: '#7c3aed', logo: null }, SAMPLE_DATE, { sample: true });
  writeFileSync(join(root, 'public', 'for-agencies', 'sample-client-report.pdf'), site);
  console.log(`for-agencies.html and sample-fleet-report.pdf (${pdf.length} bytes) written`);
}
