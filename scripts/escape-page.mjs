// Row 6103: writes public/how-to-escape-a-dead-api.html (scriptsold.com/how-to-escape-a-dead-api), episode 2 of the
// "How to" series: the same spray-painted title wall and fox crew as How to Rob a Brand (MentionFox), on a green wall.
// The escape plan is four real Scriptsold steps (Scan, Prescience, Fix-it, the move-to suggestions), and the try box runs
// the same free check as /prescience in the page (public/how-to-escape-a-dead-api/escape.js). Our own art only
// (public/how-to-escape-a-dead-api/*.jpg, drawn for this page); no outside fonts, scripts or styles.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PATH = '/how-to-escape-a-dead-api';
export const DIR = 'how-to-escape-a-dead-api';
const URL_ = `https://scriptsold.com${PATH}`;

// [art, alt, step title, words, link, link text, link tooltip]
export const STEPS = [
  ['e02-blueprint.jpg', 'The planner, in a fox mask and an orange jumpsuit, traces a route on the prison blueprint while the crew looks on',
    'Step 1: case the cell', 'Find every API, SDK and package your code leans on, and which of them are already ending. The Scan reads a repository, a dependency file or a website in your browser; only package names and versions are looked up.',
    '/scan/', 'Scan your code', 'Find every API, SDK and package your code depends on, and which are ending'],
  ['e01-breakout.jpg', 'The four fox-masked crew members break through the wall of a cell marked deprecated',
    'Step 2: read the guard schedule', 'Know when the door closes. Prescience gives each API, runtime and package its chance of breaking within 6, 12 and 24 months, sorted by what breaks first, with the dated source behind each one.',
    '/prescience', 'See what dies first', 'Prescience: the chance each thing breaks within 6, 12 and 24 months'],
  ['e03-tunnel.jpg', 'The inside man lies in a lamp-lit tunnel typing on a laptop',
    'Step 3: dig the tunnel', 'Turn on Fix-it for a repository in Projects and Scriptsold opens one pull request with the fix, on its own scriptsold/fix branch. It never merges, never writes your default branch and never force-pushes: you review it like any other.',
    '/github', 'Set up Fix-it', 'The Scriptsold GitHub App: a check on every push, and Fix-it pull requests when you turn them on'],
  ['e04-getaway.jpg', 'The wheelman holds the door of a getaway car as the crew runs from the prison wall at dawn',
    'Step 4: the getaway car', 'Every dead or dying API comes with where to move, when its owner names a successor. Save the project and it is checked every week, with one email when something new needs you.',
    '/projects/', 'Watch my project', 'Save a project and have it checked every week'],
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function escapeHtml() {
  const steps = STEPS.map(([img, alt, title, words, href, text, tip], i) => `<li class="step${i % 2 ? ' flip' : ''}">
<img src="/${DIR}/${img}" alt="${esc(alt)}" title="${esc(alt)}" width="1024" height="${img === 'e01-breakout.jpg' ? 710 : 1024}" loading="lazy">
<div><h3>${esc(title)}</h3><p>${esc(words)}</p><p><a class="go" href="${href}" title="${esc(tip)}">${esc(text)}</a></p></div></li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>How to Escape a Dead API: a prison break in four steps, for your code | Scriptsold</title>
<meta name="description" content="An API your code depends on is ending. Find it, read when the door closes, dig the tunnel with a reviewed pull request and leave in the right getaway car. Try it free on your repository or dependency file, no sign-up.">
<link rel="canonical" href="${URL_}">
<meta property="og:type" content="website">
<meta property="og:title" content="How to Escape a Dead API">
<meta property="og:description" content="A prison break in four steps, for your code. Paste a repository or a dependency file and see what is locked in a dying API, and where to move.">
<meta property="og:url" content="${URL_}">
<meta property="og:image" content="https://scriptsold.com/${DIR}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://scriptsold.com/${DIR}/og.png">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/${DIR}/escape.css">
<script src="/scan/ph.js" defer></script>
</head>
<body class="escape">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
<nav aria-label="Main"><ul><li><a href="/scan/" title="Scan code, dependency files, a repository or a website">Scan</a></li><li><a href="/prescience" title="What in your code dies first, and when">Prescience</a></li><li><a href="/projects/" title="Your saved projects, checked every week">Projects</a></li></ul></nav></div></header>
<main id="main-content">
<section class="wall">
<picture><source media="(max-width: 700px)" srcset="/${DIR}/title-wall-phone.jpg"><img src="/${DIR}/title-wall-desktop.jpg" alt="How to escape a dead API, sprayed on a green brick wall. A prison break in four steps, for your code." title="How to Escape a Dead API: episode 2 of the How to series" width="1600" height="700"></picture>
<h1 class="vh">How to escape a dead API</h1>
</section>
<p class="lead">Somewhere in your code is an API whose owner has already set the date. You will not hear the door close: one morning the calls just fail. Here is the way out, in four steps, all of them real and the first one free.</p>

<section class="try" aria-labelledby="try-h">
<h2 id="try-h">Who is locked in? Find out now.</h2>
<form id="ef" class="pf" data-ph-box="escape" novalidate>
<label for="repo" class="field-label">Public repository address</label>
<input id="repo" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repository" title="A public GitHub, GitLab, Bitbucket or Azure DevOps repository. It is read from this page; only package names and versions are looked up.">
<p class="or">or</p>
<label for="deps" class="field-label">A dependency file</label>
<textarea id="deps" rows="7" spellcheck="false" autocomplete="off" placeholder="Paste a package.json, requirements.txt, go.mod, Gemfile.lock, composer.json, pom.xml or an SBOM..." title="Paste a dependency file or an SBOM. It is read in this page; only package names and versions are looked up."></textarea>
<div class="row">
<button type="submit" id="go" class="go" title="Find what in this code is locked in a dying API">Plan my escape</button>
<button type="button" id="sample" class="ghost" title="Fill in a sample package.json and run it">Try the sample</button>
</div>
<p class="muted small">Free, no sign-up. Code never leaves this page: only package names and versions are looked up, the same as the Scan page.</p>
</form>
<div id="out" class="out" aria-live="polite" hidden>
<p id="status" class="muted" role="status"></p>
<div id="big" class="big"></div>
<div id="cars"></div>
<div id="lanes"></div>
<p id="next" class="row" hidden></p>
</div>
</section>

<section class="plan" aria-labelledby="plan-h">
<h2 id="plan-h">The escape plan</h2>
<ol class="steps">
${steps}
</ol>
</section>

<section class="clean" aria-labelledby="clean-h">
<h2 id="clean-h">A clean escape</h2>
<ul>
<li>Every end date and every sign links to the owner's own notice or record, with the day it was read.</li>
<li>A chance is not a promise: it says how often things with the same signs went away in that time.</li>
<li>Nothing is changed in your code unless you turn Fix-it on, and then only as a pull request you review.</li>
</ul>
<p class="muted small">Episode 1 of the How to series is How to Rob a Brand, on our sister site: <a href="https://mentionfox.com/how-to-rob-a-brand" title="How to Rob a Brand (Legally), on MentionFox: find the customers your competitors are losing">mentionfox.com/how-to-rob-a-brand</a>.</p>
</section>
</main>
<footer class="foot"><p class="muted small">Not affiliated with, endorsed by or sponsored by the companies whose APIs and packages are named here. The characters are our own. <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a>.</p></footer>
<script type="module" src="/${DIR}/escape.js"></script>
</body>
</html>
`;
}

export function escapeAssets() {
  return { [`${DIR}.html`]: escapeHtml() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [f, html] of Object.entries(escapeAssets())) writeFileSync(join(root, 'public', f), html);
  console.log(`public/${DIR}.html written`);
}
