// Row 5920 (2026-12-19): the Scriptsold suite home, built at scriptsold.com/home/ while the Kiroween build keeps
// scriptsold.com/ until judging ends (2027-01-29). noindex until the swap (docs/home-swap.md).
// The scan box is the Scan page's own form, cut from public/scan/index.html on every build, so the two never drift;
// it runs the same /scan/scan.js. Only the note under it is reworded (no outside source names on this page).
// Examples come from data/registry.json (each one is a dated, sourced entry); nothing on the page is typed by hand
// that the registry already knows.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainNav } from '../src/lib/main-nav.js';   // release 12-23: one menu

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

export const HOME_NOTE = 'For dependency files, only package names and version numbers reach our server, to check end-of-life and deprecation dates. Nothing is stored. A website scan reads one public page (robots.txt respected) and keeps the result for its shareable page; one new website scan a day per network.';

// The Scan page's form, finished example, results area and card template; only the first line of "How we read it" is reworded.
export function scanBlock(scanHtml) {
  const start = scanHtml.indexOf('<form id="scan-form"');
  const endTag = '</template>';
  const end = scanHtml.indexOf(endTag, start);
  if (start < 0 || end < 0) throw new Error('home-page: the scan form was not found in public/scan/index.html');
  let block = scanHtml.slice(start, end + endTag.length);
  block = block.replace(/(<details id="how-read"[\s\S]*?<\/summary>\n<p>)[\s\S]*?(<\/p>)/, `$1${esc(HOME_NOTE)}$2`);
  if (!block.includes(HOME_NOTE.slice(0, 40).replace(/&/g, '&amp;'))) throw new Error('home-page: the scan note was not replaced');
  return block;
}

// One real example per kind of finding, from the registry (ids chosen; dates and names read from it).
export function examples(registry) {
  const pick = (id) => {
    const a = registry.apis.find((x) => x.id === id);
    if (!a) throw new Error(`home-page: ${id} is not in the registry`);
    return a;
  };
  const dead = pick('proxycurl');
  const soon = pick('google-custom-search');
  const moved = pick('x-v11-search');
  return [
    { kind: 'Shut down', cls: 'k-dead', title: dead.name, line: `Ended ${longDate(dead.date)}. ${dead.summary}`, href: `https://watch.scriptsold.com/graveyard/${dead.id}/`, tip: `The ${dead.name} shutdown: what happened, the vendor's notice and what replaces it` },
    { kind: 'Shutting down', cls: 'k-soon', title: soon.name, line: `Ends ${longDate(soon.date)}. ${soon.summary}`, href: 'https://watch.scriptsold.com/calendar/', tip: 'Every announced API end date, soonest first' },
    { kind: 'Deprecated', cls: 'k-moved', title: moved.name, line: moved.summary, href: 'https://watch.scriptsold.com/graveyard/', tip: 'All dead and dying APIs, with the ones still waiting for a date' },
    { kind: 'End of life', cls: 'k-eol', title: 'Node.js 18', line: 'Its end of life was 30 April 2025: no more security fixes. A package.json, .nvmrc or Dockerfile that pins it is flagged with the date.', href: '/scan/', tip: 'Scan a dependency file for runtimes past end of life' },
    { kind: 'Vulnerable', cls: 'k-vuln', title: 'lodash below 4.17.21', line: 'Versions before 4.17.21 have a published command-injection advisory (CVE-2021-23337). A lockfile that pins one is flagged with the advisory.', href: '/scan/', tip: 'Scan a lockfile for packages with published security advisories' },
  ];
}

const card = (e) => `<li class="ex ${e.cls}"><a href="${esc(e.href)}" title="${esc(e.tip)}"><span class="ex-kind">${esc(e.kind)}</span><strong>${esc(e.title)}</strong><span class="ex-line">${esc(e.line)}</span></a></li>`;

const MCP_SNIPPET = `{
  "mcpServers": {
    "scriptsold": { "type": "http", "url": "https://scriptsold.com/mcp" }
  }
}`;
const ACTION_SNIPPET = `# .github/workflows/scriptsold.yml
name: Dead API check
on: [pull_request]
permissions:
  contents: read
  pull-requests: write
  security-events: write
jobs:
  scriptsold:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: OsakaSaul/scriptsold-action@v0.1.2
        with:
          fail-on: scheduled`;
const CLI_SNIPPET = 'npx github:OsakaSaul/scriptsold-action scan .';

const snippet = (id, label, code, tip) => `<div class="snip"><div class="snip-head"><span>${esc(label)}</span><button type="button" class="copy" data-copy="${id}" title="${esc(tip)}" aria-label="Copy: ${esc(tip)}">Copy</button></div><pre id="${id}"><code>${esc(code)}</code></pre></div>`;

