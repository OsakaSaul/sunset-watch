// The HTML of the site, built from data/registry.json. scripts/build-site.mjs writes the result into public/.
// Every page goes through shell(), so the header (with Sign in and Sign up), the two sign-in dialogs, the skip link,
// the landmarks and the footer with the disclaimer are the same everywhere. Every link and control goes through link()
// or a button helper, so each has a title and an aria-label that contains its visible text.
// One table style (serviceTable) is used by the home page, the list page and the calendar.
import { graveyardAssets } from './graveyard.mjs';
import { coverageCounts } from '../src/lib/registry.js';
import { DISCLAIMER, FOXAPIS_KEY_URL, POSTAL_ADDRESS } from '../src/emails/common.js';
import { calendarPages, hasPage as hasCalendarPage, pageFile as calendarPageFile, pagesOf as calendarPagesOf } from './calendar.mjs';
import { guideFor, guideHref, migrateFiles, migratePages, patchPageFor } from './migrate.mjs';
import { replaceWithHtml } from '../src/lib/replacements.js';
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const SITE_NAME = 'Scriptsold';
export const CONTACT = 'hello@scriptsold.com';
// Row 5970: one name for every notice-page read (ScriptsoldBot); the monthly re-check owns it.
export { USER_AGENT as RECHECK_UA } from '../src/jobs/recheck.js';
import { USER_AGENT as RECHECK_UA } from '../src/jobs/recheck.js';
export function link(href, text, tip, extra = '') {
  return `<a href="${esc(href)}"${extra ? ` ${extra}` : ''} title="${esc(tip)}" aria-label="${esc(`${text}: ${tip}`)}">${esc(text)}</a>`;
}
export function button(text, tip, attrs = '') {
  return `<button type="button"${attrs ? ` ${attrs}` : ''} title="${esc(tip)}" aria-label="${esc(`${text}: ${tip}`)}">${esc(text)}</button>`;
}
export function submit(text, tip, attrs = '') {
  return `<button type="submit"${attrs ? ` ${attrs}` : ''} title="${esc(tip)}" aria-label="${esc(`${text}: ${tip}`)}">${esc(text)}</button>`;
}
// A text field with its visible label; the aria-label starts with the label text.
export function field({ id, label, tip, type = 'text', extra = '', errorId, hideLabel = false }) {
  return `<div class="field"><label for="${id}"${hideLabel ? ' class="vh"' : ''}>${esc(label)}</label>
<input type="${type}" id="${id}" name="${id}" ${extra} title="${esc(tip)}" aria-label="${esc(`${label}: ${tip}`)}"${errorId ? ` aria-describedby="${errorId}"` : ''}>
${errorId ? `<p class="error" id="${errorId}" role="alert" hidden></p>` : ''}</div>`;
}
const NAV = [
  ['/calendar/', 'Calendar', 'Every announced API shutdown date, soonest first'],
  ['/about', 'About', 'How Sunset Watch works and where its facts come from'],
];
// The two small dialogs behind "Sign up" and "Sign in". Neither has a password field: both send a link by email.
function dialogs() {
  const one = (id, heading, intro, tip) => `<dialog id="dlg-${id}" class="dlg" aria-labelledby="dlg-${id}-h">
<form id="${id}-form" class="dlg-form" novalidate>
<h2 id="dlg-${id}-h">${esc(heading)}</h2>
<p class="muted" id="${id}-intro">${esc(intro)}</p>
${field({ id: `${id}-email`, label: 'Email address', tip, type: 'email', extra: 'autocomplete="email" inputmode="email" required', errorId: `${id}-error` })}
<p class="dlg-actions">${submit('Send me a link', tip, `id="${id}-send" class="btn"`)} ${button('Close', 'Close this dialog without sending anything', `class="btn-quiet" data-close="dlg-${id}"`)}</p>
<p id="${id}-result" class="dlg-result" aria-live="polite" tabindex="-1"></p>
</form>
</dialog>`;
  return [
    one('signup', 'Sign up', 'We email you a link. Open it to confirm, then choose the APIs to watch. No password.', 'Where we send the confirmation link and the alerts'),
    one('signin', 'Sign in', 'We email you a link that opens your list. No password. No account yet? The link signs you up.', 'The address you signed up with'),
  ].join('\n');
}
// The "More" dialog, filled by the page script from /registry.json.
const moreDialog = () => `<dialog id="dlg-more" class="dlg dlg-wide" aria-labelledby="more-h">
<div id="more-body"><h2 id="more-h">Details</h2></div>
<p class="dlg-actions">${button('Close', 'Close the details', 'class="btn-quiet" data-close="dlg-more"')}</p>
</dialog>`;
export function shell({ title, description, heading, body, script = '/header.js', more = false, head = '' }) {
  const nav = NAV.map(([href, text, tip]) => `<li>${link(href, text, tip)}</li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="stylesheet" href="/styles.css">${head ? `\n${head}` : ''}
</head>
<body>
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="bar">
<div class="bar-in">
<p class="brand">${link('/', SITE_NAME, 'Scriptsold home page')} <span class="section">Sunset Watch</span></p>
<nav aria-label="Main"><ul>${nav}</ul></nav>
<div class="account">
<span id="acct-out">${link('/signin', 'Sign in', 'Get a link by email that opens your list', 'id="open-signin" class="btn-quiet"')} ${link('/signin', 'Sign up', 'Get API shutdown alerts by email', 'id="open-signup" class="btn"')}</span>
<span id="acct-in" hidden>${link('/manage', 'Your list', 'See and change the APIs you watch', 'id="acct-email" class="acct-email"')} ${button('Sign out', 'End this sign-in on this device', 'id="sign-out" class="btn-quiet"')}</span>
</div>
</div>
</header>
<main id="main-content">
${heading ? `<h1>${esc(heading)}</h1>\n` : ''}${body}
</main>
<footer>
<p class="disclaimer">${esc(DISCLAIMER)}</p>
<p>${link('/privacy', 'Privacy', 'What Scriptsold stores and for how long')} · ${link('https://scriptsold.com/terms', 'Terms', 'The terms for using Scriptsold and its paid plans')} · ${link('/about', 'About', 'How Sunset Watch works and where its facts come from')} · ${link('https://scriptsold.com/aftergame', 'Aftergame', 'Where did this online game go? Shut-down online games, each fact with its source')} · ${link('https://scriptsold.com/how-to-escape-a-dead-api', 'How to Escape a Dead API', 'A prison break in four steps, for your code: find what is locked in a dying API and where to move')} · ${link('/calendar.ics', 'Add to calendar', 'Subscribe to every announced API shutdown date in your calendar app (iCal)')} · ${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Scriptsold')} · ${link('https://glama.ai/mcp/connectors/io.github.OsakaSaul/scriptsold', 'Listed on Glama', 'The Scriptsold MCP server on Glama, the directory of MCP servers')}</p>
</footer>
${dialogs()}
${more ? `${moreDialog()}\n` : ''}<script type="module" src="${esc(script)}"></script>
</body>
</html>
`;
}
// ---- words for a service ----
export const statusLabel = (a) => (a.status === 'ended' ? `ended ${a.date}` : a.status === 'scheduled' ? `ends ${a.date}` : 'moved, no end date published');
export const statusSentence = (a) => (a.status === 'ended'
  ? `The source below says it ended on ${a.date}.`
  : a.status === 'scheduled'
    ? `Still live. The source below announces that it ends on ${a.date}.`
    : 'The source below announces a move or a change. No end date is published, so it is not treated as ended.');
export const STATUS_DEFINITIONS = [
  ['Ended', 'the source linked on the page says it ended.'],
  ['Scheduled', 'still live, with an end date announced in the linked source.'],
  ['Moved', 'the linked source announces a move or a change and gives no end date. It is never described as ended.'],
];
const WORD = { ended: 'ended', scheduled: 'ends', moved: 'moved' };
// Status cell: a coloured dot (decorative), the word, and the date in the mono face.
export const statusCell = (a) => `<span class="dot ${a.status}" aria-hidden="true"></span><span class="st ${a.status}">${WORD[a.status]}</span>${a.date ? ` <time class="d" datetime="${a.date}">${a.date}</time>` : ' <span class="d muted">no end date</span>'}`;
// The one row style of the site: checkbox | name | status dot + date | More. `mode` home or manage.
export function serviceTable(reg, { idPrefix = 'w', caption }) {
  const rows = reg.apis.map((a) => {
    const id = `${idPrefix}-${a.id}`;
    return `<tr data-id="${esc(a.id)}" data-name="${esc(a.name.toLowerCase())}">
<td class="c-check"><input type="checkbox" id="${id}" data-service="${esc(a.id)}" title="${esc(`Watch ${a.name}`)}" aria-label="${esc(`Watch ${a.name} (${statusLabel(a)})`)}"></td>
<td class="c-name"><label for="${id}">${esc(a.name)}</label></td>
<td class="c-status">${statusCell(a)}</td>
<td class="c-more">${button('More', `Details, source and replacement for ${a.name}`, `class="more" data-more="${esc(a.id)}"`)}</td>
</tr>`;
  }).join('\n');
  return `<table class="svc" id="${idPrefix}-table">
<caption class="vh">${esc(caption)}</caption>
<thead><tr><th scope="col" class="c-check"><span class="vh">Watch</span></th><th scope="col">API</th><th scope="col">Status</th><th scope="col" class="c-more"><span class="vh">Details</span></th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
}
function replacementBlock(a) {
  const r = a.replacement;
  if (r.state === 'mapped' && r.hasPage) {
    return `<p>FoxAPIs has a matching endpoint for this service. ${link(r.url, r.url, `See what comes back and what does not for ${a.name}`)} shows the details.</p>
<p>${link(FOXAPIS_KEY_URL, 'Get a free FoxAPIs key', 'Open the FoxAPIs sign-up page')}</p>`;
  }
  if (r.state === 'mapped') return `<p>A replacement is recorded for this service: ${link(r.url, r.url, `Open the recorded replacement for ${a.name}`)}${r.note ? ` ${esc(r.note)}` : ''}</p>`;
  if (r.state === 'unverified') return `<p>A FoxAPIs replacement is listed but not confirmed (${esc(r.note)}). ${link(r.url, 'See what is known', `Open the page about the unconfirmed replacement for ${a.name}`)}.</p>`;
  return '<p>No FoxAPIs equivalent is known.</p>';
}
// Row 6308: no service page is a dead end. The nearest replacement we can source (the successor the vendor's own notice
// names, when the options above do not already show it), then always the Doomsday Check, the scan and the calendar.
export function whereNext(a, options) {
  const s = a.successor && /^https:\/\//.test(a.successor.url || '') && !(options || []).some((o) => o.url === a.successor.url) ? a.successor : null;
  const lead = s ? `<p>The nearest replacement, named in ${esc(a.name)}'s own notice: ${link(s.url, s.name, `${s.name}, the replacement the notice names`, 'rel="noopener"')}.</p>\n`
    : a.replacement?.state === 'none' && !(options || []).length ? `<p>No replacement for ${esc(a.name)} is recorded yet. ${link(`mailto:hello@scriptsold.com?subject=${encodeURIComponent(`Replacement for ${a.name}`)}`, 'Tell us one you know', 'Write to the person who runs Scriptsold')} and we add it once its source checks out.</p>\n` : '';
  return `<h2>Where to go now</h2>
${lead}<ul class="next-steps">
<li>${link('https://scriptsold.com/doomsday', 'Doomsday Check', 'Type any company you depend on and see its warning signs, each dated and linked (free, no sign-up)')}: is another company you depend on about to end something?</li>
<li>${link('https://scriptsold.com/scan/', 'Scan your code', 'Find every API, SDK and package your code depends on, and which are ending')}: which dead or dying APIs your code still calls.</li>
<li>${link('/calendar/', 'API Sunset Calendar', 'Every recorded end date, with what breaks and what to move to')}: every end date we have recorded.</li>
</ul>`;
}
// Row 6136: options = the replacement table's options for this API (labelled, with effort, pricing and migration links).
function servicePage(a, options) {
  const body = `<p class="status-line">${statusCell(a)}</p>
<p>${esc(statusSentence(a))}${a.status_note ? ` Note: ${esc(a.status_note)}.` : ''}</p>
<h2>What the source says</h2>
<p>${esc(a.summary)}</p>
${a.quote ? `<blockquote>${esc(a.quote)}</blockquote>\n` : ''}<p>${link(a.source.url, 'Source', `The source we read for ${a.name}, on ${a.source.read_on}`, 'rel="noopener"')} (read on <time class="d" datetime="${esc(a.source.read_on)}">${esc(a.source.read_on)}</time>).</p>
<p id="recheck" data-id="${esc(a.id)}">Source re-checked: no result yet.</p>
<h2>A replacement</h2>
${replacementBlock(a)}
${a.status === 'moved' && !options?.length ? '' : replaceWithHtml(options, a.name, { heading: 'Replace it with', level: 3, id: 'replace-with' })}
<p class="actions">${link(`/#watch=${a.id}`, 'Watch this service', `Choose ${a.name} on the home page and get an email when its notice changes`, 'class="btn"')}${guideFor(a.id) ? ` ${link(guideHref(guideFor(a.id)), 'Migration guide', `Code before and after for moving off ${a.name}`)}` : ''}${patchPageFor(a.id) ? ` ${link(patchPageFor(a.id), 'Find the line in your code', `Paste code or a repository: the line that calls ${a.name}, and a finished change to copy`)}` : ''}${hasCalendarPage(a) ? ` ${link(`/calendar/${a.id}/`, 'What to do before the shutdown', `The shutdown date, what breaks and the migration steps for ${a.name}`)}` : ''}</p>
${whereNext(a, options)}`;
  return shell({ title: `${a.name}: status and dates | ${SITE_NAME}`, description: `${a.name}: ${statusLabel(a)}, from its own notice.`, heading: a.name, body, script: '/service.js' });
}
// ---- home ----
function homePage(reg) {
  const c = reg.counts;
  const withPackages = reg.apis.filter((a) => a.packages);
  const body = `<p class="sub">${c.total} APIs from official notices: ${c.ended} ended, ${c.scheduled} scheduled, ${c.moved} moved. Tick the ones you use and sign up for one email per recorded change.</p>
<div class="q"><label for="q" class="vh">Search by name, or paste code, package.json or requirements.txt</label>
<textarea id="q" rows="1" spellcheck="false" autocomplete="off" placeholder="Search by name, or paste code, package.json or requirements.txt (it stays in your browser)" title="Search the list, or paste code to find the APIs it calls. Nothing you type or paste leaves your browser." aria-label="Search by name, or paste code, package.json or requirements.txt: nothing you type or paste leaves your browser"></textarea>
${button('Show all', 'Clear the search and show every API', 'id="q-clear" class="btn-quiet" hidden')}</div>
<p id="q-result" class="q-result" aria-live="polite" tabindex="-1"></p>
<p id="pkg-note" class="muted" hidden>Dependency files are matched by package name, which is recorded for ${withPackages.length} services only: ${esc(withPackages.map((a) => a.name).join(', '))}.</p>
${serviceTable(reg, { idPrefix: 'w', caption: 'Every watched API, with its status. Tick the ones you use.' })}
<p id="no-match" class="muted" hidden>No API in the list matches. Only listed APIs are watched.</p>
<div id="pick-bar" class="pick-bar" hidden><span id="selected-count" aria-live="polite">0 chosen</span> ${button('Sign up to watch these', 'Get an email when one of the chosen APIs changes', 'id="pick-go" class="btn"')} ${button('Clear', 'Untick every API', 'id="pick-clear" class="btn-quiet"')}</div>
<form id="request-form" class="request" novalidate>
<span class="request-label">Missing an API?</span>
${field({ id: 'req-name', label: 'API name', tip: 'The name of the API you want watched', extra: 'maxlength="100" autocomplete="off" placeholder="API name"', errorId: 'req-name-error', hideLabel: true })}
${field({ id: 'req-url', label: 'Address of its notice (optional)', tip: 'An https address of the notice, if you have one', type: 'url', extra: 'maxlength="200" autocomplete="off" placeholder="Notice address (optional)"', errorId: 'req-url-error', hideLabel: true })}
${submit('Ask for it', 'Send the name and address to the person who runs Scriptsold', 'id="request-btn" class="btn-quiet"')}
<span id="request-result" aria-live="polite" tabindex="-1"></span>
</form>
<noscript><p class="muted">Search, paste and sign-up need JavaScript. Every API also has its own page: open "More" on any row.</p></noscript>`;
  return shell({ title: `${SITE_NAME}: know before an API you use shuts down`, description: 'Email alerts when an API you use announces its shutdown, a new end date or a move. Sourced from official notices.', heading: 'Know before an API you use shuts down.', body, script: '/app.js', more: true });
}
// ---- the other pages ----
function confirmPage() {
  const body = `<p id="confirm-intro">Press the button to confirm your email address. Then you choose the APIs to watch.</p>
<p>${button('Confirm my email address', 'Confirm, then choose the APIs to watch', 'id="confirm-btn" class="btn" hidden')}</p>
<p id="confirm-result" aria-live="polite" tabindex="-1"></p>
<p id="confirm-missing" hidden>This page needs the link from your email. Open the link in the email again, or use Sign up at the top of the page for a new link.</p>`;
  return shell({ title: `Confirm your email | ${SITE_NAME}`, description: 'Confirm your email address for Scriptsold.', heading: 'Confirm your email', body, script: '/confirm.js' });
}
// Works without JavaScript too: it is where the header's links go when scripts are off. Old sign-in links
// (/signin#<token>) are sent on to /manage by signin.js.
function signinPage() {
  const body = `<p>Enter your email address. We send a link that opens your list for 30 days on this device. No account yet? The same link signs you up. There are no passwords.</p>
<form id="page-signin-form" novalidate>
${field({ id: 'page-signin-email', label: 'Your email address', tip: 'Where we send the link', type: 'email', extra: 'autocomplete="email" inputmode="email"', errorId: 'page-signin-error' })}
<p>${submit('Send me a link', 'Send a link that opens your list', 'id="page-signin-btn" class="btn"')}</p>
</form>
<p id="page-signin-result" aria-live="polite" tabindex="-1"></p>`;
  return shell({ title: `Sign in | ${SITE_NAME}`, description: 'Sign in to Scriptsold with an emailed link.', heading: 'Sign in or sign up', body, script: '/signin.js' });
}
function managePage(reg) {
  const body = `<p id="manage-loading" class="muted">Loading your list.</p>
<section id="manage-link" hidden>
<p>Press the button to sign in on this device. The link works once and only for a short time.</p>
<p>${button('Sign in', 'Open your list on this device', 'id="signin-btn" class="btn"')}</p>
</section>
<section id="manage-signedout" hidden>
<p>You are not signed in. Use Sign in at the top of the page; we email you a link that opens this list.</p>
</section>
<div id="manage-signedin" hidden>
<p id="manage-welcome" class="note-ok" hidden>Your email is confirmed. Tick the APIs you want to watch; each tick is saved at once.</p>
<p class="sub">Signed in as <strong id="manage-email"></strong>. <span id="watch-count"></span> Each tick is saved at once.</p>
<div class="q"><label for="mq" class="vh">Filter the list by name</label>
<input type="search" id="mq" autocomplete="off" placeholder="Filter by name" title="Type part of an API name to filter the list" aria-label="Filter the list by name: type part of an API name"></div>
<p class="error" id="manage-error" role="alert" hidden></p>
${serviceTable(reg, { idPrefix: 'm', caption: 'Every watched API. Ticked ones are on your list.' })}
<section aria-labelledby="ms-h"><h2 id="ms-h">What we sent you</h2>
<ul id="sent-list" class="compact"></ul>
<p id="sent-empty" class="muted" hidden>No alert has been sent to you yet.</p>
</section>
<section aria-labelledby="mw-h"><h2 id="mw-h">Webhook or Slack</h2>
<p class="muted">Optional. Every alert we email you is also POSTed as JSON to one https address you give here. A Slack incoming webhook address (https://hooks.slack.com/...) gets a Slack message instead. The email still comes; after 5 failed deliveries in a row the webhook is paused and we email you.</p>
<div class="field"><label for="wh-url">Webhook address</label>
<input type="url" id="wh-url" autocomplete="off" inputmode="url" placeholder="https://hooks.slack.com/services/..." title="An https address that accepts a POST" aria-label="Webhook address: An https address that accepts a POST" aria-describedby="wh-error"></div>
<p class="error" id="wh-error" role="alert" hidden></p>
<p class="inline-field">${button('Save', 'Save the webhook address', 'id="wh-save" class="btn"')} ${button('Send a test', 'POST one signed test message to the saved address now', 'id="wh-test" class="btn-quiet"')} ${button('Remove', 'Remove the webhook; the emails stay', 'id="wh-remove" class="btn-quiet"')}</p>
<p id="wh-state" class="muted" aria-live="polite"></p>
<p id="wh-secret-row" class="muted" hidden>Signing secret: <code id="wh-secret"></code>. Each POST has <code>X-Scriptsold-Timestamp</code> and <code>X-Scriptsold-Signature: sha256=</code>HMAC-SHA256 of the timestamp, a dot and the body, with this secret. Saving the address again makes a new secret.</p>
</section>
<section aria-labelledby="mo-h"><h2 id="mo-h">Delete your account</h2>
<p class="muted">Deleting removes your address, your list, your sign-in links and the record of what we sent you. It cannot be undone.</p>
<p class="inline-field"><input type="checkbox" id="delete-ok" title="Tick to confirm that you want to delete your account" aria-label="I want to delete my account and everything stored with it: tick to confirm"> <label for="delete-ok">I want to delete my account and everything stored with it</label> ${button('Delete my account', 'Delete your account and everything stored with it', 'id="delete-btn" class="btn-quiet"')}</p>
</section>
</div>
<p id="manage-result" aria-live="polite" tabindex="-1"></p>`;
  return shell({ title: `Your list | ${SITE_NAME}`, description: 'See and change the APIs you watch.', heading: 'Your list', body, script: '/manage.js', more: true });
}
// The table of what is stored. tests/privacy.test.js compares it with migrations/*.sql, so a new table cannot be
// added without the privacy page saying what it holds.
export const STORED = [
  ['subscribers', 'Your email address, when you asked to join, when you confirmed, and whether you are pending, confirmed or have left. Kept until you delete your account. If you unsubscribe, the row and your list are deleted after 24 hours (the time you have to press Undo). A sign-up you never confirm is deleted after 7 days. With a paid plan: the plan, monthly or yearly, the date it renews or ends, and the payment service\'s customer and subscription numbers (never your card); an account with a running paid plan is not deleted after unsubscribing until the plan ends.'],
  ['watches', 'The services you chose to watch and the date you chose them. Deleted with your account.'],
  ['tokens', 'A row for each confirmation or sign-in link: which account it belongs to, when it expires and whether it was used. The link itself is not stored. Deleted when it has expired, or with your account.'],
  ['sessions', 'When you sign in, one random value is placed in your browser, and only a one-way hash of it is stored here, with its expiry. It lasts 30 days.'],
  ['outbox', 'Every email we send or tried to send: the address, the kind of email, the services and changes it was about, and the time. This is the record shown as "What we sent you". Deleted with your account.'],
  ['delivered_events', 'A note of which change was already emailed to you, so that no change is emailed twice. Deleted with your account.'],
  ['suppressions', 'If you unsubscribe, or an email to you bounces or you mark it as spam, a keyed one-way hash of your address is kept so that we do not email you again. It cannot be turned back into your address.'],
  ['service_requests', 'The API name and address you type into the "Missing an API?" form. No email address is asked for or stored.'],
  ['services', 'The list of watched services and their status, taken from public notices. Nothing about you.'],
  ['service_events', 'The recorded changes to those services. Nothing about you.'],
  ['source_checks', 'The monthly check of each public notice page. Nothing about you.'],
  ['link_checks', 'For each website whose links and images were checked after a site scan: the domain, when, which of its pages were read, and the addresses on them that answered "not found". Kept so the same check is not run again within a day. Nothing about the person who asked.'],
  ['geo_checks','For each website whose AI-search readiness was checked after a site scan: the domain, when, and what its public pages, robots.txt and sitemap showed. Kept so the same check is not run again within a day. Nothing about the person who asked.'],
  ['site_scans', 'For each website someone scanned on scriptsold.com/scan: the domain, when, and what was found on its public pages (library and server versions with their sources). Shown at scriptsold.com/site/ and the domain, not indexed by search engines; removed if the site owner asks. Nothing about the person who scanned.'],
  ['scan_quota', 'For the daily limits on new website scans and new Doomsday Check lookups: a keyed one-way hash of the day and the network address, and a count. It cannot be turned back into the address and is deleted after that day.'],
  ['projects', 'If you save a project on scriptsold.com/projects: what it points at (a public GitHub, GitLab, Bitbucket or Azure DevOps repository name, a website address, or the names of dependency files with the package names and versions read from them, or the name of an online game and the website or news page of its publisher; never the code or the files themselves), the latest check of it (for each thing found: the file path and line number, or the address of the script on your website, and the name that matched there, such as "api.example.com"; never the line itself), whether you watch it, whether you turned on Fix-it pull requests for it, and the random part of its share link if you made one. Deleted when you delete the project or your account.'],
  ['project_changes', 'For a project you watch: what changed since the check before (for example a package that became deprecated), kept until the weekly-at-most email about it is sent. Deleted with the project or your account.'],
  ['scan_starts', 'How many scans were started each day from each Scriptsold page (for example /package/npm/request/). A count only: no address and nothing you scanned.'],
  ['scan_runs', 'For the same pages, each day: how many times the page was opened, and how many scans of each kind (code, repository, website, or our own example) were started, finished or failed, with the seconds they took added up. Also how often "Watch this" was pressed under a result, how many came back signed in and how many were saved, and how often the button at the top of a repository result was pressed and Fix-it turned on from there. Counts only: never the code, the address you scanned, a name or anything about you.'],
  ['vendor_risk', 'For the early warning on watched projects: each API vendor\'s website domain, the count of public warning signs (layoffs, an old last funding filing, departures, an acquisition, a silent changelog) with the dated public records and their links, and when it was looked up. Nothing about you.'],
  ['vendor_risk_calls', 'A log of those vendor look-ups: the domain, when, and what it cost us. Nothing about you.'],
  // Row 6055: the vendor page watch. Only vendors' own public pages; nothing about you.
  ['aftergame_games', 'The online games and worlds on scriptsold.com/aftergame: the name, whether and when its servers closed, its publisher, its official site and the link to the source of each fact. Public facts about games. Nothing about you.'],
  ['vendor_sites', 'The API vendors whose own pages we read: the website domain, the company name, why it is on the list (a watched project uses it, or our graveyard lists it) and when its home page was last read. Nothing about you.'],
  ['doomsday_audit', 'For the Doomsday Check (row 6194): for each company checked, what its own website shows anyone: the front-end libraries and versions on its home page, dates of its newest sitemap entry, blog post, archived copy, package release, code change and certificate, and the outside tools its page and email records name. Read once a week. Nothing about you.'],
  ['doomsday_status', 'For the Doomsday Check: for each company checked, which public status page answered, how many incidents it posted in the last 30 days and how many were major, the names, dates and links of the newest three, and when it was read (once a day). Nothing about you.'],
  ['vendor_pages', 'Up to four public pages of each of those vendors (prices, docs, changelog, status), the last text read from each (compressed), when it was read and whether it changed. Nothing about you.'],
  ['vendor_page_changes', 'What changed on those vendor pages: the lines added and removed, and the sentence that made it a warning sign. Nothing about you.'],
  ['vendor_robots', 'Each vendor website\'s own robots.txt rules, kept for a week so we read only what the site allows. Nothing about you.'],
  ['vendor_archive', 'Each weekly reading of a vendor\'s public price, terms, changelog, docs and status pages: when it was read, a fingerprint (SHA-256) of the text, and the text when it changed, chained so an old reading cannot be altered. Nothing about you.'],
  ['vendor_archive_events', 'The changes found between those readings (a price, a plan, the terms, an API being retired, a changelog gone quiet), with how sure we are. Nothing about you.'],
  ['price_known_requests', 'For our own test of how well we spot price changes: each request we made to a public web archive for ten vendors\' old price pages, its answer code and any wait it asked for. Nothing about you.'],
  ['price_known_copies', 'For that test: the text of those archived price pages (compressed) and when they were captured. Nothing about you.'],
  ['report_cards', 'For each website whose scan someone chose to share: the domain, when it was scanned and shared, the grade and the top three findings shown on its public card, and whether the site\'s owner listed it in search. Never a key or where a key sits. Nothing about the person who shared it.'],
  ['price_known_results','For that test: for each of the ten announced price changes, whether our price history found it. Nothing about you.'],
  ['graveyard_proposals', 'Possible new graveyard entries found on vendor pages, waiting for a person to approve them before anything is published. Nothing about you.'],
  ['github_app', 'One row: the Scriptsold GitHub App itself (its number, name and owner, and its key, stored encrypted). Nothing about you or your repositories.'],
  ['fixit_prs', 'For a repository with Fix-it turned on: which dead API a Fix-it pull request replaced, its branch and number, and whether it is open, closed or merged, so that a pull request you closed is never opened again. Never your code.'],
  ['runtime_signals', 'If you add a Runtime Watch key to a project: for each API answer your running code got that said the API is deprecated or going away, the API\'s host, the path with ids replaced by :id, the method and status, the text of that header (Sunset, Deprecation, a notice link, 410 Gone), and when it was first and last seen and how often. Never a body, a query string, a request header, a key or anything about your users. Only a one-way hash of the runtime key itself is stored, on the project. Deleted with the project or your account.'],
  ['runtime_candidates', 'Each API host and path first seen with such a signal in anyone\'s traffic, with the header text and dates, held for a person to check against the vendor\'s own notice before anything is added to the list. Not linked to any project or person.'],
  ['brands', 'If you set up the Fleet report under your own name: the company name, the accent colour, the size of the logo and, while you share it, the random part of the Fleet report link. The logo itself is kept as a PNG and a JPEG made in your browser, in a separate store, under your account number. Shown on your PDFs and on the shared Fleet page only. Deleted when you remove the logo, or with your account.'],
  ['webhooks', 'If you add a webhook on your list page: its address (which may hold a secret, as a Slack webhook address does), when you saved it, and how the last deliveries went (the HTTP status and a short fixed error text, never what the other side answered). Shown only to you. Deleted when you remove it or delete your account.'],
  // Row 6225: notices posted by vendors.
  ['vendor_claims', 'If you post notices for a company on scriptsold.com/announce: the domain you claimed, the random proof value we gave you, whether and how you proved it (DNS record or file) and when, and whether that domain looks like one we list. Linked to your account and deleted with it; notices you already published stay, as public statements of that domain.'],
  ['vendor_notices', 'Each notice a vendor posted: the domain, the notice itself (title, dates, endpoints, packages, links), its fingerprint, whether it waits for review, is published, held or withdrawn, and how many reports it got. Public once published. Nothing about the person who posted it is shown.'],
  ['vendor_notice_reach', 'For a published vendor notice: the account numbers of the people who watch that API and the numbers of the saved projects that use it, kept only to count how many have since moved. The vendor sees totals only, never who. Removed when the account or project is deleted.'],
  ['vendor_notice_reports', 'A report about a vendor notice: which notice, the reason chosen, when, and a keyed one-way hash of the network address (so one network counts once). No email address is asked for or stored.'],
  ['standards_signals', 'For the APIs we watch: Sunset and Deprecation headers their own servers send, and operations their public OpenAPI files mark as deprecated, with where and when they were read. Nothing about you.'],
  ['look_notes', 'Notes for the person who runs Scriptsold: mail that failed (counts only), notices to read again, sources that did not answer. No email address and nothing about you.'],
  ['jobs', 'When the scheduled work last ran. Nothing about you.'],
  ['team_members', 'If a Team plan owner adds you to their team: your email address, which team, and when. Deleted when the owner removes you or deletes their account.'],
  ['moves', 'If your team tracks a move off something that is ending (Team plan): what it is and its end date, the email address of the person who started it, which of the team\'s saved projects were in it with the dates their scans first found it and found it gone, which reminders were sent and, while it is shared, the random part of its read-only link. Deleted when the team stops tracking it or the owner deletes their account.'],
  ['move_records', 'When a tracked move is finished: a dated record of it (what it was, the projects and the dates each was found gone, who started it) and its hash, chained to the team\'s previous record, for the evidence packs. Deleted when the team owner deletes their account.'],
  ['fix_purchases', 'If you buy a whole fix: which ended service it is for, the public repository if you gave one, the replacement you chose, the email address the payment service gives us for the payment, its payment number, when it was paid, until when the year of Pro runs, and a one-way hash of the address of your page (the address itself is not kept). Never your code: it is read in your browser.'],
  ['fix_links', 'If you open your whole fix again from your Projects page: a one-way hash of the new address of that page, the payment number it belongs to, and when it was made.'],
  ['pack_purchases', 'If you buy a one-off exit-plan pack: the company it is for, the email address the payment service gives us for the payment, its payment number, when it was paid, and a one-way hash of the download link (the link itself is not kept).'],
  ['compliance_fields', 'If you fill the register and CRA fields of a project: what you typed there, such as your company\'s identifier (LEI), its contracts with the services the code uses, its business functions and your product\'s support period. Kept with the project, offered again for your next project, and deleted with the project. Never sent anywhere; it is put only into the files you download.'],
  ['compliance_packs', 'For each project and quarter whose exit-plan pack you downloaded: when, the pack hash, the previous quarter\'s pack hash, and a short summary of the items and how many register fields were still to fill, so the next pack can say what changed. Deleted with the project.'],
  ['stripe_events', 'The numbers of payment notices already handled, so none is handled twice. Nothing about you.'],
];
function privacyPage() {
  const rows = STORED.map(([name, text]) => `<li><code>${esc(name)}</code>: ${esc(text)}</li>`).join('\n');
  const body = `<p>This page says what Scriptsold stores about you and what it does not. It is the same list as the database tables, one line each.</p>
<p><strong>Updated 23 December 2026:</strong> companies can post notices about their own APIs on scriptsold.com/announce. What that stores is in the list below (<code>vendor_claims</code>, <code>vendor_notices</code>, <code>vendor_notice_reach</code>, <code>vendor_notice_reports</code>, <code>standards_signals</code>).</p>
<p><strong>Updated 21 December 2026:</strong> scriptsold.com now counts page visits and a few steps on its pages with PostHog. See <a href="#analytics" title="What the visit counts record and how to turn them off" aria-label="Visit counts: What the visit counts record and how to turn them off">Visit counts</a>.</p>
<h2>What is stored</h2>
<ul class="compact" id="stored">
${rows}
</ul>
<h2>What is not stored</h2>
<ul class="compact">
<li>The code or files you paste on our pages. The check runs in your browser and the text is never sent.</li>
<li>The code of a repository you scan by address. GitHub, GitLab and Azure DevOps repositories are read by your browser straight from them. A public Bitbucket repository is read by our server from Bitbucket's archive, in memory, and its files are sent to your browser only; nothing of it is kept or logged. A saved project's weekly check reads the same way and keeps only the results.</li>
<li>IP addresses and browser details, by Scriptsold itself (PostHog receives them with each visit count: see <a href="#analytics" title="What the visit counts record" aria-label="Visit counts: What the visit counts record">Visit counts</a>). The limit on how often a form can be used counts requests in short-lived memory and writes no log of addresses. Cloudflare, the company that runs our servers, keeps request records for a limited time: see <a href="#plugin" title="What Cloudflare keeps and for how long" aria-label="Request records at Cloudflare: What Cloudflare keeps and for how long">Request records at Cloudflare</a>. The website scan limit keeps only the hash described above.</li>
<li>Passwords. There are none.</li>
</ul>
<h2 id="extension">The Scriptsold Chrome extension</h2>
<p>The extension ("Is this site running dead code?") does nothing until you click its button. Then it reads the open page in your browser: the addresses of the scripts and stylesheets the page loads, version comments in the page's own files, and the version numbers the libraries report about themselves. It needs only two Chrome permissions, "active tab" and "scripting", which apply to the one tab you clicked on and only at that moment. It cannot read your browsing history or other tabs, and it runs nowhere by itself.</p>
<p>To check what it found, it sends only the library names and version numbers (for example "jquery 1.12.4") to scriptsold.com. It does not send the page's address, its content, or anything about you. That check keeps no record of who asked; the answer for each library and version is kept for a day, so the same question is not asked of the registries again. The extension stores nothing on your computer. "Scan this site in full" opens scriptsold.com in a new tab, and that full scan works as described above.</p>
<h2 id="plugin">The Scriptsold plugin for AI assistants (added 26 December 2026)</h2>
<p>When you use the plugin, your assistant sends us only what a check needs: the names you ask about, or the name and text of the one file you ask it to check. We read them once, in memory, to make the answer. To look up a package or a runtime we send its name and version, never your file, to that package's registry (for example npm or PyPI) or to endoflife.date. Take keys and passwords out of a file before you share it. The plugin asks for no name, email address or sign-in.</p>
<p>What is kept, and for how long:</p>
<ul class="compact">
<li>Your file and your list of names: not kept. They are gone when the answer is sent.</li>
<li>What a public registry says about a package or a runtime: one day, so that we do not ask the registry again. It does not say who asked.</li>
<li>An anonymous number for each person, which some assistants send, and the network address the request comes from (often your assistant's, not yours): used only to count checks, so that nobody overloads the service. A count is valid for one hour. The number and the address stay in the working memory of our server program until it clears old counts or restarts; we do not write them to a database or a file. We cannot tell from the number who you are.</li>
<li>Request records at Cloudflare, the company that runs our servers: the time, the address that was called, the network address it came from and the software that called. Cloudflare can keep a log of single requests for up to 7 days and traffic statistics for about a month. What you asked, your file and the anonymous number are not in them.</li>
</ul>
<p>What we do not do with any of this: no advertising, no sale, no profile of you, and no training of AI models. Nobody else gets it from us except the registries named above, which get a package or runtime name and version only. Your assistant's own maker handles your chat under its own privacy policy.</p>
<h2 id="analytics">Visit counts (added 21 December 2026)</h2>
<p>We count visits to learn which pages help people. The main scriptsold.com pages and the Doomsday Check, Prescience, Aftergame, How to Escape a Dead API, Google Custom Search, speech and transcription, picture model, Google Cloud model, and Firebase Dynamic Links pages send PostHog (an analytics service in the United States, posthog.com) a record of each page visit and of a few steps on the page: that a check box was used and whether it found something, and that a sign-up or watch link was pressed. Each record carries the page address without its search terms, the site that sent you and a campaign tag such as ref=producthunt, your browser and device type, and the country and city PostHog works out from your IP address. PostHog receives your IP address with each record and keeps it with the record.</p>
<p>Never in a record: your email address, what you type or paste into a box, and the code, files or repositories you check. The counts set no cookie and store nothing in your browser, so each visit is counted on its own and visits are not joined into a profile. Pages on watch.scriptsold.com (your list, sign-in, alerts) send no counts.</p>
<p>The scriptsold.com home page and the other main pages (not the Doomsday Check, Prescience, Aftergame, How to Escape a Dead API, Google Custom Search, speech and transcription, picture model, Google Cloud model, and Firebase Dynamic Links pages) also load Microsoft Clarity, which records how a page is used, such as clicks and scrolling, and sets its own cookies.</p>
<p>To opt out: with Global Privacy Control or Do Not Track turned on in your browser, no PostHog record is sent. Opening any scriptsold.com page once with <code>?clarity_optout=1</code> at the end of its address stops both PostHog and Clarity in that browser (<code>?clarity_optout=0</code> undoes it).</p>
<h2 id="payments">Paid plans, the exit-plan pack and the whole fix (added 21 December 2026, the whole fix 29 December 2026)</h2>
<p>Payments are taken by Stripe (stripe.com) on its own payment page. Scriptsold never sees or stores your card. What we keep is listed above under <code>subscribers</code>, <code>team_members</code>, <code>pack_purchases</code> and <code>fix_purchases</code>. You can cancel a plan at any time from Manage billing on your Projects page; it then runs to the end of the period you paid for.</p>
<h2>Cookies, scripts and other sites</h2>
<p>If you press "Watch this" under a scan before you sign in, your own browser keeps the address you scanned (for dependency files: their names and the package names and versions, never code), so you do not have to scan again. It is removed when it is used, when you press "Not now", or the first time you open your Projects page more than 24 hours later.</p>
<p>Scriptsold sets one cookie, only when you sign in: it keeps you signed in for 30 days and cannot be read by scripts. Clarity's own cookies are described above. Apart from the visit counts above, no page asks another site for anything.</p>
<h2>Who handles your email address</h2>
<p>The site is hosted by Cloudflare. Emails are sent through Amazon SES in the US East (Ohio) region. Both handle your address only to do that work.</p>
<h2>Leaving</h2>
<p>Every alert has an unsubscribe link that works in one click without signing in. ${link('/manage', 'Your list', 'Sign in to delete your account and everything stored with it')} lets you delete your account and everything stored with it.</p>
<h2>Who runs this</h2>
<p>Scriptsold and its Sunset Watch alerts are run from ${esc(POSTAL_ADDRESS)}. Write to ${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Scriptsold')}.</p>`;
  return shell({ title: `Privacy | ${SITE_NAME}`, description: 'What Scriptsold stores about you and for how long.', heading: 'Privacy', body });
}
function aboutPage(reg) {
  const c = reg.counts;
  const withPackages = reg.apis.filter((a) => a.packages);
  const body = `<p>Sunset Watch is the Scriptsold feature that tells you when an API you depend on announces its shutdown, a new end date, or a move. Scriptsold also scans code for those calls and rewrites them.</p>
<h2>How it works</h2>
<ol class="compact">
<li>Sign up with your email address. We send one link. Nothing is sent to you until you open it.</li>
<li>Tick the APIs you use, on the home page before signing up or on your list after. You can also paste your code, and your browser finds the listed APIs it calls.</li>
<li>When a watched API changes, one email tells you what changed, with the source and the replacement if one is known. Several changes on one day come in one email.</li>
</ol>
<h2>What is watched</h2>
<p>${c.total} APIs today: ${c.ended} ended, ${c.scheduled} scheduled and ${c.moved} moved. Only listed APIs are watched. Code is matched by address, path, header and SDK name; dependency files by package name, which is recorded for ${withPackages.length} services only (${esc(withPackages.map((a) => a.name).join(', '))}).</p>
<dl class="defs">${STATUS_DEFINITIONS.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl>
<h2>Where the facts come from</h2>
<p>Every service on the list has a link to the source we read and the date we read it. Nothing is called shut down unless its source says so. An alert is only sent for a change that was recorded in the list by a person who read the notice. A web page that changed is never turned into an alert by itself.</p>
<h2>How the list is checked</h2>
<p>Once a month the notice pages are read once each, to see whether a page has gone, moved or changed. This check only tells the person who runs the list to look. It does not change a status or a date and sends nothing to you. The check identifies itself as <code>${esc(RECHECK_UA)}</code>, obeys each site's robots.txt and stops if a site asks it to slow down. ${link('https://scriptsold.com/bot', 'About ScriptsoldBot', 'What the checker reads, how often, and how to keep it out with robots.txt')}.</p>
<h2>Contact</h2>
<p>${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Scriptsold')}. ${esc(POSTAL_ADDRESS)}.</p>`;
  return shell({ title: `About | ${SITE_NAME}`, description: 'How Scriptsold Sunset Watch works, where its facts come from and how it checks them.', heading: 'About Sunset Watch', body });
}
function notFoundPage() {
  const body = `<p>There is no page at this address.</p>
<p>${link('/', 'Go to the home page', 'Every watched API and its status')}.</p>`;
  return shell({ title: `Page not found | ${SITE_NAME}`, description: 'There is no page at this address.', heading: 'Nothing here', body });
}
// Returns { 'path under public/': html }.
// Row 5992: the registry without AI model retirements. Those have no service page, graveyard row or home row; their
// page is the Sunset Calendar page (calendar.mjs), and the calendar, its feeds and the sitemap take the whole registry.
const apiOnlyCache = new WeakMap();
export function apiOnly(reg) {
  if (!reg.apis.some((a) => a.retirement)) return reg;
  if (!apiOnlyCache.has(reg)) apiOnlyCache.set(reg, { ...reg, apis: reg.apis.filter((a) => !a.retirement) });
  return apiOnlyCache.get(reg);
}
export function buildPages(full, options = {}) {
  const reg = apiOnly(full);
  const out = {
    'index.html': homePage(reg),
    'confirm.html': confirmPage(),
    'signin.html': signinPage(),
    'manage.html': managePage(reg),
    'privacy.html': privacyPage(),
    'about.html': aboutPage(reg),
    '404.html': notFoundPage(),
  };
  for (const a of reg.apis) out[`service/${a.id}/index.html`] = servicePage(a, options[a.id] || []);
  Object.assign(out, calendarPages(full));
  Object.assign(out, migratePages(reg));
  const g = graveyardOf(reg);
  for (const f of g.pages) out[f] = g.files[f];
  // every page meant to be found names its own address
  for (const file of publicFiles(full)) out[file] = out[file].replace(/<meta name="description"[^>]*>/, (tag) => `${tag}<link rel="canonical" href="${SITE_ORIGIN}${addressOf(file)}">`);
  return out;
}

// ---- what search engines are told about (T3484) ----
export const SITE_ORIGIN = 'https://watch.scriptsold.com';
// IndexNow: the key is public by design (the file proves we run the host). The same public key our other sites serve.
export const INDEXNOW_KEY = '0efdb37f20753eb2c669c88f6ac4ffe4';
// The pages meant to be found. Pages reached from an emailed link, and the 404 page, are not among them.
export const publicFiles = (full) => { const reg = apiOnly(full); return ['index.html', 'about.html', 'privacy.html', 'calendar/index.html', ...calendarPagesOf(full).filter((a) => !a.retirement || a.retirement.indexable).map((a) => calendarPageFile(a.id)), ...reg.apis.map((a) => `service/${a.id}/index.html`), ...migrateFiles(), ...graveyardOf(reg).pages]; };
// Row 5895: the graveyard pages, built once per registry object.
const graveyardCache = new WeakMap();
export function graveyardOf(reg) {
  if (!graveyardCache.has(reg)) graveyardCache.set(reg, graveyardAssets(reg));
  return graveyardCache.get(reg);
}
// The address a static file is served at: /, /about, /service/<id>/
export const addressOf = (file) => `/${file.replace(/index\.html$/, '').replace(/\.html$/, '')}`;
export const sitemapXml = (reg) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicFiles(reg).map((f) => `  <url><loc>${SITE_ORIGIN}${addressOf(f)}</loc></url>\n`).join('')}</urlset>
`;
export const counts = (registry) => coverageCounts(registry);
