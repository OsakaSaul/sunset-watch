// The HTML of the site, built from data/registry.json. scripts/build-site.mjs writes the result into public/.
// Every page goes through shell(), so the skip link, landmarks, footer and disclaimer cannot be forgotten, and every
// link and control goes through link() or control(), so each has a title and an aria-label that contains its text.
import { coverageCounts } from '../src/lib/registry.js';
import { DISCLAIMER, FOXAPIS_KEY_URL, POSTAL_ADDRESS } from '../src/emails/common.js';
import { calendarPages, hasPage as hasCalendarPage, pageFile as calendarPageFile, pagesOf as calendarPagesOf } from './calendar.mjs';
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const SITE_NAME = 'Sunset Watch';
export const CONTACT = 'hello@scriptsold.com';
export const RECHECK_UA = 'SunsetWatch/1.0 (+https://watch.scriptsold.com/about; hello@scriptsold.com)';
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
export function field({ id, label, tip, type = 'text', extra = '', errorId }) {
  return `<div class="field"><label for="${id}">${esc(label)}</label>
<input type="${type}" id="${id}" name="${id}" ${extra} title="${esc(tip)}" aria-label="${esc(`${label}: ${tip}`)}"${errorId ? ` aria-describedby="${errorId}"` : ''}>
${errorId ? `<p class="error" id="${errorId}" role="alert" hidden></p>` : ''}</div>`;
}
const NAV = [
  ['/', 'Home', 'Choose the services to watch'],
  ['/calendar/', 'Calendar', 'Every announced API shutdown date, soonest first'],
  ['/manage', 'Your list', 'See and change the services you watch'],
  ['/about', 'About', 'What Sunset Watch is and how it checks'],
  ['/privacy', 'Privacy', 'What Sunset Watch stores and for how long'],
];
export function shell({ file, title, description, heading, body, script, wide = false, css = '/styles.css', head = '' }) {
  const nav = NAV.map(([href, text, tip]) => `<li>${link(href, text, tip)}</li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="stylesheet" href="${css}">${head ? `\n${head}` : ''}
</head>
<body>
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="top">
<p class="brand">${link('/', SITE_NAME, 'Sunset Watch home page')} <span>by Scriptsold</span></p>
<nav aria-label="Main"><ul>${nav}</ul></nav>
</header>
<main id="main-content"${wide ? ' class="wide"' : ''}>
${heading ? `<h1>${esc(heading)}</h1>\n` : ''}${body}
</main>
<footer>
<p class="disclaimer">${esc(DISCLAIMER)}</p>
<p>Sunset Watch by Scriptsold. Questions: ${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Sunset Watch')}.</p>
<p>${link('/privacy', 'Privacy', 'What Sunset Watch stores and for how long')} · ${link('/about', 'About', 'What Sunset Watch is and how it checks')} · ${link('/calendar.ics', 'Add to calendar', 'Subscribe to every announced API shutdown date in your calendar app (iCal)')}</p>
</footer>
${script ? `<script type="module" src="${esc(script)}"></script>\n` : ''}</body>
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
function servicePage(a) {
  const body = `<p class="badge-row"><span class="badge ${a.status}">${esc(statusLabel(a))}</span></p>
<p>${esc(statusSentence(a))}</p>
<h2>What the source says</h2>
<p>${esc(a.summary)}</p>
${a.quote ? `<blockquote>${esc(a.quote)}</blockquote>\n` : ''}<p>${link(a.source.url, 'Source', `The source we read for ${a.name}, on ${a.source.read_on}`, 'rel="noopener"')} (read on ${esc(a.source.read_on)}).</p>
<p id="recheck" data-id="${esc(a.id)}">Source re-checked: no result yet.</p>
<h2>A replacement</h2>
${replacementBlock(a)}
<p class="cta">${link(`/#watch=${a.id}`, 'Watch this service', `Choose ${a.name} on the home page and get an email when its notice changes`, 'class="button"')}${hasCalendarPage(a) ? ` ${link(`/calendar/${a.id}/`, 'What to do before the shutdown', `The shutdown date, what breaks and the migration steps for ${a.name}`)}` : ''}</p>`;
  return shell({ file: `service/${a.id}/index.html`, title: `${a.name}: status and dates | ${SITE_NAME}`, description: `${a.name}: ${statusLabel(a)}, from its own notice.`, heading: a.name, body, script: '/service.js' });
}
// ---- home ----
function serviceItem(a) {
  const id = `w-${a.id}`;
  const ended = a.status === 'ended';
  return `<li class="svc" data-id="${esc(a.id)}" data-name="${esc(a.name.toLowerCase())}">
<input type="checkbox" id="${id}" data-service="${esc(a.id)}" title="${esc(`Watch ${a.name}`)}" aria-label="${esc(`Watch ${a.name} (${statusLabel(a)})`)}">
<label for="${id}">${esc(a.name)}</label>
<span class="badge ${a.status}">${esc(ended ? `Already ended ${a.date}` : statusLabel(a))}</span>
<span class="svc-links">${link(`/service/${a.id}/`, 'Details', `Status, dates and the notice for ${a.name}`)} ${link(a.source.url, 'Source', `The source we read for ${a.name}, on ${a.source.read_on}`, 'rel="noopener"')}</span>
</li>`;
}
function homePage(reg) {
  const c = reg.counts;
  const withPackages = reg.apis.filter((a) => a.packages);
  const list = reg.apis.map(serviceItem).join('\n');
  const body = `<section class="hero">
<p class="kicker">An early warning for the API graveyard</p>
<p class="tagline">Hear about a shutdown before it happens.</p>
<p class="lead">Choose the APIs your code depends on. We email you when one of them announces that it is shutting down, changes its end date, or moves. Every alert is based on a recorded change and links to its source.</p>
</section>
<section aria-labelledby="how">
<h2 id="how">How it works</h2>
<ol class="steps">
<li>Choose the services you use, or paste your code and let your browser find them.</li>
<li>Enter your email address. We send one link. Nothing is watched until you open it.</li>
<li>When a watched service changes, one email tells you what changed, with the source and the replacement if one is known.</li>
</ol>
</section>
<section aria-labelledby="coverage">
<h2 id="coverage">What is watched</h2>
<p id="coverage-text">${c.total} services are watched: ${c.ended} ended, ${c.scheduled} scheduled and ${c.moved} moved. Only listed services are watched. If yours is missing, ask for it below.</p>
<dl class="defs">${STATUS_DEFINITIONS.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl>
</section>
<form id="watch-form" novalidate>
<section aria-labelledby="paste-h">
<h2 id="paste-h">Paste your code</h2>
<p>Paste code, a package.json or a requirements.txt. The check runs in your browser: nothing you paste is sent anywhere or stored.</p>
<div class="field"><label for="paste-text">Code, package.json or requirements.txt</label>
<textarea id="paste-text" rows="8" spellcheck="false" autocomplete="off" title="Paste your code here. It stays in your browser." aria-label="Code, package.json or requirements.txt: paste it here, it stays in your browser"></textarea></div>
<p>${button('Check my code', 'Find the listed services your code calls and tick them below', 'id="paste-run"')}</p>
<p class="note">Code is matched by address, path, header and SDK name. Dependency files are matched by package name, which is recorded for ${withPackages.length} services only: ${esc(withPackages.map((a) => a.name).join(', '))}.</p>
<div id="paste-result" aria-live="polite" tabindex="-1"></div>
</section>
<section aria-labelledby="pick-h">
<h2 id="pick-h">Choose what to watch</h2>
<div class="field"><label for="search">Search the list</label>
<input type="search" id="search" autocomplete="off" title="Type part of a service name to filter the list" aria-label="Search the list: type part of a service name to filter the list"></div>
<p id="selected-count" aria-live="polite">0 services chosen</p>
<ul class="svc-list" id="svc-list">
${list}
</ul>
<p id="no-match" hidden>No service in the list matches that search. Only listed services are watched.</p>
</section>
<section aria-labelledby="email-h">
<h2 id="email-h">Where should the alerts go?</h2>
${field({ id: 'email', label: 'Your email address', tip: 'Where we send the confirmation link and the alerts', type: 'email', extra: 'autocomplete="email" inputmode="email"', errorId: 'email-error' })}
<p>${submit('Send me a confirmation link', 'Start watching the chosen services after you open the link in the email', 'id="subscribe-btn"')}</p>
<div id="result" aria-live="polite" tabindex="-1"></div>
</section>
</form>
<noscript><p class="note">This form needs JavaScript to send your choices. Nothing else on the site does.</p></noscript>
<section aria-labelledby="request-h">
<h2 id="request-h">Is a service missing?</h2>
<p>Tell us the name and, if you have it, the address of its shutdown notice. We store only what you type here, with no email address.</p>
<form id="request-form" novalidate>
${field({ id: 'req-name', label: 'Service name', tip: 'The name of the service you want watched', extra: 'maxlength="100" autocomplete="off"', errorId: 'req-name-error' })}
${field({ id: 'req-url', label: 'Address of its notice (optional)', tip: 'An https address of the notice, if you have one', type: 'url', extra: 'maxlength="200" autocomplete="off"', errorId: 'req-url-error' })}
<p>${submit('Ask for this service', 'Send the name and address to the person who runs Sunset Watch', 'id="request-btn"')}</p>
<div id="request-result" aria-live="polite" tabindex="-1"></div>
</form>
</section>
<p class="note">Already watching? ${link('/signin', 'Sign in', 'Get a sign-in link by email to change your list')} with your email address. There are no passwords.</p>`;
  return shell({ file: 'index.html', title: `${SITE_NAME}: hear about an API shutdown before it happens`, description: 'Email alerts when an API you use announces its shutdown, a new end date or a move.', heading: SITE_NAME, body, script: '/app.js', wide: true });
}
// ---- the other pages ----
function confirmPage() {
  const body = `<p id="confirm-intro">Press the button to confirm your email address and start watching the services you chose.</p>
<p>${button('Confirm my email address', 'Confirm and start watching the services you chose', 'id="confirm-btn" hidden')}</p>
<div id="confirm-result" aria-live="polite" tabindex="-1"></div>
<p id="confirm-missing" hidden>This page needs the link from your email. Open the link in the email again, or ${link('/', 'ask for a new link', 'Go to the home page and enter your email address again')}.</p>
<p id="confirm-after" hidden>${link('/manage', 'Your list', 'See and change the services you watch')}</p>`;
  return shell({ title: `Confirm your email | ${SITE_NAME}`, description: 'Confirm your email address for Sunset Watch.', heading: 'Confirm your email', body, script: '/confirm.js' });
}
function signinPage() {
  const body = `<section id="signin-link" hidden>
<p>Press the button to sign in. The link works once and only for a short time.</p>
<p>${button('Sign in', 'Open your list of watched services', 'id="signin-btn"')}</p>
</section>
<section id="signin-ask">
<p>Enter the email address you signed up with. We send a link that signs you in for 30 days on this device. There are no passwords.</p>
<form id="signin-form" novalidate>
${field({ id: 'signin-email', label: 'Your email address', tip: 'The address you signed up with', type: 'email', extra: 'autocomplete="email" inputmode="email"', errorId: 'signin-error' })}
<p>${submit('Email me a sign-in link', 'Send a link that signs you in', 'id="signin-ask-btn"')}</p>
</form>
</section>
<div id="signin-result" aria-live="polite" tabindex="-1"></div>`;
  return shell({ title: `Sign in | ${SITE_NAME}`, description: 'Sign in to Sunset Watch with an emailed link.', heading: 'Sign in', body, script: '/signin.js' });
}
function managePage() {
  const body = `<p id="manage-loading">Loading your list.</p>
<section id="manage-signedout" hidden>
<p>You are not signed in. ${link('/signin', 'Get a sign-in link', 'Ask for a link by email that signs you in')} to see and change your list.</p>
</section>
<div id="manage-signedin" hidden>
<p>Signed in as <strong id="manage-email"></strong>.</p>
<section aria-labelledby="mw-h"><h2 id="mw-h">Services you watch</h2>
<ul id="watch-list" class="plain"></ul>
<p id="watch-empty" hidden>You are not watching any service.</p>
<div class="field"><label for="add-select">Add a service</label>
<select id="add-select" title="Choose a service to add to your list" aria-label="Add a service: choose a service to add to your list"></select></div>
<p>${button('Add to my list', 'Watch the service chosen above', 'id="add-btn"')}</p>
<p class="error" id="manage-error" role="alert" hidden></p>
</section>
<section aria-labelledby="ms-h"><h2 id="ms-h">What we sent you</h2>
<ul id="sent-list" class="plain"></ul>
<p id="sent-empty" hidden>No alert has been sent to you yet.</p>
</section>
<section aria-labelledby="mo-h"><h2 id="mo-h">Sign out or delete</h2>
<p>${button('Sign out', 'End this sign-in on this device', 'id="logout-btn"')}</p>
<p>Deleting your account removes your address, your list, your sign-in links and the record of what we sent you. It cannot be undone.</p>
<div class="field"><input type="checkbox" id="delete-ok" title="Tick to confirm that you want to delete your account" aria-label="I want to delete my account and everything stored with it: tick to confirm">
<label for="delete-ok">I want to delete my account and everything stored with it</label></div>
<p>${button('Delete my account', 'Delete your account and everything stored with it', 'id="delete-btn"')}</p>
</section>
</div>
<div id="manage-result" aria-live="polite" tabindex="-1"></div>`;
  return shell({ title: `Your list | ${SITE_NAME}`, description: 'See and change the services you watch.', heading: 'Your list', body, script: '/manage.js' });
}
// The table of what is stored. tests/privacy.test.js compares it with migrations/*.sql, so a new table cannot be
// added without the privacy page saying what it holds.
export const STORED = [
  ['subscribers', 'Your email address, when you asked to join, when you confirmed, and whether you are pending, confirmed or have left. Kept until you delete your account. If you unsubscribe, the row and your list are deleted after 24 hours (the time you have to press Undo). A sign-up you never confirm is deleted after 7 days.'],
  ['watches', 'The services you chose to watch and the date you chose them. Deleted with your account.'],
  ['tokens', 'A row for each confirmation or sign-in link: which account it belongs to, when it expires and whether it was used. The link itself is not stored. Deleted when it has expired, or with your account.'],
  ['sessions', 'When you sign in, one random value is placed in your browser, and only a one-way hash of it is stored here, with its expiry. It lasts 30 days.'],
  ['outbox', 'Every email we send or tried to send: the address, the kind of email, the services and changes it was about, and the time. This is the record shown as "What we sent you". Deleted with your account.'],
  ['delivered_events', 'A note of which change was already emailed to you, so that no change is emailed twice. Deleted with your account.'],
  ['suppressions', 'If you unsubscribe, or an email to you bounces or you mark it as spam, a keyed one-way hash of your address is kept so that we do not email you again. It cannot be turned back into your address.'],
  ['service_requests', 'The service name and address you type into the "Is a service missing?" form. No email address is asked for or stored.'],
  ['services', 'The list of watched services and their status, taken from public notices. Nothing about you.'],
  ['service_events', 'The recorded changes to those services. Nothing about you.'],
  ['source_checks', 'The monthly check of each public notice page. Nothing about you.'],
  ['jobs', 'When the scheduled work last ran. Nothing about you.'],
];
function privacyPage() {
  const rows = STORED.map(([name, text]) => `<li><code>${esc(name)}</code>: ${esc(text)}</li>`).join('\n');
  const body = `<p>This page says what Sunset Watch stores about you and what it does not. It is the same list as the database tables, one line each.</p>
<h2>What is stored</h2>
<ul class="plain" id="stored">
${rows}
</ul>
<h2>What is not stored</h2>
<ul class="plain">
<li>The code or files you paste. The check runs in your browser and the text is never sent.</li>
<li>IP addresses and browser details. The limit on how often a form can be used counts requests in short-lived memory and writes no log of addresses.</li>
<li>Passwords. There are none.</li>
</ul>
<h2>Cookies, scripts and other sites</h2>
<p>One cookie is set, only when you sign in: it keeps you signed in for 30 days and cannot be read by scripts. There is no analytics script, and no page asks another site for anything.</p>
<h2>Who handles your email address</h2>
<p>The site is hosted by Cloudflare. Emails are sent through Amazon SES in the US East (Ohio) region. Both handle your address only to do that work.</p>
<h2>Leaving</h2>
<p>Every alert has an unsubscribe link that works in one click without signing in. ${link('/manage', 'Your list', 'Sign in to delete your account and everything stored with it')} lets you delete your account and everything stored with it.</p>
<h2>Who runs this</h2>
<p>Sunset Watch is run by Scriptsold, ${esc(POSTAL_ADDRESS)}. Write to ${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Sunset Watch')}.</p>`;
  return shell({ title: `Privacy | ${SITE_NAME}`, description: 'What Sunset Watch stores about you and for how long.', heading: 'Privacy', body });
}
function aboutPage(reg) {
  const c = reg.counts;
  const body = `<p>Sunset Watch tells you when an API you depend on announces its shutdown, a new end date, or a move. It is made by Scriptsold, the people behind a tool that rewrites old API calls.</p>
<h2>Where the facts come from</h2>
<p>Every service on the list has a link to the source we read and the date we read it. Nothing is called shut down unless its source says so. An alert is only sent for a change that was recorded in the list by a person who read the notice. A web page that changed is never turned into an alert by itself.</p>
<h2>How the list is checked</h2>
<p>Once a month the notice pages are read once each, to see whether a page has gone, moved or changed. This check only tells the person who runs the list to look. It does not change a status or a date and sends nothing to you. The check identifies itself as <code>${esc(RECHECK_UA)}</code> and stops if a site asks it to slow down.</p>
<h2>What the words mean</h2>
<dl class="defs">${STATUS_DEFINITIONS.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl>
<p>${c.total} services are watched today: ${c.ended} ended, ${c.scheduled} scheduled and ${c.moved} moved. Only listed services are watched.</p>
<h2>Contact</h2>
<p>${link(`mailto:${CONTACT}`, CONTACT, 'Write to the person who runs Sunset Watch')}. ${esc(POSTAL_ADDRESS)}.</p>`;
  return shell({ title: `About | ${SITE_NAME}`, description: 'What Sunset Watch is, where its facts come from and how it checks them.', heading: 'About Sunset Watch', body });
}
function notFoundPage() {
  const body = `<p>There is no page at this address. It may have been buried.</p>
<p>${link('/', 'Go to the home page', 'Choose the services to watch')}.</p>`;
  return shell({ title: `Page not found | ${SITE_NAME}`, description: 'There is no page at this address.', heading: 'Nothing here', body });
}
// Returns { 'path under public/': html }.
export function buildPages(reg) {
  const out = {
    'index.html': homePage(reg),
    'confirm.html': confirmPage(),
    'signin.html': signinPage(),
    'manage.html': managePage(),
    'privacy.html': privacyPage(),
    'about.html': aboutPage(reg),
    '404.html': notFoundPage(),
  };
  for (const a of reg.apis) out[`service/${a.id}/index.html`] = servicePage(a);
  Object.assign(out, calendarPages(reg));
  // every page meant to be found names its own address
  for (const file of publicFiles(reg)) out[file] = out[file].replace(/<meta name="description"[^>]*>/, (tag) => `${tag}<link rel="canonical" href="${SITE_ORIGIN}${addressOf(file)}">`);
  return out;
}

// ---- what search engines are told about (T3484) ----
export const SITE_ORIGIN = 'https://watch.scriptsold.com';
// IndexNow: the key is public by design (the file proves we run the host). The same public key our other sites serve.
export const INDEXNOW_KEY = '0efdb37f20753eb2c669c88f6ac4ffe4';
// The pages meant to be found. Pages reached from an emailed link, and the 404 page, are not among them.
export const publicFiles = (reg) => ['index.html', 'about.html', 'privacy.html', 'calendar/index.html', ...calendarPagesOf(reg).map((a) => calendarPageFile(a.id)), ...reg.apis.map((a) => `service/${a.id}/index.html`)];
// The address a static file is served at: /, /about, /service/<id>/
export const addressOf = (file) => `/${file.replace(/index\.html$/, '').replace(/\.html$/, '')}`;
export const sitemapXml = (reg) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicFiles(reg).map((f) => `  <url><loc>${SITE_ORIGIN}${addressOf(f)}</loc></url>\n`).join('')}</urlset>
`;
export const counts = (registry) => coverageCounts(registry);
