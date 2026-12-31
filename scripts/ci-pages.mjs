// Row 5970 (2026-12-19): scriptsold.com/ci/ (copy-paste set-up for every CI and for commit hooks) and scriptsold.com/bot
// (what ScriptsoldBot, the monthly notice-page checker, reads and how to keep it out).
// The /ci/ snippets are read from cli/action/docs/ci.md (the same text the scriptsold-action repository ships as
// docs/ci.md), so the page and the docs cannot drift apart. The build never fetches anything.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USER_AGENT, MAX_BODY_BYTES, MAX_REDIRECTS, TIMEOUT_MS } from '../src/jobs/recheck.js';
import { mainNav } from '../src/lib/main-nav.js';   // release 12-23: one menu
import { followReplacement } from '../src/lib/retirements.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ORIGIN = 'https://scriptsold.com';

// [tab id, tab label, tooltip, docs heading]
const TABS = [
  ['pre-commit', 'pre-commit', 'The pre-commit framework: block a commit that adds a dead API call', 'pre-commit'],
  ['husky', 'husky', 'A husky git hook that scans what is staged', 'husky'],
  ['lint-staged', 'lint-staged', 'lint-staged: pass the staged files to the scan', 'lint-staged'],
  ['gitlab', 'GitLab', 'GitLab CI/CD: include the Scriptsold component', 'GitLab CI/CD'],
  ['bitbucket', 'Bitbucket', 'Bitbucket Pipelines: a step on pull requests and main', 'Bitbucket Pipelines'],
  ['azure', 'Azure', 'Azure Pipelines: a script step with the report kept as an artifact', 'Azure Pipelines'],
  ['jenkins', 'Jenkins', 'A Jenkinsfile stage with the report archived', 'Jenkins'],
];

