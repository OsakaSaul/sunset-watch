// Row 6067: writes public/prescience.html (scriptsold.com/prescience): paste a dependency file, an SBOM or a repository
// address and see what dies for sure, what is likely and what is safe for now, with the chance for 6, 12 and 24 months.
// The work runs in the page (public/prescience/prescience.js); this page holds the words, the method and the back-test
// numbers, read from data/forecast-backtest.json so the page never says more than the back-test found.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { METHOD, pct } from '../public/scan/forecast.js';
import { WEIGHTS } from '../public/scan/forecast-weights.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function backtestLines(b) {
  const m = b.models;
  const a = b.apis;
  const c = b.control;
  return [
    `AI model retirements (${m.n} with a notice date on record): ${m.by_window['6_months_before'].warned} were in "Dies for sure" or "Likely" 6 months before they ended (${m.by_window['6_months_before'].hit_rate_pct}%), ${m.by_window['12_months_before'].warned} were 12 months before (${m.by_window['12_months_before'].hit_rate_pct}%). The median notice came ${m.lead_days_median} days ahead, so a year out there is mostly nothing to see yet.`,
    `Shut-down APIs with an SDK package (${a.n}), replayed with the one sign that has a dated history, months without a release: ${a.by_window['12_months_before'].warned} were flagged 12 months before (${a.by_window['12_months_before'].warned_pct}%), ${a.by_window['6_months_before'].warned} were 6 months before (${a.by_window['6_months_before'].warned_pct}%), and none reached 50%. That sign alone is weak; the notice dates do the real work.`,
    `False alarms: of ${c.n} official SDKs of vendors still alive today, replayed two years back, ${c.false_alarms} would have been flagged (${c.false_alarm_pct}%).`,
    b.not_replayed,
  ];
}