export function homePage(scanHtml, registry) {
  const published = registry.apis.length;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scriptsold: your APIs die, your code doesn't have to</title>
<meta name="description" content="Find the dead and dying APIs in your code, with the vendor's dated notice and the call that replaces each one. Free scan for developers, in your browser.">
<meta name="robots" content="noindex">
<link rel="canonical" href="https://scriptsold.com/">
<link rel="icon" href="/home/favicon.ico" sizes="32x32">
<link rel="icon" href="/home/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/home/icon-192.png">
<meta property="og:type" content="website">
<meta property="og:title" content="Scriptsold: find the dead APIs in your code">
<meta property="og:description" content="The vendor's dated notice and the call that replaces each one. Free scan for developers.">
<meta property="og:url" content="https://scriptsold.com/">
<meta property="og:image" content="https://scriptsold.com/home/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Scriptsold: a gravestone with a code sign and a green crack. Find the dead APIs in your code. Get the call that replaces them.">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/scan/scan.css">
<link rel="stylesheet" href="/home/home.css">
</head>
<body class="home">
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="bar">
<div class="bar-in">
<p class="brand"><a href="/home/" title="Scriptsold home page" aria-label="Scriptsold: home page">Scriptsold</a></p>
${mainNav('')}
</div>
</header>
<main id="main-content">
<section class="hero" aria-labelledby="hero-h">
<p class="motto">Your APIs die. Your code doesn't have to.</p>
<h1 id="hero-h">For developers: find the dead APIs in your code and get the call that replaces them</h1>
</section>

<section class="scanbox" aria-label="Scan now, free">
${scanBlock(scanHtml)}
</section>
<p class="next"><a class="cta" href="/scan/?example=1" title="Opens the Scan page and runs a real scan of a short example, so you see a whole result">See the demo: a real scan of an example</a> <a href="/projects/" title="Sign in with your email: no card, no password. One watched project is free">Start free</a> with your email to keep a scan and be told when something changes.</p>

<section class="why" aria-labelledby="why-h">
<h2 id="why-h">What you get</h2>
<p class="lede">Scriptsold finds the calls in your code to APIs that have shut down or are about to, shows the vendor's own dated notice, and hands you the replacement call. Your code stays in your browser.</p>
<ul class="moat" aria-label="Why Scriptsold">
<li title="Every finding links the vendor's own notice and the date it gives"><strong>Dated proof</strong> Each dead API comes with the vendor's notice and its date, never a guess.</li>
<li title="Replacement options with the fields each one covers, and rewritten code"><strong>The fix, not just the alarm</strong> What replaces it, which fields come back, and the new call in JavaScript, Python or curl.</li>
<li title="Pasted code is scanned in this page and never uploaded"><strong>Code stays with you</strong> The scan runs in this page. Nothing you paste is uploaded.</li>
<li title="An email when a date is announced or changes, before the switch-off"><strong>Early warning</strong> Watch an API and get an email when its end date is announced or moves.</li>
</ul>
</section>

<section aria-labelledby="finds-h" class="band">
<h2 id="finds-h">What it finds</h2>
<p class="sub">Real cases from the ${published} dated entries we track. Each links its page.</p>
<ul class="examples">
${examples(registry).map(card).join('\n')}
</ul>
</section>

<section aria-labelledby="fix-h" class="band two">
<div>
<h2 id="fix-h">Fix it</h2>
<p>For every dead call: the vendor's own successor, other options with the fields each one covers and the ones it cannot fill, and how big the change is (drop-in, small change or rewrite). Where a one-call replacement takes the same input, the scan writes the new call for you.</p>
<p><a class="cta" href="https://watch.scriptsold.com/migrate/" title="Step-by-step guides from a dead API to the replacement its vendor names">Migration guides</a></p>
</div>
<div>
<h2 id="watch-h">Watch</h2>
<p>Pick the APIs you depend on, confirm your address once, and get one email per change: a new end date, a date that moves, a shutdown. Each email links the source and the replacement.</p>
<p><a class="cta" href="https://watch.scriptsold.com/" title="Sunset Watch: choose APIs and get an email before they shut down">Start watching</a></p>
</div>
</section>

<section aria-labelledby="agents-h" class="band">
<h2 id="agents-h">For coding agents and CI</h2>
<p class="sub">The same checks where your code is written and merged. Free, no key.</p>
<div class="snips">
<div><h3>MCP server</h3><p>Your coding agent asks whether an API is dead, what replaces it, and gets the rewritten call. Add this to its MCP settings:</p>${snippet('snip-mcp', 'MCP settings (JSON)', MCP_SNIPPET, 'Copy the MCP server settings')}</div>
<div><h3>GitHub Action</h3><p>Fails a pull request that adds a dead or dying API, with one comment and code scanning alerts.</p>${snippet('snip-action', '.github/workflows/scriptsold.yml', ACTION_SNIPPET, 'Copy the GitHub Action workflow')}</div>
<div><h3>Command line</h3><p>Scan a folder on your own machine. Your code is read locally and never sent.</p>${snippet('snip-cli', 'Terminal', CLI_SNIPPET, 'Copy the command')}</div>
</div>
</section>

<section aria-labelledby="more-h" class="band links">
<h2 id="more-h">Browse the record</h2>
<ul class="tiles">
<li><a href="https://watch.scriptsold.com/graveyard/" title="Every dead and dying API with a dated notice and its replacements"><strong>API Graveyard</strong><span>Every shutdown we can source, with what replaces it.</span></a></li>
<li><a href="https://watch.scriptsold.com/calendar/" title="Announced API end dates, soonest first"><strong>Sunset Calendar</strong><span>Coming end dates, soonest first.</span></a></li>
<li><a href="https://watch.scriptsold.com/sunset-calendar.ics" title="Add the shutdown dates to your calendar app (iCal feed)"><strong>Add to your calendar</strong><span>One feed with every dated shutdown.</span></a></li>
</ul>
</section>
<p class="disclaimer">Not affiliated with, endorsed by or sponsored by the services named here.</p>
<p class="muted small">Scriptsold's MCP server is <a href="https://glama.ai/mcp/connectors/io.github.OsakaSaul/scriptsold" target="_blank" rel="noopener" title="The Scriptsold MCP server on Glama, the directory of MCP servers">listed on Glama</a>. What is new: <a href="/changelog" title="What changed in Scriptsold, by date">Changelog</a>.</p>
</main>
<script type="module" src="/scan/scan.js"></script>
<script type="module" src="/home/home.js"></script>
</body>
</html>
`;
}

export function homeAssets() {
  return { 'home/index.html': homePage(read('public', 'scan', 'index.html'), JSON.parse(read('data', 'registry.json'))) };
}