// The first fenced block under each "### heading" of the docs, and the paragraph after it (if any).
export function snippetsFromDocs(md) {
  const out = {};
  const parts = String(md).replace(/\r\n/g, '\n').split(/^### /m).slice(1);
  for (const p of parts) {
    const heading = p.slice(0, p.indexOf('\n')).trim();
    const m = p.match(/```([a-z]*)\n([\s\S]*?)```\n*([^\n#`][^\n]*)?/);
    if (m) out[heading] = { lang: m[1], code: m[2].replace(/\n$/, ''), note: (m[3] || '').trim() };
  }
  return out;
}

// Inline markdown in a docs note: `code` only; links and emphasis are not used there.
const noteHtml = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

function frame({ title, description, path, body, scripts = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${ORIGIN}${path}">
<link rel="stylesheet" href="/package/styles.css">
<link rel="stylesheet" href="/package/package.css">
<link rel="stylesheet" href="/ci/ci.css">
</head>
<body class="pkg">
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="bar">
<div class="bar-in">
<p class="brand"><a href="/scan/" title="Scriptsold: scan your code for dead APIs and deprecated packages" aria-label="Scriptsold: scan your code">Scriptsold</a></p>
${mainNav('')}
</div>
</header>
<main id="main-content">
${body}
</main>
<footer class="ci-foot"><p><a href="/bot" title="What ScriptsoldBot reads and how to keep it out" aria-label="ScriptsoldBot: what it reads and how to keep it out">ScriptsoldBot</a> · <a href="https://watch.scriptsold.com/privacy" title="What Scriptsold stores and for how long" aria-label="Privacy: what Scriptsold stores and for how long">Privacy</a> · <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a></p></footer>
${scripts}</body>
</html>
`;
}

export function ciPage(md) {
  const s = snippetsFromDocs(md);
  const missing = TABS.filter(([, , , h]) => !s[h]).map(([, , , h]) => h);
  if (missing.length) throw new Error(`ci page: docs/ci.md has no code block under: ${missing.join(', ')}`);
  const tabs = TABS.map(([id, label, tip], i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''} title="${esc(tip)}" aria-label="${esc(`${label}: ${tip}`)}">${esc(label)}</button>`).join('');
  const panels = TABS.map(([id, label, tip, h], i) => `<section role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}>
<p class="muted">${esc(tip)}.</p>
<div class="snip"><button type="button" class="copy" data-copy="code-${id}" title="Copy this ${esc(label)} set-up to the clipboard" aria-label="Copy: copy this ${esc(label)} set-up to the clipboard">Copy</button>
<pre><code id="code-${id}">${esc(s[h].code)}</code></pre></div>
${s[h].note ? `<p>${noteHtml(s[h].note)}</p>` : ''}
</section>`).join('\n');
  const body = `<h1>Scriptsold in your CI and before every commit</h1>
<p class="sub">The same check everywhere: <code>npx scriptsold scan .</code> fails when code calls an API that has shut down, or one ending within 90 days, and when a runtime is past its end of life. Your code is read where it runs and never sent anywhere.</p>
<div class="tabs" role="tablist" aria-label="Where to run the check">${tabs}</div>
${panels}
<h2>GitHub</h2>
<p>The <a href="https://github.com/OsakaSaul/scriptsold-action" title="The Scriptsold GitHub Action: pull request comment, job summary and code scanning alerts" aria-label="GitHub Action: pull request comment, job summary and code scanning alerts">Scriptsold GitHub Action</a> adds a pull request comment, a job summary and code scanning alerts on the lines. Only here for AI models? <a href="/ci/retired-ai-model-check/" title="The workflow that fails when code calls a retired AI model">The check for retired AI models</a>.</p>
<h2>Options</h2>
<ul class="compact">
<li><code>--fail-on ended</code>: fail only on APIs and runtimes that already ended. <code>scheduled</code> (the default) also fails on ones ending within <code>--days</code> (90). <code>deprecated</code> also fails on deprecated packages.</li>
<li><code>--files a.js b.py</code> scans only those files; <code>--staged</code> scans the staged copy of staged files.</li>
<li><code>--offline</code> skips the end-of-life check, so nothing at all is sent. Without it, only package names, versions and runtime versions go to scriptsold.com.</li>
<li>Exit code 0: nothing fails. 1: a finding fails the build. 2: the command could not run. Ignore paths in <code>.scriptsoldignore</code>.</li>
</ul>
<p><a class="cta" href="/scan/" title="Paste code or a manifest and see what the check would find, before you set anything up">Try it on your code first</a></p>`;
  return frame({ title: 'Scriptsold in GitLab, Bitbucket, Azure, Jenkins and pre-commit | Scriptsold', description: 'Copy-paste set-up for the Scriptsold dead API check in pre-commit, husky, lint-staged, GitLab CI/CD, Bitbucket Pipelines, Azure Pipelines and Jenkins.', path: '/ci/', body, scripts: '<script type="module" src="/ci/ci.js"></script>\n' });
}

export function botPage(apiCount) {
  const body = `<h1>ScriptsoldBot</h1>
<p class="sub">ScriptsoldBot is the checker that reads the vendor notice pages behind the Scriptsold list of dead and dying APIs. It identifies itself as:</p>
<pre><code>${esc(USER_AGENT)}</code></pre>
<h2>What it reads</h2>
<ul class="compact">
<li>Only the notice pages the list cites as sources: ${apiCount} pages, each one a vendor's own shutdown, end-of-life or move announcement. It does not follow links on them, crawl a site, submit forms, run scripts, sign in or keep cookies.</li>
<li>First, the site's <code>/robots.txt</code>, once per site per check.</li>
</ul>
<h2>How often</h2>
<ul class="compact">
<li>Once a month, starting on the 1st at 03:00 UTC, each notice page is read once. At most one page every 5 minutes, across all sites.</li>
<li>At most ${MAX_REDIRECTS} redirects, https only; at most ${Math.round(MAX_BODY_BYTES / 1024)} KB of a page; a ${Math.round(TIMEOUT_MS / 1000)} second time limit.</li>
<li>An answer of 429, or any Retry-After header, ends that page's check until the next month. Nothing is retried.</li>
<li>Now and then the person who runs the list reads a notice page again by hand, under the same name and also obeying robots.txt.</li>
</ul>
<h2>What happens with it</h2>
<p>A page that has gone, moved or changed only tells the person who runs the list to read it again. The check never changes a date or a status by itself and never alerts anyone.</p>
<h2>Keep it out</h2>
<p>ScriptsoldBot follows robots.txt (RFC 9309). To keep it off a whole site:</p>
<pre><code>User-agent: ScriptsoldBot
Disallow: /</code></pre>
<ul class="compact">
<li>Rules for ScriptsoldBot win over rules for <code>*</code>. The old name, SunsetWatch, is honoured too.</li>
<li>If robots.txt answers with a server error or does not answer, the page is not read that month.</li>
<li>A page it may not read is left out of the check; the list then keeps the source as last read by a person.</li>
</ul>
<h2>Contact</h2>
<p><a href="mailto:hello@scriptsold.com" title="Write to the person who runs Scriptsold" aria-label="hello@scriptsold.com: write to the person who runs Scriptsold">hello@scriptsold.com</a></p>`;
  return frame({ title: 'ScriptsoldBot: what it reads and how to keep it out | Scriptsold', description: 'ScriptsoldBot reads the vendor notice pages behind the Scriptsold list once a month and obeys robots.txt. What it reads, how often, and how to keep it out.', path: '/bot', body });
}

// Row 6010: scriptsold.com/runtime/ (Runtime Watch setup). Snippets come from runtime/README.md, the README the
// scriptsold-runtime repository ships (scripts/export-runtime.mjs), so the page and the package cannot drift apart.
const RUNTIME_TABS = [
  ['node', 'Node', "Node 18 or later: fetch, undici and everything built on them, through Node's own diagnostics channel", 'Node'],
  ['axios', 'axios', 'axios: one response interceptor', 'axios'],
  ['python', 'Python', 'Python 3.8 or later: every requests session and httpx client', 'Python'],
  ['workers', 'Cloudflare Workers', 'Cloudflare Workers: a watched fetch, reports sent with waitUntil', 'Cloudflare Workers'],
  ['vercel-edge', 'Vercel Edge', 'Vercel Edge Functions and Middleware: the same watched fetch', 'Vercel Edge and Middleware'],
  ['vercel-drain', 'Vercel log drain', 'No report from your code: the watcher prints a line and a Vercel log drain forwards it', 'Vercel log drain'],
  ['webhook', 'Sentry / Datadog', 'Any webhook from a log or error service', 'Sentry, Datadog and other webhooks'],
  ['direct', 'Your own code', 'Send a report yourself, in any language', 'Report directly'],
];

export function runtimePage(md) {
  const s = snippetsFromDocs(md);
  const missing = RUNTIME_TABS.filter(([, , , h]) => !s[h]).map(([, , , h]) => h);
  if (missing.length) throw new Error(`runtime page: runtime/README.md has no code block under: ${missing.join(', ')}`);
  const payload = (/```json\n([\s\S]*?)```/.exec(String(md).replace(/\r\n/g, '\n')) || [])[1] || '';
  const tabs = RUNTIME_TABS.map(([id, label, tip], i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''} title="${esc(tip)}" aria-label="${esc(`${label}: ${tip}`)}">${esc(label)}</button>`).join('');
  const panels = RUNTIME_TABS.map(([id, label, tip, h], i) => `<section role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}>
<p class="muted">${esc(tip)}.</p>
<div class="snip"><button type="button" class="copy" data-copy="code-${id}" title="Copy this ${esc(label)} setup to the clipboard" aria-label="Copy: copy this ${esc(label)} setup to the clipboard">Copy</button>
<pre><code id="code-${id}">${esc(s[h].code)}</code></pre></div>
${s[h].note ? `<p>${noteHtml(s[h].note)}</p>` : ''}
</section>`).join('\n');
  const body = `<h1>Runtime Watch: deprecations seen in your live API traffic</h1>
<p class="sub">APIs often say they are going away in their answers before any shutdown email: a <code>Sunset</code> header (RFC 8594), a <code>Deprecation</code> header (RFC 9745), a link to the notice, or <code>410 Gone</code>. A small open-source watcher in your app notices them, and your project on Scriptsold shows them as "Seen in your live traffic", with first seen, last seen and how many calls.</p>
<h2>1. Make a key</h2>
<p>On <a href="/projects/" title="Your saved projects: press Runtime key on one" aria-label="Projects: press Runtime key on one of your projects">your projects</a>, press <strong>Runtime key</strong> on a project and copy the key (it is shown once). Set it where your code runs as <code>SCRIPTSOLD_RUNTIME_KEY</code>.</p>
<h2>2. Add one watcher</h2>
<p class="muted">Not on npm or PyPI yet (release pending): until <code>npm i</code> and <code>pip install</code> work, copy the single files from <a href="https://github.com/OsakaSaul/scriptsold-runtime" title="The watchers on GitHub: single files, no dependencies" aria-label="scriptsold-runtime on GitHub: single files, no dependencies">GitHub</a>; they have no dependencies.</p>
<div class="tabs" role="tablist" aria-label="Where your code runs">${tabs}</div>
${panels}
<h2>What is sent, and what never is</h2>
<p>Only for answers that carry one of those signals, and only these fields:</p>
<pre><code>${esc(payload.replace(/\n$/, ''))}</code></pre>
<ul class="compact">
<li>Ids, numbers, e-mails and tokens in the path become <code>:id</code>; the query string is dropped.</li>
<li>Never sent: request or response bodies, request headers, any other response header, query strings, cookies, keys or user data. Scriptsold checks the fields again on arrival and stores nothing else.</li>
<li>The same host and path at most once an hour, in one request a minute at most. A failed report never breaks your app.</li>
<li>Also read: a <code>Warning: 299</code> that names a deprecation (as the Kubernetes API server sends) and Shopify's <code>X-Shopify-API-Deprecated-Reason</code>.</li>
</ul>
<h2>What happens next</h2>
<ul class="compact">
<li>Your project page lists each signal. With <strong>Watch</strong> on, a new one is in your weekly email.</li>
<li>A host and path seen for the first time goes into the Scriptsold graveyard queue, held until a person reads the vendor's own notice; nothing is published from traffic alone.</li>
<li>For a GitHub repository with Fix-it enabled, a signal for an API on the list is handed to Fix-it, which can open a pull request you review and merge yourself.</li>
</ul>
<p>Source and licence (MIT): <a href="https://github.com/OsakaSaul/scriptsold-runtime" title="The watchers' source code on GitHub" aria-label="scriptsold-runtime on GitHub: the watchers' source code">github.com/OsakaSaul/scriptsold-runtime</a></p>`;
  return frame({ title: 'Runtime Watch: catch API deprecations in live traffic | Scriptsold', description: 'Open-source watchers for Node, Python and edge functions, plus Vercel log drains and webhooks, that catch Sunset and Deprecation headers and 410 Gone in your live API traffic. Metadata only.', path: '/runtime/', body, scripts: '<script type="module" src="/ci/ci.js"></script>\n' });
}

export const CI_JS = `// scriptsold.com/ci/ tabs and copy buttons (row 5970). No data is sent anywhere.
const tabs = [...document.querySelectorAll('[role="tab"]')];
function show(tab, focus) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
  history.replaceState(null, '', '#' + tab.id.slice(4));
}
for (const t of tabs) {
  t.addEventListener('click', () => show(t, false));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    if (e.key === 'ArrowRight') { e.preventDefault(); show(tabs[(i + 1) % tabs.length], true); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(tabs[(i - 1 + tabs.length) % tabs.length], true); }
  });
}
const start = tabs.find((t) => t.id === 'tab-' + location.hash.slice(1));
if (start) show(start, false);
for (const b of document.querySelectorAll('button.copy')) {
  b.addEventListener('click', async () => {
    const text = document.getElementById(b.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; }
    catch { const r = document.createRange(); r.selectNodeContents(document.getElementById(b.dataset.copy)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = 'Selected: press Ctrl+C'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 2000);
  });
}
`;

export const CI_CSS = `/* scriptsold.com/ci/ and /bot (row 5970), on top of /package/styles.css */
.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:20px 0 12px}
.tabs [role="tab"]{font:inherit;font-size:14px;padding:7px 14px;border:1px solid #d0d7de;border-radius:6px;background:#fff;color:#1f2328;cursor:pointer}
.tabs [role="tab"][aria-selected="true"]{background:#1f2328;color:#fff;border-color:#1f2328}
.tabs [role="tab"]:focus-visible,.copy:focus-visible{outline:2px solid #0969da;outline-offset:2px}
.snip{position:relative}
.snip pre,main pre{background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;padding:14px 16px;overflow-x:auto;font-size:13px;line-height:1.5}
.copy{position:absolute;top:8px;right:8px;font:inherit;font-size:12px;padding:4px 10px;border:1px solid #d0d7de;border-radius:6px;background:#fff;cursor:pointer}
.muted{color:#57606a}
.cmp-wrap{overflow-x:auto}
.cmp{border-collapse:collapse;width:100%;font-size:14px}
.cmp th,.cmp td{border:1px solid #d0d7de;padding:8px 10px;text-align:left;vertical-align:top}
.cmp td code,.cmp td.day{white-space:nowrap}
.ci-foot{max-width:860px;margin:40px auto 24px;padding:0 20px;font-size:13px;color:#57606a}
`;

// Row 7514: scriptsold.com/ci/retired-ai-model-check/, one page for one question ("a GitHub Action that fails when my code
// calls a retired AI model"). The model table comes from data/retirements.json, the day it was read stands on the page.
const MODEL_YML = `# .github/workflows/ai-models.yml
name: Retired AI models
on:
  pull_request:
  schedule:
    - cron: '0 7 * * 1'   # every Monday too: a model can end while nobody changes the code
permissions:
  contents: read
  pull-requests: write
  security-events: write
jobs:
  models:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: OsakaSaul/scriptsold-action@v0.1.9
        with:
          fail-on: scheduled   # "ended" fails only on models that are already gone
          days: 90`;
const MODEL_CHECKED = '30 December 2026';
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
export function modelCheckPage(data) {
  const models = data.items.filter((x) => x.kind === 'model');
  const readOn = data.vendors.map((v) => v.read_on).sort()[0];
  const near = models.filter((x) => x.date >= readOn && x.date <= addDays(readOn, 90)).sort((a, b) => a.date.localeCompare(b.date) || a.ids[0].localeCompare(b.ids[0]));
  const instead = (x) => followReplacement(x, data.items).replacement;   // row 7532: never one that ends itself
  const row = (x) => `<tr><td><code>${esc(x.ids[0])}</code></td><td>${esc(x.vendorName)}</td><td class="day">${x.date}</td><td>${instead(x).length ? instead(x).map((r) => `<code>${esc(r)}</code>`).join(', ') : 'See the notice'}</td><td><a href="${esc(x.source.url)}" rel="nofollow" title="${esc(x.vendorName)}: the notice this date comes from">Notice</a></td></tr>`;
  const makers = data.vendors.map((v) => esc(v.name)).join(', ');
  const faq = [
    ['Does it cost anything?', 'No. The action and the command are free and open source (MIT), for public and private repositories. No account and no key are needed. GitHub counts the run against your own Actions minutes.'],
    ['Does my code leave GitHub?', 'No. The code is read on the runner. For the end-of-life check of packages and runtimes, only their names and versions are sent. With the command, --offline sends nothing at all.'],
    ['Which models does it know?', `${models.length} model names of ${makers}, each with the date on the maker's own page. A model without a firm date is left out instead of guessed.`],
    ['What does it miss?', 'A model name that your program puts together while it runs, or reads from a database, is not in the code and cannot be found. Models on Amazon Bedrock and Gemini API models without a firm date are not covered.'],
  ];
  const body = `<h1>A GitHub Action that fails when your code calls a retired AI model</h1>
<p class="sub">Add <code>OsakaSaul/scriptsold-action</code> to a workflow: Scriptsold reads the model names in your code and turns the pull request red when one is already retired or ends within 90 days. It is free, needs no account and no key, and names the file, the line, the end date, the maker's notice and what to use instead.</p>
<p class="muted">Checked on a real pull request on ${MODEL_CHECKED}. Model dates read on ${readOn}.</p>
<h2>The whole set-up</h2>
<div class="snip"><button type="button" class="copy" data-copy="code-models" title="Copy this workflow to the clipboard" aria-label="Copy: copy this workflow to the clipboard">Copy</button>
<pre><code id="code-models">${esc(MODEL_YML)}</code></pre></div>
<h2>What you see when it fails</h2>
<p>This is what it wrote for a test change with two calls. You can open <a href="https://github.com/OsakaSaul/scriptsold-action-test/pull/3" title="The test pull request on GitHub, with the failed check and the comment">the pull request itself</a>.</p>
<pre><code>FAIL  Ended      gpt-4-turbo retired 2026-10-23 (OpenAI notice). Replace with gpt-5.6-sol.   src/summary.js:6
FAIL  Scheduled  gpt-4o-mini retires 2027-01-14 (OpenAI notice). Replace with gpt-6-luna.    src/ask.js:1</code></pre>
<h2>Try it first, without a workflow</h2>
<p>In the folder of your project (Node 20 or later):</p>
<div class="snip"><button type="button" class="copy" data-copy="code-try" title="Copy this command to the clipboard" aria-label="Copy: copy this command to the clipboard">Copy</button>
<pre><code id="code-try">npx scriptsold scan .</code></pre></div>
<h2>What is free</h2>
<ul class="compact">
<li>The action, the command, the pull request comment and the alerts on the lines: free, as often as you like.</li>
<li>Paid plans are for watching saved projects between your own runs. This check does not need one. <a href="/pricing" title="What is free and what the paid plans add">See the plans</a></li>
</ul>
<h2>Compared with others that do this</h2>
<div class="cmp-wrap"><table class="cmp"><thead><tr><th scope="col">Action</th><th scope="col">Retired models</th><th scope="col">What else it checks</th><th scope="col">Good to know</th></tr></thead><tbody>
<tr><td>Scriptsold</td><td>Yes, also ones that end soon</td><td>Other APIs that shut down, runtimes past their end, deprecated packages</td><td>Also for GitLab, Bitbucket, Azure, Jenkins and before a commit. No Amazon Bedrock dates.</td></tr>
<tr><td><a href="https://github.com/versyka/versyka-action" rel="nofollow" title="Versyka on GitHub">Versyka</a></td><td>Yes, also ones that end soon</td><td>API kits that are major versions behind</td><td>Knows the separate dates of Amazon Bedrock: take it if you call models there.</td></tr>
<tr><td><a href="https://github.com/joelp22-maker/model-retirement-check" rel="nofollow" title="model-retirement-check on GitHub">model-retirement-check</a></td><td>Yes, also ones that end soon</td><td>Model names in the instruction files of coding agents</td><td>Models only, small and simple.</td></tr>
</tbody></table></div>
<p class="muted">From each project's own page, read on ${MODEL_CHECKED}. All three are free.</p>
<h2>Models that end in the next 90 days</h2>
<div class="cmp-wrap"><table class="cmp"><thead><tr><th scope="col">Model</th><th scope="col">Maker</th><th scope="col">Ends</th><th scope="col">The maker suggests</th><th scope="col">Source</th></tr></thead><tbody>
${near.map(row).join('\n')}
</tbody></table></div>
<p class="muted">90 days from ${readOn}. A suggested model that ends soon itself is left out.</p>
<h2>Questions</h2>
${faq.map(([q, a]) => `<h3>${esc(q)}</h3>\n<p>${esc(a)}</p>`).join('\n')}
<p>Not on GitHub? <a href="/ci/" title="The same check in GitLab, Bitbucket, Azure, Jenkins and before every commit">Set it up in GitLab, Bitbucket, Azure, Jenkins or before every commit</a>.</p>`;
  return frame({ title: 'GitHub Action that fails on retired AI models, free | Scriptsold', description: 'A free GitHub Action that turns a pull request red when your code calls a retired AI model or one that ends within 90 days. Copy the workflow.', path: '/ci/retired-ai-model-check/', body, scripts: '<script type="module" src="/ci/ci.js"></script>\n' });
}

export function ciAssets() {
  const reg = JSON.parse(read('data', 'registry.json'));
  return {
    'ci/index.html': ciPage(read('cli', 'action', 'docs', 'ci.md')),
    'ci/retired-ai-model-check/index.html': modelCheckPage(JSON.parse(read('data', 'retirements.json'))),
    'ci/ci.js': CI_JS,
    'ci/ci.css': CI_CSS,
    'bot.html': botPage(reg.apis.length),
    'runtime/index.html': runtimePage(read('runtime', 'README.md')),
  };
}