export function prescienceHtml(b) {
  const lines = backtestLines(b).map((l) => `<li>${esc(l)}</li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prescience: what in your code dies first, and when | Scriptsold</title>
<meta name="description" content="Paste a dependency file, an SBOM or a repository address. See what dies for sure, what is likely to and what is safe for now, with the chance for 6, 12 and 24 months and the dated source behind each one. Free, no sign-up.">
<link rel="canonical" href="https://scriptsold.com/prescience">
<meta property="og:type" content="website">
<meta property="og:title" content="Prescience: what in your code dies first, and when">
<meta property="og:description" content="The chance each API, runtime and package you use stops working within 6, 12 and 24 months, sorted by what breaks first. The API must flow.">
<meta property="og:url" content="https://scriptsold.com/prescience">
<meta property="og:image" content="https://scriptsold.com/prescience/og/plain.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://scriptsold.com/prescience/og/plain.png">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/prescience/prescience.css">
<script src="/scan/ph.js" defer></script>
</head>
<body class="prescience">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
<nav aria-label="Main"><ul><li><a href="/scan/" title="Scan code, dependency files, a repository or a website">Scan</a></li><li><a href="/projects/" title="Your saved projects, checked every week">Projects</a></li></ul></nav></div></header>
<main id="main-content">
<section class="hero">
<p class="eyebrow">Prescience</p>
<h1>What in your code dies first?</h1>
<p class="tagline">The API must flow.</p>
<figure class="pv" aria-label="How a result is laid out: what ends inside 6, 12 and 24 months">
<svg viewBox="0 0 640 150" role="img" aria-labelledby="pv-t"><title id="pv-t">A result sorts everything into three lanes on a 24-month line: dies for sure, likely, safe for now</title>
<line x1="20" y1="120" x2="620" y2="120" stroke="#9aa3b5" stroke-width="2"/>
<g font-size="13" fill="#5b6475" text-anchor="middle"><text x="20" y="142">Today</text><text x="170" y="142">6 months</text><text x="320" y="142">12 months</text><text x="620" y="142" text-anchor="end">24 months</text></g>
<g stroke="#9aa3b5"><line x1="170" y1="114" x2="170" y2="126"/><line x1="320" y1="114" x2="320" y2="126"/><line x1="618" y1="114" x2="618" y2="126"/></g>
<rect x="20" y="18" width="200" height="24" rx="6" fill="#c0392b"/><text x="30" y="35" font-size="13" fill="#fff">Dies for sure: an end date is set</text>
<rect x="20" y="50" width="420" height="24" rx="6" fill="#e67e22"/><text x="30" y="67" font-size="13" fill="#fff">Likely: no date yet, strong signs</text>
<rect x="20" y="82" width="600" height="24" rx="6" fill="#7f8c8d"/><text x="30" y="99" font-size="13" fill="#fff">Safe for now: a sign, but not much</text>
</svg></figure>
<p class="lead">Paste a dependency file, an SBOM or a public repository address. Every API, runtime and package gets its chance of breaking within 6, 12 and 24 months, sorted by what breaks first, with the dated source behind each one. Free, no sign-up.</p>
<form id="pf" class="pf" data-ph-box="prescience" novalidate>
<label for="repo" class="field-label">Public repository address</label>
<input id="repo" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repository" title="A public GitHub, GitLab, Bitbucket or Azure DevOps repository. It is read from this page; only package names and versions are looked up.">
<p class="or">or</p>
<label for="deps" class="field-label">A dependency file or an SBOM</label>
<textarea id="deps" rows="9" spellcheck="false" autocomplete="off" placeholder="Paste a package.json, requirements.txt, pyproject.toml, go.mod, Gemfile.lock, composer.json, pom.xml, Dockerfile, or a CycloneDX or SPDX JSON SBOM..." title="Paste a dependency file or an SBOM. It is read in this page; only package names and versions are looked up."></textarea>
<div class="row">
<button type="submit" id="go" class="go" title="Work out what dies first">See what dies first</button>
<button type="button" id="sample" class="ghost" title="Fill in a sample package.json and run it">Try the sample</button>
</div>
<p class="muted small" id="pf-note">Code never leaves this page. Only package names and versions are looked up, the same as the Scan page.</p>
</form>
</section>
<p id="shared" class="shared" hidden></p>
<section id="out" class="out" aria-live="polite" hidden>
<p id="status" class="muted" role="status"></p>
<div id="big" class="big"></div>
<div id="lanes"></div>
<div id="share" class="share" hidden>
<p class="share-line" id="share-line"></p>
<div class="row">
<button type="button" id="copy" class="ghost" title="Copy a link to this result">Copy the link</button>
<a id="card" class="ghost" href="/prescience/og/plain.png" download title="Download the share card picture">Download the card</a>
<a class="go" href="/projects/" target="_blank" rel="noopener" title="Save it as a project: checked every week, one email when something changes (opens Projects in a new tab)">Watch it every week</a>
</div>
</div>
</section>

<section class="how" id="method">
<details id="method-d"><summary title="The rules behind every chance, and how they did on things that really died"><h2>How the chances are worked out</h2></summary>
<p>${esc(METHOD)}</p>
<p>Three lanes. <strong>Dies for sure</strong>: a published end date inside 24 months, or it already ended. <strong>Likely</strong>: no date yet, but the signs put the 24-month chance at ${esc(pct(WEIGHTS.lanes.likely))} or more. <strong>Safe for now</strong>: some sign, but not much. Things with no sign at all are counted, not listed.</p>
<h3>How it did on things that really died</h3>
<p>Run on ${esc(b.run_on)} with ${esc(b.model)}: the same rules, replayed on the dates before each shutdown.</p>
<ul class="bt">
${lines}
</ul>
<p class="muted small">A chance is not a promise. It says how often things with the same signs went away in that time. Vendors move dates, and some never announce.</p>
</details>
</section>

<section class="more">
<h2>Keep watching it</h2>
<p>A forecast is for today. Save the repository or the file as a project and it is checked every week, with the same lanes on the project page, the shared page and the PDF, and one email when something new needs attention.</p>
<p class="row"><a class="go" href="/projects/" title="Save a project and have it checked every week">Watch my project</a> <a class="ghost" href="/scan/" title="The full scan: API calls in your code, vulnerabilities and fixes">Full scan</a></p>
</section>
</main>
<footer class="foot"><p class="muted small">Not affiliated with, endorsed by or sponsored by the companies whose APIs and packages are named here. <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a>.</p></footer>
<script type="module" src="/prescience/prescience.js"></script>
</body>
</html>
`;
}

export function prescienceAssets() {
  const b = JSON.parse(readFileSync(join(root, 'data', 'forecast-backtest.json'), 'utf8'));
  return { 'prescience.html': prescienceHtml(b) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [f, html] of Object.entries(prescienceAssets())) writeFileSync(join(root, 'public', f), html);
  console.log('public/prescience.html written');
}
