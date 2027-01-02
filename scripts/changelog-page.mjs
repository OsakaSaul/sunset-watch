// Row 7880 (2027-01-02): scriptsold.com/changelog, the dated list of what changed in the product. Every line is a change in this
// repository's history on that date, newest first; add a line when something a visitor can use goes live, never before.
import { mainNav } from '../src/lib/main-nav.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

// { on, items: [[what, sentence, href?, tooltip of the link?]] }
export const CHANGES = [
  { on: '2027-01-02', items: [
    ['This page', 'A dated list of what changed in Scriptsold.'],
    ['Google Custom Search', 'The page was read again after the end date of 1 January and says what was found then.', '/google-custom-search/', 'Find the line that calls Google Custom Search and see the change'],
  ] },
  { on: '2026-12-31', items: [
    ['Replacements that end too', 'When the replacement a vendor names has an end date of its own, the scan and the command line follow it to one that has none.', '/scan/', 'Scan your code'],
  ] },
  { on: '2026-12-30', items: [
    ['Firebase Dynamic Links', 'A page that finds every link in your project and shows the change.', '/firebase-dynamic-links/', 'Find every Dynamic Link in your project and what replaces it'],
    ['Nine more endings', 'The scan and the list of ending services know nine more.', 'https://watch.scriptsold.com/calendar/', 'Every announced API end date, soonest first'],
    ['A check for retired AI models', 'A GitHub check that fails a pull request when it names an AI model that has been retired.', '/ci/retired-ai-model-check', 'How to add the retired AI model check to a repository'],
  ] },
  { on: '2026-12-29', items: [
    ['The whole fix', 'One payment for the finished change in one whole project, with a patch file and a list of what to test.', '/pricing', 'What the whole fix costs and what is in it'],
  ] },
  { on: '2026-12-28', items: [
    ['A steadier scan', 'No more freeze on files with very long lines, and a better choice of files in very large repositories.', '/scan/', 'Scan a repository'],
    ['Clearer emails', 'An alert says where you use the ending service and what to do about it.'],
  ] },
  { on: '2026-12-27', items: [
    ['The first thing to do', 'A repository result starts with the one thing to do first. Watching it for free keeps the scan through sign-in.', '/scan/', 'Scan a repository'],
  ] },
  { on: '2026-12-26', items: [
    ['One box', 'Code, a repository address or a website go into the same box, with a finished example under it.', '/scan/', 'Scan code, a repository or a website'],
  ] },
  { on: '2026-12-23', items: [
    ['A fuller website report', 'One report with a ranked list of things to do: broken links, forms that send nowhere, security headers and secret keys left in scripts.', '/scan/', 'Scan a website'],
    ['Public report card', 'A website owner can choose to publish the result of a scan as a page with a badge.'],
  ] },
  { on: '2026-12-22', items: [
    ['Vendor notices', 'Vendors post their own shutdown and change notices, proven by their domain.', '/notices', 'Notices posted by the vendors themselves'],
    ['What breaks if I upgrade?', 'For a package or runtime that is past its end: what changes when you move to the next version.'],
    ['Client sites and moves', 'Projects show every client site in one view, and who has moved off a service that is ending.', '/projects/', 'Your saved projects'],
  ] },
  { on: '2026-12-21', items: [
    ['Free, Pro and Team', 'Paid plans for watching more projects and companies. Every scan stays free.', '/pricing', 'What each plan includes'],
    ['Exit-plan pack', 'A register and an exit plan for one company, as files you can hand to an auditor.', '/exit-plan', 'What is in an exit-plan pack, with a free sample'],
    ['Aftergame', 'Where an online game went, and a warning before its servers close.', '/aftergame', 'Look up an online game'],
  ] },
  { on: '2026-12-20', items: [
    ['Doomsday Check', 'Type a company and see the signs that it may be shutting down.', '/doomsday', 'How close is a company to shutting down?'],
    ['Prescience', 'Which part of a repository is likely to die first.', '/prescience', 'See what dies first in a repository'],
    ['Fix-it', 'Pull requests that make the change for you on GitHub.', '/github/', 'Connect Scriptsold to GitHub'],
    ['More places to scan', 'Public repositories on GitLab, Bitbucket and Azure DevOps.', '/scan/', 'Scan a repository'],
    ['Alerts in Slack', 'Alerts can go to Slack or a webhook as well as by email.'],
  ] },
  { on: '2026-12-19', items: [
    ['Scriptsold Scan', 'The first version: paste code, dependency files, a GitHub repository or a website.', '/scan/', 'Scan your code'],
    ['Projects', 'Accounts, saved projects and a watch on each.', '/projects/', 'Your saved projects'],
    ['For coding agents and CI', 'The MCP server, the command line and the GitHub Action.', '/ci/', 'Add the check to your build'],
    ['API Graveyard', 'Sourced pages for dead APIs, each with what replaces it.', 'https://watch.scriptsold.com/graveyard/', 'All dead and dying APIs'],
  ] },
  { on: '2026-12-14', items: [
    ['Migration guides', 'The first three step-by-step guides from a dead API to its replacement.', 'https://watch.scriptsold.com/migrate/', 'All migration guides'],
  ] },
  { on: '2026-12-01', items: [
    ['API Sunset Calendar', 'Coming end dates as a list, a calendar feed and a news feed.', 'https://watch.scriptsold.com/calendar/', 'Announced API end dates, soonest first'],
  ] },
  { on: '2026-11-30', items: [
    ['Sunset Watch', 'The first live version: choose an API and get an email before it shuts down.', 'https://watch.scriptsold.com/', 'Choose APIs and get an email before they shut down'],
  ] },
];

const item = ([what, text, href, tip]) => `<li>${href ? `<a href="${esc(href)}" title="${esc(tip)}"><strong>${esc(what)}</strong></a>` : `<strong>${esc(what)}</strong>`}: ${esc(text)}</li>`;

export function changelogPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Changelog: what is new in Scriptsold</title>
<meta name="description" content="What changed in Scriptsold, by date: new checks, pages and alerts for developers who depend on APIs that may shut down.">
<link rel="canonical" href="https://scriptsold.com/changelog">
<link rel="icon" href="/home/favicon.ico" sizes="32x32">
<link rel="icon" href="/home/favicon.svg" type="image/svg+xml">
<meta property="og:type" content="website">
<meta property="og:title" content="What is new in Scriptsold">
<meta property="og:description" content="New checks, pages and alerts, by date.">
<meta property="og:url" content="https://scriptsold.com/changelog">
<meta property="og:image" content="https://scriptsold.com/home/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/home/changelog.css">
</head>
<body class="changelog">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('')}</div></header>
<main id="main-content">
<h1>What is new in Scriptsold</h1>
<p class="lede">What you can use and since when, newest first.</p>
${CHANGES.map((c) => `<section aria-labelledby="d-${c.on}">\n<h2 id="d-${c.on}"><time datetime="${c.on}">${longDate(c.on)}</time></h2>\n<ul>\n${c.items.map(item).join('\n')}\n</ul>\n</section>`).join('\n')}
</main>
<footer class="foot"><p><a href="/privacy" title="What Scriptsold collects and why">Privacy</a> · <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a> · <a href="mailto:hello@scriptsold.com" title="Write to Scriptsold">hello@scriptsold.com</a></p></footer>
</body>
</html>
`;
}

export function changelogAssets() {
  return { 'changelog.html': changelogPage() };
}
