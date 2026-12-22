// Row 6194 (v0.1.0): the Doomsday site audit. For one company's website, read from what anyone can see (its home page,
// the scripts it loads, its sitemap, its DNS records, archived copies of its home page, its package registry entries and
// its public code host): NEGLECT SIGNS (old front-end libraries, no sign of updates) and its TOOL STACK (chat widget,
// email provider, analytics, forms and so on), each tool with flags and 1-3 alternatives linked to their own pricing
// pages. Every finding carries the date and the link it comes from; nothing is guessed: what could not be read is said.
// Copy rule: no data-source or model names in the text people read (links are fine).
import { scanSite, fetchText, robotsAllows } from '../api/site-scan.js';
import { VENDOR_PACKAGES, cleanVendorDomain } from './vendor-risk.js';

export const AUDIT_VERSION = '0.3.0';   // 0.3.0 row 6197: a record of every check (the report's "Also checked"). 0.2.1: 0.2.1: Discord no-answer vs dead invite. 0.2.0 row 6195: API version, mobile apps, job posts, browser extensions, Discord community
// 0.1.2   // 0.1.2: never Cloudflare from headers (a Worker's own fetch carries CF-Ray and Server: cloudflare)
export const AUDIT_DAYS = 7;           // a stored audit is used for a week
const DAY = 86400000;
const UA = 'scriptsold-doomsday/0.1 (+https://scriptsold.com/doomsday)';
const T = 8000;

// ── small helpers ────────────────────────────────────────────────────────────────────────────────────────────────────
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysSince = (date, nowMs) => Math.floor((nowMs - Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`)) / DAY);
const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').slice(0, 10)) && !Number.isNaN(Date.parse(String(s).slice(0, 10)));
const ago = (days) => (days >= 730 ? `${Math.floor(days / 365)} years ago` : days >= 60 ? `${Math.floor(days / 30)} months ago` : `${days} days ago`);
async function getJson(ctx, url, opts = {}) {
  try {
    const r = await ctx.fetch(url, { ...opts, headers: { 'user-agent': UA, accept: 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(opts.timeout || T) });
    if (!r.ok) return { status: r.status, data: null };
    return { status: r.status, data: await r.json() };
  } catch { return { status: 0, data: null }; }
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
/** Every full date written in a page (ISO dates, <time datetime>, "March 3, 2024", "3 March 2024"), not in the future. */
export function datesInHtml(html, nowMs) {
  const out = [];
  const s = String(html || '');
  for (const m of s.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b/g)) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of s.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})\b/gi)) out.push(`${m[3]}-${pad(MONTHS[m[1].toLowerCase().slice(0, 3)])}-${pad(m[2])}`);
  for (const m of s.matchAll(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+(20\d{2})\b/gi)) out.push(`${m[3]}-${pad(MONTHS[m[2].toLowerCase().slice(0, 3)])}-${pad(m[1])}`);
  const today = iso(nowMs);
  return [...new Set(out)].filter((d) => okDate(d) && d >= '2000-01-01' && d <= today).sort();
}
/** The newest copyright year in the page footer text (the last 4000 characters before </body>), or null. */
export function copyrightYear(html) {
  const s = String(html || '');
  const end = s.search(/<\/body>/i);
  const tail = s.slice(Math.max(0, (end > 0 ? end : s.length) - 8000));
  let best = null;
  for (const m of tail.matchAll(/(?:©|&copy;|&#169;|\(c\)|copyright)\s*(?:[^<\d]{0,40})?((?:19|20)\d{2})(?:\s*(?:-|–|&ndash;|to)\s*((?:19|20)\d{2}))?/gi)) {
    const y = Number(m[2] || m[1]);
    if (!best || y > best) best = y;
  }
  return best;
}
const attrOf = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(2).find((x) => x !== undefined) ?? null;
/** Links on the page: [{ url, text }] (absolute). */
export function linksOf(html, base) {
  const out = [];
  for (const m of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = attrOf(` ${m[1]}`, 'href');
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
    try { out.push({ url: new URL(href.replace(/&amp;/g, '&'), base).toString(), text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }); } catch { /* not an address */ }
  }
  return out;
}

// ── tools: what a page and DNS show ──────────────────────────────────────────────────────────────────────────────────
// cat: the kind of tool. dom: the vendor's own domain (to match our records of its APIs and its Doomsday result).
// fox: the GetFoxChat comparison page slug for chat widgets (verified to exist on getfoxchat.com, row 6194).
export const CATS = {
  chat: { label: 'Chat or support widget', effort: 'S' },
  email: { label: 'Email (mailboxes)', effort: 'L' },
  sending: { label: 'Email sending', effort: 'M' },
  analytics: { label: 'Analytics', effort: 'S' },
  tags: { label: 'Tag manager', effort: 'M' },
  recording: { label: 'Session recording', effort: 'S' },
  forms: { label: 'Forms', effort: 'S' },
  scheduling: { label: 'Scheduling', effort: 'S' },
  payments: { label: 'Payments', effort: 'L' },
  newsletter: { label: 'Newsletter', effort: 'M' },
  errors: { label: 'Error tracking', effort: 'S' },
  changelog: { label: 'Changelog and announcements', effort: 'S' },
  cms: { label: 'Site builder or CMS', effort: 'L' },
  enrichment: { label: 'Company data', effort: 'M' },
  hosting: { label: 'Hosting or CDN', effort: 'M' },
};
const R = (s) => new RegExp(s, 'i');
export const TOOLS = [
  // chat and support widgets
  { id: 'intercom', name: 'Intercom', cat: 'chat', dom: 'intercom.com', fox: 'vs-intercom', re: R('widget\\.intercom\\.io|js\\.intercomcdn\\.com|intercomSettings') },
  { id: 'crisp', name: 'Crisp', cat: 'chat', dom: 'crisp.chat', fox: 'vs-crisp', re: R('client\\.crisp\\.chat|CRISP_WEBSITE_ID|\\$crisp\\b') },
  { id: 'helpscout', name: 'Help Scout Beacon', cat: 'chat', dom: 'helpscout.com', fox: 'vs-helpscout', re: R('beacon-v2\\.helpscout\\.net|Beacon\\(\\s*["\']init') },
  { id: 'zendesk', name: 'Zendesk', cat: 'chat', dom: 'zendesk.com', fox: 'vs-zendesk', re: R('static\\.zdassets\\.com|ze-snippet|zopim') },
  { id: 'tawk', name: 'Tawk.to', cat: 'chat', dom: 'tawk.to', fox: 'vs-tawk', re: R('embed\\.tawk\\.to') },
  { id: 'drift', name: 'Drift', cat: 'chat', dom: 'drift.com', fox: 'vs-drift', re: R('js\\.driftt\\.com|drift\\.com/core') },
  { id: 'livechat', name: 'LiveChat', cat: 'chat', dom: 'livechat.com', fox: 'vs-livechat', re: R('cdn\\.livechatinc\\.com') },
  { id: 'tidio', name: 'Tidio', cat: 'chat', dom: 'tidio.com', fox: 'vs-tidio', re: R('code\\.tidio\\.co') },
  { id: 'hubspot-chat', name: 'HubSpot chat', cat: 'chat', dom: 'hubspot.com', fox: 'vs-hubspot', re: R('js\\.usemessages\\.com') },
  { id: 'freshchat', name: 'Freshchat', cat: 'chat', dom: 'freshworks.com', fox: 'vs-freshchat', re: R('wchat\\.freshchat\\.com|fw-cdn\\.com') },
  { id: 'olark', name: 'Olark', cat: 'chat', dom: 'olark.com', fox: 'vs-olark', re: R('static\\.olark\\.com') },
  { id: 'chatra', name: 'Chatra', cat: 'chat', dom: 'chatra.com', fox: 'vs-chatra', re: R('call\\.chatra\\.io') },
  { id: 'smartsupp', name: 'Smartsupp', cat: 'chat', dom: 'smartsupp.com', fox: 'vs-smartsupp', re: R('smartsuppchat\\.com') },
  { id: 'jivochat', name: 'JivoChat', cat: 'chat', dom: 'jivochat.com', fox: 'vs-jivochat', re: R('code\\.jivosite\\.com|code\\.jivo\\.ru') },
  { id: 'liveagent', name: 'LiveAgent', cat: 'chat', dom: 'liveagent.com', fox: 'vs-liveagent', re: R('\\.ladesk\\.com/scripts') },
  { id: 'zoho-salesiq', name: 'Zoho SalesIQ', cat: 'chat', dom: 'zoho.com', fox: 'vs-zoho-salesiq', re: R('salesiq\\.zoho') },
  { id: 'gorgias', name: 'Gorgias', cat: 'chat', dom: 'gorgias.com', fox: 'vs-gorgias', re: R('config\\.gorgias\\.chat') },
  { id: 'chatwoot', name: 'Chatwoot', cat: 'chat', dom: 'chatwoot.com', fox: 'vs-chatwoot', re: R('chatwootSDK|/packs/js/sdk\\.js') },
  { id: 'reamaze', name: 'Re:amaze', cat: 'chat', dom: 'reamaze.com', fox: 'vs-reamaze', re: R('cdn\\.reamaze\\.com') },
  // analytics, tags, recording
  { id: 'ga4', name: 'Google Analytics 4', cat: 'analytics', dom: 'google.com', re: R('googletagmanager\\.com/gtag/js\\?id=G-|gtag\\(\\s*["\']config["\']\\s*,\\s*["\']G-') },
  { id: 'ua', name: 'Universal Analytics (old Google Analytics)', cat: 'analytics', dom: 'google.com', re: R('google-analytics\\.com/(?:analytics|ga)\\.js|["\']UA-\\d{4,10}-\\d{1,4}["\']'), flag: { text: 'Universal Analytics stopped processing data on 2023-07-01. This code collects nothing.', date: '2023-07-01', url: 'https://support.google.com/analytics/answer/11583528' } },
  { id: 'plausible', name: 'Plausible', cat: 'analytics', dom: 'plausible.io', re: R('plausible\\.io/js/') },
  { id: 'fathom', name: 'Fathom', cat: 'analytics', dom: 'usefathom.com', re: R('cdn\\.usefathom\\.com') },
  { id: 'mixpanel', name: 'Mixpanel', cat: 'analytics', dom: 'mixpanel.com', re: R('cdn\\.mxpnl\\.com|mixpanel\\.init') },
  { id: 'segment', name: 'Segment', cat: 'analytics', dom: 'segment.com', re: R('cdn\\.segment\\.com') },
  { id: 'amplitude', name: 'Amplitude', cat: 'analytics', dom: 'amplitude.com', re: R('cdn\\.amplitude\\.com') },
  { id: 'posthog', name: 'PostHog', cat: 'analytics', dom: 'posthog.com', re: R('posthog\\.init|/static/array\\.js|i\\.posthog\\.com') },
  { id: 'heap', name: 'Heap', cat: 'analytics', dom: 'heap.io', re: R('cdn\\.heapanalytics\\.com') },
  { id: 'matomo', name: 'Matomo', cat: 'analytics', dom: 'matomo.org', re: R('matomo\\.js|piwik\\.js') },
  { id: 'gtm', name: 'Google Tag Manager', cat: 'tags', dom: 'google.com', re: R('googletagmanager\\.com/gtm\\.js|["\']GTM-[A-Z0-9]{4,9}["\']') },
  { id: 'hotjar', name: 'Hotjar', cat: 'recording', dom: 'hotjar.com', re: R('static\\.hotjar\\.com') },
  { id: 'clarity', name: 'Microsoft Clarity', cat: 'recording', dom: 'microsoft.com', re: R('www\\.clarity\\.ms/tag') },
  { id: 'fullstory', name: 'FullStory', cat: 'recording', dom: 'fullstory.com', re: R('edge\\.fullstory\\.com|fullstory\\.com/s/fs\\.js') },
  { id: 'logrocket', name: 'LogRocket', cat: 'recording', dom: 'logrocket.com', re: R('cdn\\.logr-in\\.com|cdn\\.lr-ingest\\.io') },
  { id: 'mouseflow', name: 'Mouseflow', cat: 'recording', dom: 'mouseflow.com', re: R('cdn\\.mouseflow\\.com') },
  // forms, scheduling, payments, newsletter
  { id: 'typeform', name: 'Typeform', cat: 'forms', dom: 'typeform.com', re: R('embed\\.typeform\\.com|\\.typeform\\.com/to/') },
  { id: 'hubspot-forms', name: 'HubSpot forms', cat: 'forms', dom: 'hubspot.com', re: R('js\\.hsforms\\.net') },
  { id: 'jotform', name: 'Jotform', cat: 'forms', dom: 'jotform.com', re: R('form\\.jotform\\.com|jotfor\\.ms') },
  { id: 'google-forms', name: 'Google Forms', cat: 'forms', dom: 'google.com', re: R('docs\\.google\\.com/forms/') },
  { id: 'tally', name: 'Tally', cat: 'forms', dom: 'tally.so', re: R('tally\\.so/(?:widgets|r/|embed)') },
  { id: 'calendly', name: 'Calendly', cat: 'scheduling', dom: 'calendly.com', re: R('assets\\.calendly\\.com|calendly\\.com/[a-z0-9_-]+') },
  { id: 'calcom', name: 'Cal.com', cat: 'scheduling', dom: 'cal.com', re: R('app\\.cal\\.com/embed|cal\\.com/embed') },
  { id: 'hubspot-meetings', name: 'HubSpot meetings', cat: 'scheduling', dom: 'hubspot.com', re: R('meetings\\.hubspot\\.com/') },
  { id: 'stripe', name: 'Stripe', cat: 'payments', dom: 'stripe.com', re: R('js\\.stripe\\.com|buy\\.stripe\\.com|checkout\\.stripe\\.com') },
  { id: 'paypal', name: 'PayPal', cat: 'payments', dom: 'paypal.com', re: R('paypal\\.com/sdk/js|paypalobjects\\.com') },
  { id: 'paddle', name: 'Paddle', cat: 'payments', dom: 'paddle.com', re: R('cdn\\.paddle\\.com') },
  { id: 'lemonsqueezy', name: 'Lemon Squeezy', cat: 'payments', dom: 'lemonsqueezy.com', re: R('assets\\.lemonsqueezy\\.com|\\.lemonsqueezy\\.com/checkout') },
  { id: 'chargebee', name: 'Chargebee', cat: 'payments', dom: 'chargebee.com', re: R('js\\.chargebee\\.com') },
  { id: 'gumroad', name: 'Gumroad', cat: 'payments', dom: 'gumroad.com', re: R('gumroad\\.com/js/gumroad') },
  { id: 'mailchimp', name: 'Mailchimp', cat: 'newsletter', dom: 'mailchimp.com', re: R('chimpstatic\\.com|list-manage\\.com') },
  { id: 'kit', name: 'Kit (ConvertKit)', cat: 'newsletter', dom: 'kit.com', re: R('\\.ck\\.page|convertkit\\.com|kit\\.com/forms') },
  { id: 'beehiiv', name: 'beehiiv', cat: 'newsletter', dom: 'beehiiv.com', re: R('embeds\\.beehiiv\\.com') },
  { id: 'substack', name: 'Substack', cat: 'newsletter', dom: 'substack.com', re: R('substack\\.com/embed') },
  { id: 'klaviyo', name: 'Klaviyo', cat: 'newsletter', dom: 'klaviyo.com', re: R('static\\.klaviyo\\.com') },
  { id: 'mailerlite', name: 'MailerLite', cat: 'newsletter', dom: 'mailerlite.com', re: R('assets\\.mailerlite\\.com|static\\.mailerlite\\.com') },
  { id: 'brevo', name: 'Brevo', cat: 'newsletter', dom: 'brevo.com', re: R('sibforms\\.com|sendinblue\\.com') },
  // errors, changelog widgets, company data
  { id: 'sentry', name: 'Sentry', cat: 'errors', dom: 'sentry.io', re: R('browser\\.sentry-cdn\\.com|Sentry\\.init|\\.ingest\\.sentry\\.io') },
  { id: 'bugsnag', name: 'Bugsnag', cat: 'errors', dom: 'bugsnag.com', re: R('d2wy8f7a9ursnm\\.cloudfront\\.net|bugsnag') },
  { id: 'rollbar', name: 'Rollbar', cat: 'errors', dom: 'rollbar.com', re: R('cdn\\.rollbar\\.com|_rollbarConfig') },
  { id: 'newrelic', name: 'New Relic', cat: 'errors', dom: 'newrelic.com', re: R('js-agent\\.newrelic\\.com|NREUM') },
  { id: 'datadog-rum', name: 'Datadog RUM', cat: 'errors', dom: 'datadoghq.com', re: R('datadoghq-browser-agent\\.com|DD_RUM') },
  { id: 'beamer', name: 'Beamer', cat: 'changelog', dom: 'getbeamer.com', re: R('app\\.getbeamer\\.com') },
  { id: 'headway', name: 'Headway', cat: 'changelog', dom: 'headwayapp.co', re: R('cdn\\.headwayapp\\.co') },
  { id: 'announcekit', name: 'AnnounceKit', cat: 'changelog', dom: 'announcekit.app', re: R('cdn\\.announcekit\\.app') },
  { id: 'canny', name: 'Canny', cat: 'changelog', dom: 'canny.io', re: R('canny\\.io/sdk') },
  { id: 'clearbit', name: 'Clearbit', cat: 'enrichment', dom: 'clearbit.com', re: R('tag\\.clearbitscripts\\.com|logo\\.clearbit\\.com|x\\.clearbitjs\\.com') },
  // site builders and CMS
  { id: 'webflow', name: 'Webflow', cat: 'cms', dom: 'webflow.com', re: R('data-wf-site|assets\\.website-files\\.com|webflow\\.js') },
  { id: 'wix', name: 'Wix', cat: 'cms', dom: 'wix.com', re: R('static\\.wixstatic\\.com|static\\.parastorage\\.com') },
  { id: 'squarespace', name: 'Squarespace', cat: 'cms', dom: 'squarespace.com', re: R('static1\\.squarespace\\.com|assets\\.squarespace\\.com') },
  { id: 'shopify', name: 'Shopify', cat: 'cms', dom: 'shopify.com', re: R('cdn\\.shopify\\.com') },
  { id: 'framer', name: 'Framer', cat: 'cms', dom: 'framer.com', re: R('framerusercontent\\.com|events\\.framer\\.com') },
  { id: 'ghost', name: 'Ghost', cat: 'cms', dom: 'ghost.org', re: R('<meta[^>]+generator[^>]+Ghost') },
  { id: 'hubspot-cms', name: 'HubSpot CMS', cat: 'cms', dom: 'hubspot.com', re: R('<meta[^>]+generator[^>]+HubSpot') },
  { id: 'wordpress', name: 'WordPress', cat: 'cms', dom: 'wordpress.org', re: R('/wp-content/|/wp-includes/') },
  { id: 'joomla', name: 'Joomla', cat: 'cms', dom: 'joomla.org', re: R('<meta[^>]+generator[^>]+Joomla') },
];
// Mail servers (MX) and senders allowed in the SPF record.
export const MX_TOOLS = [
  { re: R('aspmx\\.l\\.google\\.com|googlemail\\.com|smtp\\.google\\.com'), name: 'Google Workspace', dom: 'google.com' },
  { re: R('mail\\.protection\\.outlook\\.com'), name: 'Microsoft 365', dom: 'microsoft.com' },
  { re: R('mx\\.zoho\\.'), name: 'Zoho Mail', dom: 'zoho.com' },
  { re: R('messagingengine\\.com'), name: 'Fastmail', dom: 'fastmail.com' },
  { re: R('protonmail\\.ch'), name: 'Proton Mail', dom: 'proton.me' },
  { re: R('secureserver\\.net'), name: 'GoDaddy email', dom: 'godaddy.com' },
  { re: R('emailsrvr\\.com'), name: 'Rackspace Email', dom: 'rackspace.com' },
  { re: R('pphosted\\.com'), name: 'Proofpoint (mail filter)', dom: 'proofpoint.com' },
  { re: R('mimecast\\.com'), name: 'Mimecast (mail filter)', dom: 'mimecast.com' },
  { re: R('improvmx\\.com'), name: 'ImprovMX (forwarding)', dom: 'improvmx.com' },
  { re: R('mxrecord\\.io|mx\\d?\\.privateemail\\.com'), name: 'Namecheap Private Email', dom: 'namecheap.com' },
  { re: R('your-server\\.de'), name: 'Hetzner mail hosting', dom: 'hetzner.com' },
];
export const SPF_TOOLS = [
  { re: R('sendgrid\\.net'), name: 'SendGrid', dom: 'sendgrid.com' },
  { re: R('mailgun\\.org'), name: 'Mailgun', dom: 'mailgun.com' },
  { re: R('amazonses\\.com'), name: 'Amazon SES', dom: 'aws.amazon.com' },
  { re: R('servers\\.mcsv\\.net'), name: 'Mailchimp', dom: 'mailchimp.com' },
  { re: R('spf\\.mandrillapp\\.com'), name: 'Mailchimp Transactional', dom: 'mailchimp.com' },
  { re: R('spf\\.mtasv\\.net'), name: 'Postmark', dom: 'postmarkapp.com' },
  { re: R('sparkpostmail\\.com'), name: 'SparkPost', dom: 'sparkpost.com' },
  { re: R('_spf\\.salesforce\\.com'), name: 'Salesforce', dom: 'salesforce.com' },
  { re: R('hubspotemail\\.net'), name: 'HubSpot email', dom: 'hubspot.com' },
  { re: R('mail\\.zendesk\\.com'), name: 'Zendesk email', dom: 'zendesk.com' },
  { re: R('helpscoutemail\\.com'), name: 'Help Scout email', dom: 'helpscout.com' },
  { re: R('intercom\\.io'), name: 'Intercom email', dom: 'intercom.com' },
  { re: R('email\\.freshdesk\\.com'), name: 'Freshdesk email', dom: 'freshworks.com' },
  { re: R('spf\\.brevo\\.com|sendinblue\\.com'), name: 'Brevo', dom: 'brevo.com' },
  { re: R('_spf\\.resend\\.com|amazonses\\.com.*resend'), name: 'Resend', dom: 'resend.com' },
];

// ── alternatives: names and their own pricing pages, nothing else (no prices quoted) ─────────────────────────────────
const P = (name, url, why = '') => ({ name, url, why });
const FOX_CHAT_WHY = 'Price is one factor, but the big one is that nothing near GetFoxChat\'s price point does total customer care: it shows the visitor exactly what to click, including multi-step solutions, instead of telling them what to hunt and peck for.';
// Row 6198 (Saul): with a chat widget found, GetFoxChat is the one recommendation (no FoxPlug, Beamer or Headway beside it).
// Its announcements and changelog come at no extra cost; who sees them is all, new or returning visitors on the pages
// you choose (that is what the product does today: no plan-tier targeting, so the line does not claim it).
const FOX_CHANGELOG_NOTE = 'Optional, at no extra cost: GetFoxChat also has announcements and a changelog in the same dashboard, shown to all, new or returning visitors on the pages you choose, so a separate changelog widget (Headway, Beamer, Canny and the like) can go too.';
export const ALTERNATIVES = {
  chat: [P('Crisp', 'https://crisp.chat/en/pricing/'), P('Tawk.to', 'https://www.tawk.to/pricing/')],
  email: [P('Google Workspace', 'https://workspace.google.com/pricing'), P('Microsoft 365', 'https://www.microsoft.com/en-us/microsoft-365/business/compare-all-microsoft-365-business-products'), P('Fastmail', 'https://www.fastmail.com/pricing/')],
  sending: [P('Postmark', 'https://postmarkapp.com/pricing'), P('Amazon SES', 'https://aws.amazon.com/ses/pricing/'), P('Resend', 'https://resend.com/pricing')],
  analytics: [P('Plausible', 'https://plausible.io/#pricing'), P('Fathom', 'https://usefathom.com/pricing'), P('PostHog', 'https://posthog.com/pricing')],
  tags: [P('Segment', 'https://segment.com/pricing/'), P('Tealium', 'https://tealium.com/')],
  recording: [P('Microsoft Clarity', 'https://clarity.microsoft.com/'), P('PostHog', 'https://posthog.com/pricing'), P('Hotjar', 'https://www.hotjar.com/pricing/')],
  forms: [P('Tally', 'https://tally.so/pricing'), P('Fillout', 'https://www.fillout.com/pricing'), P('Typeform', 'https://www.typeform.com/pricing/')],
  scheduling: [P('Cal.com', 'https://cal.com/pricing'), P('Calendly', 'https://calendly.com/pricing'), P('SavvyCal', 'https://savvycal.com/pricing')],
  payments: [P('Stripe', 'https://stripe.com/pricing'), P('Paddle', 'https://www.paddle.com/pricing'), P('Lemon Squeezy', 'https://www.lemonsqueezy.com/pricing')],
  newsletter: [P('Kit', 'https://kit.com/pricing'), P('beehiiv', 'https://www.beehiiv.com/pricing'), P('MailerLite', 'https://www.mailerlite.com/pricing')],
  errors: [P('Sentry', 'https://sentry.io/pricing/'), P('Bugsnag', 'https://www.bugsnag.com/pricing/'), P('Rollbar', 'https://rollbar.com/pricing/')],
  changelog: [P('FoxPlug', 'https://foxplug.com/', 'Writes your changelog and release notes from the work you ship, so the page never goes stale.'), P('Beamer', 'https://www.getbeamer.com/pricing'), P('Headway', 'https://headwayapp.co/')],
  // Row 6195 (Saul): GetFoxChat's dashboard includes "Pointers, Announcements & Changelog". When the chat switch already
  // recommends GetFoxChat, its changelog is the answer here too, and FoxPlug is not recommended beside it.
  // Row 6198: GetFoxChat only, never FoxPlug or another changelog tool beside it.
  changelogWithChat: [P('GetFoxChat', 'https://getfoxchat.com/pricing', 'The GetFoxChat switch recommended for its chat widget in this list includes announcements and a changelog at no extra cost, shown to all, new or returning visitors on the pages you choose, so this tool can go too.')],
  cms: [P('Webflow', 'https://webflow.com/pricing'), P('Ghost', 'https://ghost.org/pricing/'), P('Framer', 'https://www.framer.com/pricing')],
  enrichment: [P('FoxAPIs', 'https://foxapis.com/pricing', 'Company records by API, priced per answer, with a free trial key.'), P('People Data Labs', 'https://www.peopledatalabs.com/pricing')],
  hosting: [P('Cloudflare', 'https://www.cloudflare.com/plans/'), P('Vercel', 'https://vercel.com/pricing'), P('Netlify', 'https://www.netlify.com/pricing/')],
};
export function alternativesFor(tool, { chat = false } = {}) {
  const same = (a) => a.name.toLowerCase().split(/\s/)[0] === tool.name.toLowerCase().split(/\s/)[0];
  if (tool.cat === 'changelog' && chat) return ALTERNATIVES.changelogWithChat.filter((a) => !same(a)).slice(0, 3);
  if (tool.cat === 'chat') {
    const fox = { name: 'GetFoxChat', url: tool.fox ? `https://getfoxchat.com/compare/${tool.fox}` : 'https://getfoxchat.com/pricing', why: `${FOX_CHAT_WHY} ${FOX_CHANGELOG_NOTE}`, recommended: true };
    return [fox];   // row 6198: GetFoxChat only
  }
  if (tool.id === 'ua') return [P('Google Analytics 4', 'https://support.google.com/analytics/answer/10089681', 'The current version; the old tag collects nothing.'), ...ALTERNATIVES.analytics.slice(0, 2)];
  return (ALTERNATIVES[tool.cat] || []).filter((a) => !same(a)).slice(0, 3);
}

/** Which tools the page shows. -> [{ id, name, cat, dom, fox, flag, evidence }] */
export function detectTools(html, assets = []) {
  const hay = `${assets.join('\n')}\n${String(html || '')}`;
  const out = [];
  for (const t of TOOLS) {
    const m = t.re.exec(hay);
    if (m) out.push({ ...t, re: undefined, evidence: m[0].slice(0, 80) });
  }
  // the old Analytics tag usually sits beside the new one; it is still dead code
  return out;
}
export function mailTools(mx = [], txt = []) {
  const out = [];
  const mxs = mx.join(' ');
  for (const t of MX_TOOLS) if (t.re.test(mxs)) out.push({ id: `mx-${t.name}`, name: t.name, cat: 'email', dom: t.dom, evidence: `MX ${mx.find((m) => t.re.test(m))}` });
  // a mail server we do not know by name: say where it is, never guess whose it is
  if (!out.length && mx.length) { const host = mx[0].split('.').slice(-2).join('.'); out.push({ id: `mx-${host}`, name: `Mail server at ${host}`, cat: 'email', dom: '', evidence: `MX ${mx[0]}` }); }
  const spf = txt.filter((x) => /^"?v=spf1/i.test(x)).join(' ');
  for (const t of SPF_TOOLS) if (t.re.test(spf) && !out.some((o) => o.name === t.name)) out.push({ id: `spf-${t.name}`, name: t.name, cat: 'sending', dom: t.dom, evidence: 'Named in its SPF record' });
  return out;
}

// ── reads ────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function dns(ctx, name, type) {
  const r = await getJson(ctx, `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' } });
  return (r.data?.Answer || []).map((a) => String(a.data || '').replace(/^\d+\s+/, '').replace(/\.$/, ''));
}
// Newest <lastmod> in the sitemap (a sitemap index: its newest entry, then that child's newest url).
async function sitemapNewest(ctx, origin, robotsText) {
  const named = [...String(robotsText || '').matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  const first = named[0] || `${origin}/sitemap.xml`;
  const read = async (u) => { const r = await fetchText(ctx, u, 3_000_000); return r.status === 200 ? r.text : null; };
  const newest = (x) => [...x.matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/gi)].map((m) => m[1].slice(0, 10)).filter(okDate).sort().pop() || null;
  const xml = await read(first);
  if (!xml) return { url: first, read: false };
  if (/<sitemapindex/i.test(xml)) {
    const kids = [...xml.matchAll(/<sitemap>([\s\S]*?)<\/sitemap>/gi)].map((m) => ({ loc: /<loc>\s*([^<\s]+)/i.exec(m[1])?.[1], lastmod: /<lastmod>\s*([^<\s]+)/i.exec(m[1])?.[1]?.slice(0, 10) })).filter((k) => k.loc);
    const best = kids.filter((k) => okDate(k.lastmod)).sort((a, b) => b.lastmod.localeCompare(a.lastmod))[0];
    if (best) return { url: first, read: true, newest: best.lastmod };
    const child = kids[0] ? await read(kids[0].loc) : null;
    return { url: kids[0]?.loc || first, read: Boolean(child), newest: child ? newest(child) : null };
  }
  return { url: first, read: true, newest: newest(xml) };
}
// Archived copies of the home page: the newest copy and the last time its content changed (copies collapsed by content).
async function archiveOf(ctx, domain, nowMs) {
  const from = iso(nowMs - 3 * 365 * DAY).replace(/-/g, '');
  const base = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(domain)}/&output=json&fl=timestamp,digest,statuscode&filter=statuscode:200&from=${from}`;
  const [changes, last] = await Promise.all([getJson(ctx, `${base}&collapse=digest&limit=-6`, { timeout: 10000 }), getJson(ctx, `${base}&limit=-1`, { timeout: 10000 })]);
  const rows = (x) => (Array.isArray(x.data) ? x.data.slice(1).filter((r) => Array.isArray(r) && /^\d{14}$/.test(r[0])) : null);
  const ch = rows(changes);
  const ls = rows(last);
  if (!ch || !ls) return { read: false };
  const d = (ts) => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
  const newestCopy = ls[ls.length - 1]?.[0] || null;
  const lastChange = ch[ch.length - 1]?.[0] || null;
  return { read: true, copies: ch.length, newest: newestCopy ? d(newestCopy) : null, newestUrl: newestCopy ? `https://web.archive.org/web/${newestCopy}/https://${domain}/` : null, changed: lastChange ? d(lastChange) : null, changedUrl: lastChange ? `https://web.archive.org/web/${lastChange}/https://${domain}/` : null };
}
// The company's own npm packages: from our vendor list, else a registry search kept only when the package's homepage or
// repository is on the company's own domain or its code-host organisation.
async function packagesOf(ctx, domain, ghOrg) {
  const known = Object.entries(VENDOR_PACKAGES.npm).filter(([, v]) => v.domain === domain).map(([n]) => n);
  let names = known.slice(0, 3);
  if (!names.length) {
    const word = domain.split('.')[0];
    const r = await getJson(ctx, `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(word)}&size=10`);
    names = (r.data?.objects || []).filter((o) => {
      const l = o.package?.links || {};
      const on = (u) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return h === domain || h.endsWith(`.${domain}`); } catch { return false; } };
      return on(l.homepage) || (ghOrg && new RegExp(`github\\.com/${ghOrg}/`, 'i').test(l.repository || ''));
    }).map((o) => o.package.name).slice(0, 3);
  }
  const out = [];
  for (const n of names) {
    const r = await getJson(ctx, `https://registry.npmjs.org/${n.replace('/', '%2F')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } });
    const latest = r.data?.['dist-tags']?.latest;
    const when = (r.data?.modified || '').slice(0, 10);
    if (latest && okDate(when)) out.push({ name: n, latest, date: when, url: `https://www.npmjs.com/package/${n}` });
  }
  return out;
}
async function githubOf(ctx, org) {
  const head = ctx.env?.GITHUB_TOKEN ? { authorization: `Bearer ${ctx.env.GITHUB_TOKEN}` } : {};
  const r = await getJson(ctx, `https://api.github.com/users/${encodeURIComponent(org)}/repos?sort=pushed&per_page=1&type=owner`, { headers: { accept: 'application/vnd.github+json', ...head } });
  if (!Array.isArray(r.data)) return { read: false, status: r.status };
  const repo = r.data[0];
  return { read: true, pushed: repo ? String(repo.pushed_at || '').slice(0, 10) : null, repo: repo ? repo.full_name : null, url: `https://github.com/${org}` };
}
// The certificate that covers the bare domain and lasts longest (issued certificates, public logs).
async function certOf(ctx, domain) {
  const r = await getJson(ctx, `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&expand=dns_names`, { timeout: 9000 });
  if (!Array.isArray(r.data)) return { read: false };
  const mine = r.data.filter((c) => (c.dns_names || []).some((n) => n === domain || n === `*.${domain}` || n === `www.${domain}`));
  const best = mine.map((c) => String(c.not_after || '').slice(0, 10)).filter(okDate).sort().pop() || null;
  return { read: true, expires: best, url: `https://crt.sh/?q=${encodeURIComponent(domain)}` };
}
// A page's own "last updated" date: its markup (dateModified, article:modified_time, "Last updated <date>"), else the
// newest date written in it, else the Last-Modified header.
async function pageDate(ctx, url, nowMs, { newestWritten = true, keepHtml = false } = {}) {
  const r = await fetchText(ctx, url, 1_500_000);
  if (r.error || r.status !== 200) return { read: false, url };
  const h = r.text;
  const meta = /"dateModified"\s*:\s*"([^"]{10})|article:modified_time"\s+content="([^"]{10})|(?:last updated|updated on|last modified)[^<\d]{0,20}([A-Z][a-z]+\.? \d{1,2},? 20\d{2}|20\d{2}-\d{2}-\d{2})/i.exec(h);
  const marked = meta ? datesInHtml(meta.slice(1).find(Boolean), nowMs)[0] : null;
  const written = newestWritten ? datesInHtml(h.replace(/<script[\s\S]*?<\/script>/gi, ''), nowMs).pop() : null;
  const lm = r.headers?.get?.('last-modified');
  const header = lm && !Number.isNaN(Date.parse(lm)) ? iso(Date.parse(lm)) : null;
  const date = marked || written || null;
  return { read: true, url: r.finalUrl || url, date, how: marked ? 'marked' : written ? 'newest date on the page' : null, header, ...(keepHtml ? { html: h.slice(0, 600000) } : {}) };
}

// ── Row 6195: API version, mobile apps, job posts, browser extensions, Discord ──────────────────────────────────────
/** "Still on v1, no newer version": API addresses written in its home page and docs. -> finding or null. Only a sign
 * when its docs or changelog are also over two years old (plenty of healthy APIs are v1). */
export function apiVersionOf(domain, pages, lastDate, docsUrl, nowMs) {
  const esc = domain.replace(/\./g, '\\.');
  const re = new RegExp(`(?:https?://)?(?:api|developers?|docs)\\.${esc}/(?:[a-z-]+/)?v(\\d{1,2})\\b|https?://(?:www\\.)?${esc}/api/v(\\d{1,2})\\b`, 'gi');
  const seen = [];
  for (const p of pages) for (const m of String(p.html || '').matchAll(re)) seen.push({ v: Number(m[1] || m[2]), at: m[0], page: p.url });
  if (!seen.length) return null;
  const max = Math.max(...seen.map((x) => x.v));
  if (max !== 1) return null;
  const old = lastDate ? daysSince(lastDate, nowMs) > 730 : false;
  const ex = seen[0].at.replace(/^(?!https?:)/, 'https://');
  return { kind: 'api', icon: 'plug', text: `Its API is still on v1 (${ex}): its pages name no newer version${lastDate ? `, and its docs or changelog were last dated ${lastDate}` : ''}.`, date: lastDate || '', url: docsUrl || seen[0].page, sign: old };
}
const PLAY_UPDATED = /Updated on<\/div><div[^>]*>([^<]{6,20})</i;
/** Its mobile apps: store links on its site, else an App Store search kept only when the seller's website is this domain. */
async function appsOf(ctx, domain, links, name, nowMs) {
  const items = [];
  const iosLinks = new Map();
  for (const l of links) {
    const m = /(?:apps|itunes)\.apple\.com\/(?:([a-z]{2})\/)?[^"'\s]*?\/id(\d{5,12})/.exec(l.url);
    if (m && !iosLinks.has(m[2])) iosLinks.set(m[2], { country: m[1] || 'us', url: l.url });
  }
  const ios = [...iosLinks.keys()].slice(0, 3);
  const play = [...new Set(links.map((l) => /play\.google\.com\/store\/apps\/details\?id=([\w.]{3,150})/.exec(l.url)?.[1]).filter(Boolean))].slice(0, 3);
  let unread = false;
  const ownSeller = (u) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return h === domain || h.endsWith(`.${domain}`); } catch { return false; } };
  let apple = [];
  if (ios.length) {
    const r = await getJson(ctx, `https://itunes.apple.com/lookup?id=${ios.join(',')}`);
    if (!r.data) unread = true;
    else {
      apple = r.data.results || [];
      // A linked app the US store does not list is looked up in the store its link names; gone from both = removed.
      for (const id of ios.filter((x) => !apple.some((a) => String(a.trackId) === x))) {
        const { country, url } = iosLinks.get(id);
        const r2 = country !== 'us' ? await getJson(ctx, `https://itunes.apple.com/lookup?id=${id}&country=${country}`) : { data: { results: [] } };
        if (!r2.data) { unread = true; continue; }
        if (r2.data.results?.length) { apple.push(...r2.data.results); continue; }
        items.push({ kind: 'apps', icon: 'page', text: `Its site links an iPhone app (App Store id ${id}) that the App Store no longer lists.`, date: '', url, sign: true });
      }
    }
  } else if (name && name !== domain) {
    const r = await getJson(ctx, `https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=software&limit=10`);
    if (r.data) apple = (r.data.results || []).filter((a) => ownSeller(a.sellerUrl) && String(a.sellerName || a.artistName || '').toLowerCase().startsWith(String(name).toLowerCase())).slice(0, 2);
  }
  for (const a of apple) {
    const d = String(a.currentVersionReleaseDate || '').slice(0, 10);
    if (!okDate(d)) continue;
    const days = daysSince(d, nowMs);
    items.push({ kind: 'apps', icon: 'clock', text: `Its iPhone app ${a.trackName} was last updated ${d}${days > 365 ? `, ${ago(days)}` : ''} (version ${a.version}${a.userRatingCount ? `, ${a.userRatingCount} ratings` : ''}).`, date: d, url: a.trackViewUrl ? String(a.trackViewUrl).split('?')[0] : `https://apps.apple.com/app/id${a.trackId}`, sign: days > 365 });
  }
  const playName = (t) => (t.length >= 30 && !/[.!?)]$/.test(t) ? `${t}…` : t);
  for (const id of play) {
    const url = `https://play.google.com/store/apps/details?id=${id}&hl=en_US`;
    const r = await fetchText(ctx, url, 2_000_000);
    if (r.status === 404) {
      items.push({ kind: 'apps', icon: 'page', text: `Its site links an Android app (${id}) that Google Play no longer lists.`, date: '', url: url.replace('&hl=en_US', ''), sign: true });
      continue;
    }
    const m = r.status === 200 ? PLAY_UPDATED.exec(r.text) : null;
    const d = m ? datesInHtml(m[1], nowMs)[0] : null;
    if (!d) { unread = true; continue; }
    const days = daysSince(d, nowMs);
    const title = (/<meta property="og:title" content="([^"]+?)(?: - Apps on Google Play)?"/i.exec(r.text)?.[1] || /<title[^>]*>([^<]+?)(?: - Apps on Google Play)?<\/title>/i.exec(r.text)?.[1] || id).replace(/&amp;/g, '&');
    // Row 6231: Google Play shows at most 30 characters of a name; a name that long is marked as cut, never shown as if whole
    items.push({ kind: 'apps', icon: 'clock', text: `Its Android app ${playName(title)} was last updated ${d}${days > 365 ? `, ${ago(days)}` : ''}.`, date: d, url: url.replace('&hl=en_US', ''), sign: days > 365 });
  }
  return { items, unread };
}
// Job boards we can count: [ats, company slug].
export function atsOf(links) {
  for (const l of links) {
    const u = String(l.url || l);
    let m = /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board\?for=)?([A-Za-z0-9_-]{2,60})/i.exec(u); if (m && m[1] !== 'embed') return { ats: 'Greenhouse', co: m[1] };
    m = /jobs\.lever\.co\/([A-Za-z0-9_-]{2,60})/i.exec(u); if (m) return { ats: 'Lever', co: m[1] };
    m = /jobs\.ashbyhq\.com\/([A-Za-z0-9._-]{2,60})/i.exec(u); if (m) return { ats: 'Ashby', co: m[1] };
    m = /apply\.workable\.com\/([A-Za-z0-9_-]{2,60})/i.exec(u); if (m && m[1] !== 'api') return { ats: 'Workable', co: m[1] };
  }
  return null;
}
export const atsEmbeds = (html) => [...String(html || '').matchAll(/https?:\/\/(?:boards|job-boards)\.greenhouse\.io\/[^"'\s<>]+|https?:\/\/jobs\.lever\.co\/[^"'\s<>]+|https?:\/\/jobs\.ashbyhq\.com\/[^"'\s<>]+|https?:\/\/apply\.workable\.com\/[^"'\s<>]+/gi)].map((m) => ({ url: m[0], text: '' }));
const BOARD = {
  // job-boards.greenhouse.io shows 50 a page and writes the full count as "total"; the old boards.greenhouse.io listed all
  Greenhouse: { now: (co) => `https://boards-api.greenhouse.io/v1/boards/${co}/jobs`, count: (j) => (Array.isArray(j?.jobs) ? j.jobs.length : null), page: (co) => `https://job-boards.greenhouse.io/${co}`, pages: (co) => [`https://job-boards.greenhouse.io/${co}`, `https://boards.greenhouse.io/${co}`], past: (h) => Number(/"total":(\d{1,5})[,}]/.exec(h)?.[1]) || new Set([...h.matchAll(/\/jobs\/(\d{5,12})/g)].map((m) => m[1])).size },
  Lever: { now: (co) => `https://api.lever.co/v0/postings/${co}?mode=json`, count: (j) => (Array.isArray(j) ? j.length : null), page: (co) => `https://jobs.lever.co/${co}`, past: (h, co) => new Set([...h.matchAll(new RegExp(`jobs\\.lever\\.co/${co}/([0-9a-f-]{36})`, 'gi'))].map((m) => m[1])).size },
  Ashby: { now: (co) => `https://api.ashbyhq.com/posting-api/job-board/${co}`, count: (j) => (Array.isArray(j?.jobs) ? j.jobs.length : null), page: (co) => `https://jobs.ashbyhq.com/${co}`, past: null },
  Workable: { now: (co) => `https://apply.workable.com/api/v1/widget/accounts/${co}`, count: (j) => (Array.isArray(j?.jobs) ? j.jobs.length : null), page: (co) => `https://apply.workable.com/${co}/`, past: null },
};
// The archived copy of a page closest to a day, when one exists within 45 days of it: { date, url, html } or null.
async function archivedNear(ctx, url, dayIso) {
  const ts = dayIso.replace(/-/g, '');
  const a = await getJson(ctx, `https://archive.org/wayback/available?url=${encodeURIComponent(url)}&timestamp=${ts}`, { timeout: 10000 });
  if (!a.data) return { unread: true };
  const c = a.data?.archived_snapshots?.closest;
  if (!c || !c.available || String(c.status) !== '200' || !/^\d{14}$/.test(c.timestamp || '')) return null;
  const d = `${c.timestamp.slice(0, 4)}-${c.timestamp.slice(4, 6)}-${c.timestamp.slice(6, 8)}`;
  if (Math.abs(Date.parse(d) - Date.parse(dayIso)) > 45 * DAY) return null;
  const raw = await fetchText(ctx, `https://web.archive.org/web/${c.timestamp}id_/${url}`, 3_000_000);
  return raw.status === 200 ? { date: d, url: `https://web.archive.org/web/${c.timestamp}/${url}`, html: raw.text } : { unread: true };
}
/** Open roles on its job board now, and in archived copies of the board 6 and 12 months ago. */
export async function jobsOf(ctx, links, nowMs) {
  const b = atsOf(links);
  if (!b) return { board: null };
  const k = BOARD[b.ats];
  const r = await getJson(ctx, k.now(b.co));
  const now = k.count(r.data);
  if (now == null) return { board: b, unread: true };
  // One archive read at a time (the archive answers bursts with 429); for each age the first board address with a copy.
  const past = [];
  let archiveUnread = false;
  if (k.past) {
    for (const ago_ of [182, 365]) {
      let got = null;
      for (const pageUrl of (k.pages ? k.pages(b.co) : [k.page(b.co)])) {
        const p = await archivedNear(ctx, pageUrl, iso(nowMs - ago_ * DAY)).catch(() => ({ unread: true }));
        if (p?.unread) { archiveUnread = true; continue; }
        if (p) { got = p; break; }
      }
      past.push(got);
    }
  } else past.push(null, null);
  const counts = past.map((p) => (p ? { date: p.date, url: p.url, n: k.past(p.html, b.co) } : null)).map((p) => (p && p.n > 0 ? p : null));
  const [six, year] = counts;
  const base = year || six;
  const sign = Boolean(base && base.n >= 4 && now < base.n / 2);
  const parts = [`${now} open role${now === 1 ? '' : 's'} on its ${b.ats} job board now`];
  if (six) parts.push(`${six.n} on ${six.date}`);
  if (year) parts.push(`${year.n} on ${year.date}`);
  const text = `${parts.join(', ')}${!six && !year ? (!k.past ? ' (this board is drawn by script, so archived copies cannot be counted)' : archiveUnread ? ' (the web archive did not answer this time, so there is no count from 6 or 12 months ago)' : ' (no archived copy of the board 6 or 12 months ago to compare)') : ''}.`;
  return { board: b, finding: { kind: 'jobs', icon: 'people', text: sign ? `Job posts are disappearing: ${text}` : text, date: (year || six)?.date || '', url: k.page(b.co), url2: (year || six)?.url || '', sign } };
}
/** Its browser extensions linked from its site: last update and rating count. */
async function extensionsOf(ctx, links, nowMs) {
  const items = [];
  let unread = false;
  const chrome = [...new Set(links.map((l) => /(?:chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?|chrome\.google\.com\/webstore\/detail\/(?:[^/]+\/)?)([a-p]{32})/.exec(l.url)?.[1]).filter(Boolean))].slice(0, 2);
  const firefox = [...new Set(links.map((l) => /addons\.mozilla\.org\/(?:[a-z-]+\/)?firefox\/addon\/([^/?#]+)/.exec(l.url)?.[1]).filter(Boolean))].slice(0, 2);
  for (const id of chrome) {
    const url = `https://chromewebstore.google.com/detail/${id}?hl=en`;
    const r = await fetchText(ctx, url, 2_000_000);
    const h = r.status === 200 ? r.text : '';
    const upd = /Updated<\/div><div[^>]*>([^<]{6,30})</i.exec(h)?.[1] || /"Updated"[^>]*>[^<]*<[^>]*>([A-Z][a-z]+ \d{1,2}, 20\d{2})/.exec(h)?.[1];
    const d = upd ? datesInHtml(upd, nowMs)[0] : null;
    const ratings = /([\d,.]+[KM]?) ratings?/i.exec(h)?.[1] || null;
    const title = /<title>([^<]+?)(?: - Chrome Web Store)?<\/title>/i.exec(h)?.[1] || id;
    if (!d) { unread = true; continue; }
    const days = daysSince(d, nowMs);
    items.push({ kind: 'extension', icon: 'plug', text: `Its Chrome extension ${title} was last updated ${d}${days > 365 ? `, ${ago(days)}` : ''}${ratings ? ` (${ratings} ratings)` : ''}.`, date: d, url: url.replace('?hl=en', ''), sign: days > 365 });
  }
  for (const slug of firefox) {
    const r = await getJson(ctx, `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`);
    const d = String(r.data?.last_updated || '').slice(0, 10);
    if (!okDate(d)) { unread = true; continue; }
    const days = daysSince(d, nowMs);
    const n = r.data?.ratings?.count;
    const title = typeof r.data?.name === 'object' ? (r.data.name['en-US'] || Object.values(r.data.name)[0]) : r.data?.name || slug;
    items.push({ kind: 'extension', icon: 'plug', text: `Its Firefox add-on ${title} was last updated ${d}${days > 365 ? `, ${ago(days)}` : ''}${n != null ? ` (${n} ratings)` : ''}.`, date: d, url: `https://addons.mozilla.org/firefox/addon/${slug}/`, sign: days > 365 });
  }
  return { items, unread };
}
// Discord: the invite on its site, the server it opens, and whether GroupFinds lists it and its owner claimed it.
const GF = 'https://www.groupfinds.com';
const GF_DATA = 'https://kbjrfnqytvjegkumtuvo.supabase.co/functions/v1/gf-directory-data';
export const GF_ADVICE = 'Add the GroupFinds bot for the analytics Discord does not give you: growth, activity and retention over time, with reports you can download for stakeholders. It also handles moderation and levelling. Claiming the server on GroupFinds is free and adds a server page, a permanent invite, and member and online history.';
/** What to tell the owner about its Discord: { state, advice, url, button, tip } (advice empty when it is already claimed). */
export function communityAdvice(c) {
  if (!c || !c.read) return { state: '', advice: '' };
  if (c.listed && c.claimed) return { state: `It is listed on GroupFinds and its owner has claimed it (${c.page}).`, advice: '' };
  if (c.listed) return { state: 'It is listed on GroupFinds, but nobody has claimed it yet.', advice: GF_ADVICE, url: c.claim_url, button: 'Claim it on GroupFinds, free', tip: `Prove with your Discord account that you run ${c.name}. Free.` };
  if (c.gf_unread) return { state: 'GroupFinds did not answer this time, so we could not see whether it is listed there.', advice: '' };
  return { state: 'It is not listed on GroupFinds.', advice: GF_ADVICE, url: `${GF}/add-community`, button: 'List and claim it on GroupFinds, free', tip: `Add ${c.name} to GroupFinds and claim it. Free.` };
}
export const inviteOf = (links) => links.map((l) => /(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,40})/.exec(l.url)?.[1]).find(Boolean) || null;
async function discordInvite(ctx, code) {
  const url = `https://discord.com/api/v10/invites/${encodeURIComponent(code)}?with_counts=true`;
  let r = await getJson(ctx, url);
  if (!r.data && r.status !== 404) { await new Promise((ok) => setTimeout(ok, 1500)); r = await getJson(ctx, url); }   // one retry: Discord throttles shared addresses
  const g = r.data?.guild;
  if (g && /^\d{15,21}$/.test(g.id)) return { id: g.id, name: String(g.name || ''), members: r.data.approximate_member_count ?? null, online: r.data.approximate_presence_count ?? null };
  return r.status === 404 ? { dead: true } : null;   // only Discord's 404 (Unknown Invite) means the invite is dead
}
// A "discord.<its domain>" or "<its domain>/discord" link that redirects to an invite counts too (supabase.com uses one).
async function inviteVia(ctx, links) {
  const via = links.find((l) => { try { const u = new URL(l.url); return /^discord\./i.test(u.hostname) || /^\/(discord|community\/discord)\/?$/i.test(u.pathname); } catch { return false; } });
  if (!via) return null;
  let url = via.url;
  for (let i = 0; i < 4; i++) {
    let r;
    try { r = await ctx.fetch(url, { redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(T) }); } catch { return null; }
    const loc = r.headers.get('location');
    if (!loc) return null;
    url = new URL(loc, url).toString();
    const code = inviteOf([{ url }]);
    if (code) return code;
  }
  return null;
}
export async function discordOf(ctx, links) {
  const code = inviteOf(links) || (await inviteVia(ctx, links));
  if (!code) return null;
  const invite = `https://discord.gg/${code}`;
  const g = await discordInvite(ctx, code);
  if (g?.dead) return { invite, read: false, dead: true, why: 'Discord says this invite is no longer valid.' };
  if (!g) return { invite, read: false, why: 'Discord did not answer this time.' };
  const out = { invite, read: true, name: g.name, guild_id: g.id, members: g.members, online: g.online, listed: false, claimed: false, page: null, claim_url: null };
  // GroupFinds' own directory data (the public function its pages are drawn from: groupfinds.com answers scripts with a
  // bot check). A result counts only when it is the same Discord server: its icon or its join link names this guild id.
  const data = (q) => getJson(ctx, `${GF_DATA}?${q}`, { timeout: 12000 });
  const s = await data(`q=${encodeURIComponent(g.name.slice(0, 100))}`);
  if (!s.data || !Array.isArray(s.data.rows)) { out.gf_unread = true; return out; }
  const norm = (x) => String(x || '').trim().toLowerCase();
  const rows = s.data.rows.filter((r) => norm(r.name) === norm(g.name) && /^\/discord\/[A-Za-z0-9._~-]{1,160}$/.test(r.url || '')).slice(0, 3);
  for (const r of rows) {
    const p = await data(`path=${encodeURIComponent(r.url)}`);
    const v = p.data?.server;
    if (!v || !v.id) continue;
    let same = new RegExp(`/icons/${g.id}/`).test(String(v.logo_url || ''));
    if (!same) {
      const c = inviteOf([{ url: String(v.join_link || '') }]);
      same = Boolean(c && (c === code || (await discordInvite(ctx, c))?.id === g.id));
    }
    if (!same) continue;
    return { ...out, listed: true, claimed: v.claimed === true, page: `${GF}${r.url}`, claim_url: v.claimed === true ? null : `${GF}/claim/${v.id}?intent=claim` };
  }
  return out;
}

// ── the audit ────────────────────────────────────────────────────────────────────────────────────────────────────────
const LIB_SIGN = { ended: true, scheduled: true, vulnerable: true, deprecated: true };
function libFinding(f) {
  const v = `${f.name} ${f.version}`;
  const src = (f.sources || [])[0]?.[0] || '';
  const ids = (f.vulns?.ids || []).slice(0, 3).join(', ');
  const text = f.status === 'ended' ? `${v} is past its end of life${f.eolDate ? ` (${f.eolDate})` : ''}: no more fixes, security ones included.`
    : f.status === 'scheduled' ? `${v} reaches end of life on ${f.eolDate}.`
      : f.status === 'vulnerable' ? `${v} has ${f.vulns?.count || 'known'} published vulnerabilit${f.vulns?.count === 1 ? 'y' : 'ies'}${ids ? ` (${ids})` : ''}${f.fixVersion ? `; fixed in ${f.fixVersion}` : ''}.`
        : f.status === 'deprecated' ? `${v} is deprecated by its maintainers${f.deprecated ? `: "${String(f.deprecated).slice(0, 120)}"` : '.'}`
          : f.status === 'behind' ? `${v} is a major version behind (latest ${f.latest}).`
            : `${v}: current, no known problem.`;
  return { kind: 'library', icon: 'code', text, date: f.status === 'ended' || f.status === 'scheduled' ? (f.eolDate || '') : '', url: src, sign: Boolean(LIB_SIGN[f.status]), status: f.status, item: f.name, version: f.version, fix: f.fixVersion || f.latest || '' };
}

/** Run the whole audit for one domain. -> result (stored as JSON and shown). Never throws for a read that fails. */
export async function auditSite(ctx, domain, opts = {}) {
  const nowMs = ctx.now();
  const today = iso(nowMs);
  const year = Number(today.slice(0, 4));
  const home = `https://${domain}/`;
  const unread = [];
  const neglect = [];
  const robots0 = await fetchText(ctx, `${home}robots.txt`, 200000);
  const allowed = robots0.status !== 200 || robotsAllows(robots0.text, '/');
  const page = allowed ? await fetchText(ctx, home, 1_500_000) : { error: 'Its robots.txt asks robots not to read the site, so we did not.' };
  if (page.error || page.status >= 400) {
    return { version: AUDIT_VERSION, domain, checked_at: new Date(nowMs).toISOString(), read: false, why: page.error || `The site answered ${page.status}.`, neglect: [], tools: [], libraries: [], unread: ['its home page'] };
  }
  const html = page.text;
  const finalUrl = page.finalUrl || home;
  const origin = new URL(finalUrl).origin;
  const links = linksOf(html, finalUrl);
  const assets = [...html.matchAll(/<script\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)].map((m) => { try { return new URL(m[1], finalUrl).toString(); } catch { return ''; } }).filter(Boolean);
  const ghLink = links.find((l) => /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/?(?:[A-Za-z0-9._-]+\/?)?$/.test(l.url) && !/github\.com\/(features|about|pricing|login|sponsors|topics|orgs|marketplace|apps)\b/.test(l.url));
  const ghOrg = ghLink ? ghLink.url.split('/')[3] : null;
  const blogLink = links.find((l) => { try { const u = new URL(l.url); return cleanVendorDomain(u.hostname)?.endsWith(domain) && (/^blog\./i.test(u.hostname) && u.pathname.split('/').filter(Boolean).length <= 1 || /^\/(blog|news|changelog|release-?notes|updates|whats-?new)\/?$/i.test(u.pathname) || (/^(blog|news|changelog|release notes|what's new|updates)$/i.test(l.text) && u.pathname.split('/').filter(Boolean).length <= 1)); } catch { return false; } });
  const docsLink = links.find((l) => { try { const u = new URL(l.url); return cleanVendorDomain(u.hostname)?.endsWith(domain) && (/^(docs|developers?)\./i.test(u.hostname) || /\/(docs|documentation|developers?|api)\/?$/i.test(u.pathname) || /^(docs|documentation|api docs|developers)$/i.test(l.text)); } catch { return false; } });
  const careersLink = links.find((l) => { try { const u = new URL(l.url); return cleanVendorDomain(u.hostname)?.endsWith(domain) && (/^\/(careers|jobs|join-us|work-with-us)\/?$/i.test(u.pathname) || /^careers\./i.test(u.hostname)); } catch { return false; } });
  const robots = origin === new URL(home).origin ? robots0 : await fetchText(ctx, `${origin}/robots.txt`, 200000);

  const [scan, mx, txt, sm, arch, gh, cert, blog, docs] = await Promise.all([
    scanSite(ctx, new URL(finalUrl), domain).catch(() => null),
    dns(ctx, domain, 'MX'),
    dns(ctx, domain, 'TXT'),
    sitemapNewest(ctx, origin, robots.status === 200 ? robots.text : '').catch(() => ({ read: false })),
    archiveOf(ctx, domain, nowMs).catch(() => ({ read: false })),
    ghOrg ? githubOf(ctx, ghOrg).catch(() => ({ read: false })) : Promise.resolve(null),
    certOf(ctx, domain).catch(() => ({ read: false })),
    blogLink ? pageDate(ctx, blogLink.url, nowMs).catch(() => ({ read: false })) : Promise.resolve(null),
    docsLink ? pageDate(ctx, docsLink.url, nowMs, { newestWritten: false, keepHtml: true }).catch(() => ({ read: false })) : Promise.resolve(null),
  ]);
  const careers = careersLink && !atsOf([...links]) ? await fetchText(ctx, careersLink.url, 1_500_000).then((r) => (r.status === 200 ? { links: linksOf(r.text, r.finalUrl || careersLink.url).concat(atsEmbeds(r.text)) } : null)).catch(() => null) : null;
  const pkgs = await packagesOf(ctx, domain, ghOrg).catch(() => []);

  // 1. front-end libraries
  const libraries = (scan && !scan.refused ? scan.findings || [] : []).map(libFinding);
  for (const p of scan && !scan.refused ? scan.plugins || [] : []) if (p.status === 'deprecated') libraries.push({ kind: 'library', icon: 'code', text: `WordPress plugin ${p.slug}: ${p.note}`, date: '', url: (p.sources || [])[0]?.[0] || '', sign: true, status: 'deprecated', item: p.slug, version: p.version || '', fix: '' });
  if (!scan || scan.refused) unread.push('its scripts (the site asked robots not to read them, or did not answer)');
  neglect.push(...libraries.filter((l) => l.sign || l.status === 'behind'));

  // 2. no sign of updates
  if (sm.read && sm.newest) {
    const d = daysSince(sm.newest, nowMs);
    neglect.push({ kind: 'updates', icon: 'clock', text: d > 365 ? `Its sitemap says the newest page change was ${sm.newest}, ${ago(d)}.` : `Its sitemap shows a page changed on ${sm.newest}.`, date: sm.newest, url: sm.url, sign: d > 365 });
  } else unread.push(sm.read ? 'dates in its sitemap (none given)' : 'its sitemap');
  const cy = copyrightYear(html);
  if (cy) neglect.push({ kind: 'updates', icon: 'clock', text: cy < year - 1 ? `The footer still says © ${cy}.` : `The footer says © ${cy}.`, date: '', url: finalUrl, sign: cy < year - 1 });
  if (blog?.read && blog.date) {
    const d = daysSince(blog.date, nowMs);
    neglect.push({ kind: 'updates', icon: 'clock', text: d > 365 ? `The newest dated post on its ${/change|release/i.test(blog.url) ? 'changelog' : 'blog'} is from ${blog.date}, ${ago(d)}.` : `Its ${/change|release/i.test(blog.url) ? 'changelog' : 'blog'} has a post dated ${blog.date}.`, date: blog.date, url: blog.url, sign: d > 365 });
  } else if (blogLink) unread.push('dates on its blog or changelog');
  if (arch.read && arch.changed) {
    const d = daysSince(arch.changed, nowMs);
    const same = arch.newest && arch.newest > arch.changed;
    neglect.push({ kind: 'updates', icon: 'clock', text: d > 365 && same ? `Archived copies show its home page unchanged from ${arch.changed} to ${arch.newest}.` : `Archived copies show its home page last changed on ${arch.changed}.`, date: arch.changed, url: arch.changedUrl, url2: same ? arch.newestUrl : '', sign: d > 365 && same });
  } else unread.push('archived copies of its home page');

  // 3. packages, docs, code host, certificate
  for (const p of pkgs) {
    const d = daysSince(p.date, nowMs);
    neglect.push({ kind: 'sdk', icon: 'plug', text: d > 730 ? `Its package ${p.name} was last published ${p.date}, ${ago(d)} (version ${p.latest}).` : `Its package ${p.name} was published ${p.date} (version ${p.latest}).`, date: p.date, url: p.url, sign: d > 730 });
  }
  if (docs?.read && docs.date) {
    const d = daysSince(docs.date, nowMs);
    neglect.push({ kind: 'docs', icon: 'doc', text: d > 730 ? `Its docs say they were last updated ${docs.date}, ${ago(d)}.` : `Its docs were updated ${docs.date}.`, date: docs.date, url: docs.url, sign: d > 730 });
  }
  if (gh?.read && gh.pushed) {
    const d = daysSince(gh.pushed, nowMs);
    neglect.push({ kind: 'code', icon: 'code', text: d > 365 ? `Its public code (${ghOrg}) was last changed ${gh.pushed}, ${ago(d)}.` : `Its public code (${ghOrg}) changed on ${gh.pushed}.`, date: gh.pushed, url: gh.url, sign: d > 365 });
  } else if (ghOrg) unread.push('its public code host (no answer this time)');
  if (cert.read && cert.expires) {
    const d = -daysSince(cert.expires, nowMs);
    neglect.push({ kind: 'cert', icon: 'lock', text: d < 0 ? `Its newest security certificate expired on ${cert.expires}.` : d <= 14 ? `Its security certificate expires on ${cert.expires}, in ${d} days, and no newer one is issued yet.` : `Its security certificate is valid until ${cert.expires}.`, date: cert.expires, url: cert.url, sign: d <= 14 });
  } else unread.push('its security certificate records');

  // tools
  const seen = detectTools(html, assets);
  // Row 6198: a widget added through the site's Google Tag Manager container is not in the page itself (ritekit.com
  // loads Crisp that way). Read up to two containers the page names and detect tools in them too (not tag managers).
  const gtmIds = [...new Set([...html.matchAll(/\bGTM-[A-Z0-9]{4,9}\b/g)].map((m) => m[0]))].slice(0, 2);
  for (const id of gtmIds) {
    const c = await fetchText(ctx, `https://www.googletagmanager.com/gtm.js?id=${id}`, 2_000_000).catch(() => null);
    if (!c || c.status !== 200 || !c.text) { unread.push(`its Google Tag Manager container ${id}`); continue; }
    for (const t of detectTools(c.text)) {
      if (t.cat !== 'tags' && !seen.some((x) => x.id === t.id)) seen.push({ ...t, evidence: `${t.evidence} (added by its Google Tag Manager container ${id})` });
    }
  }
  const mail = mailTools(mx, txt);
  // Read from a Worker, every answer carries CF-Ray and Server: cloudflare from our own fetch, so Cloudflare is never
  // named from headers (row 6194: stripe.com and ritekit.com showed it falsely).
  const hosting = (scan && !scan.refused ? scan.cdn || [] : []).filter((c) => c.name !== 'Cloudflare').map((c) => ({ id: `cdn-${c.name}`, name: c.name, cat: 'hosting', dom: '', evidence: c.evidence }));
  const chat = seen.some((t) => t.cat === 'chat');
  const tools = [...seen, ...mail, ...hosting].map((t) => ({
    id: t.id, name: t.name, cat: t.cat, category: CATS[t.cat]?.label || t.cat, effort: CATS[t.cat]?.effort || 'M', dom: t.dom || '', evidence: t.evidence || '',
    flags: t.flag ? [t.flag] : [], alternatives: alternativesFor(t, { chat }),
  }));

  // Row 6195: more neglect signs, and the Discord community.
  const allLinks = [...links, ...(careers?.links || [])];
  const [api, apps, jobs, exts, community] = await Promise.all([
    Promise.resolve(apiVersionOf(domain, [{ url: finalUrl, html }, ...(docs?.html ? [{ url: docs.url, html: docs.html }] : [])], docs?.date || blog?.date || null, docs?.url || docsLink?.url || null, nowMs)),
    appsOf(ctx, domain, links, opts.name, nowMs).catch(() => ({ items: [], unread: true })),
    jobsOf(ctx, allLinks, nowMs).catch(() => ({ unread: true })),
    extensionsOf(ctx, links, nowMs).catch(() => ({ items: [], unread: true })),
    discordOf(ctx, links).catch(() => null),
  ]);
  if (api) neglect.push(api);
  for (const a of apps.items) neglect.push(a);
  if (apps.unread) unread.push('its mobile app pages');
  if (jobs.finding) neglect.push(jobs.finding);
  if (jobs.unread && jobs.board) unread.push('its job board (no answer this time)');
  for (const e of exts.items) neglect.push(e);
  if (exts.unread) unread.push('its browser extension pages');

  // Row 6197: one line per check, found or not, so a report can show how deep the reading went.
  const n = (k) => neglect.filter((x) => x.kind === k);
  const signsOf = (k) => n(k).filter((x) => x.sign).length;
  const plural = (c, one, many = `${one}s`) => `${c} ${c === 1 ? one : many}`;
  const libSigns = libraries.filter((l) => l.sign).length;
  const plugins = scan && !scan.refused ? (scan.plugins || []) : [];
  const checks = [
    { what: 'Code libraries and versions in its pages and scripts', found: libSigns > 0, result: !scan || scan.refused ? 'not readable this time' : libraries.length ? `${plural(libraries.length, 'library', 'libraries')} named with a version, ${libSigns} past end of life or vulnerable` : 'no library we could name with a version' },
    ...(plugins.length ? [{ what: 'WordPress plugins', found: plugins.some((x) => x.status === 'deprecated'), result: `${plural(plugins.length, 'plugin')} read, ${plugins.filter((x) => x.status === 'deprecated').length} abandoned` }] : []),
    { what: 'Sitemap dates', found: neglect.some((x) => x.kind === 'updates' && x.sign && /sitemap/.test(x.text)), result: sm.read && sm.newest ? `newest page change ${sm.newest}` : sm.read ? 'no dates given' : 'no sitemap found' },
    { what: 'Footer copyright year', found: Boolean(cy && cy < year - 1), result: cy ? `says ${cy}` : 'no year in the footer' },
    { what: 'Blog or changelog', found: Boolean(blog?.date && daysSince(blog.date, nowMs) > 365), result: blog?.date ? `newest dated post ${blog.date}` : blogLink ? 'linked, no date we could read' : 'none linked from the home page' },
    { what: 'Archived copies of its home page', found: false, result: arch.read && arch.changed ? `last change ${arch.changed}` : 'no archived copies read' },
    { what: 'Its packages on npm and PyPI', found: signsOf('sdk') > 0, result: pkgs.length ? pkgs.map((p) => `${p.name} ${p.date}`).join(', ') : 'none under its name' },
    { what: 'Docs last updated', found: signsOf('docs') > 0, result: docs?.date ? docs.date : docsLink ? 'linked, no date we could read' : 'no docs linked' },
    { what: 'Public code', found: signsOf('code') > 0, result: gh?.pushed ? `${ghOrg}, last change ${gh.pushed}` : ghOrg ? 'linked, no answer' : 'no public code linked' },
    { what: 'Security certificate', found: signsOf('cert') > 0, result: cert.read && cert.expires ? `valid until ${cert.expires}` : 'records not readable' },
    { what: 'API version', found: Boolean(api?.sign), result: api ? api.text : 'no versioned API address in its pages or docs' },
    { what: 'Mobile apps (App Store, Google Play)', found: signsOf('apps') > 0, result: n('apps').length ? `${plural(n('apps').length, 'app')}, ${signsOf('apps')} stale or gone` : apps.unread ? 'not readable this time' : 'none linked or found under its name' },
    { what: 'Job board (Greenhouse, Lever, Ashby, Workable)', found: Boolean(jobs.finding?.sign), result: jobs.finding ? jobs.finding.text.replace(/\.$/, '') : jobs.board ? 'no answer this time' : 'no job board linked' },
    { what: 'Browser extensions (Chrome, Firefox)', found: signsOf('extension') > 0, result: n('extension').length ? `${plural(n('extension').length, 'extension')}, ${signsOf('extension')} not updated in over a year` : 'none linked' },
    { what: 'Discord community', found: Boolean(community?.dead), result: !community ? 'no Discord invite on its site' : community.read ? `${community.name}, ${community.listed ? (community.claimed ? 'claimed on GroupFinds' : 'listed on GroupFinds, not claimed') : 'not on GroupFinds'}` : community.why },
    { what: 'Outside tools in its page and scripts', found: tools.some((t) => t.flags.length), result: seen.length ? seen.map((t) => t.name).join(', ') : 'none we recognise' },
    { what: 'Email records (MX and SPF)', found: false, result: mail.length ? mail.map((t) => t.name).join(', ') : 'no mail records named a provider' },
  ];
  return { version: AUDIT_VERSION, domain, url: finalUrl, checked_at: new Date(nowMs).toISOString(), read: true, neglect, libraries, tools, community, unread, checks };
}

// Companies with hundreds of APIs: one of them ending says nothing about the tool found on the page.
const GIANTS = new Set(['google.com', 'microsoft.com', 'aws.amazon.com', 'amazon.com', 'zoho.com', 'salesforce.com']);
/** Flags from what we already hold about each tool's company: its APIs ending (our records) and its Doomsday result. */
export async function flagTools(ctx, tools, registry) {
  const doms = [...new Set(tools.map((t) => t.dom).filter(Boolean))];
  const risk = new Map();
  if (doms.length && ctx.db) {
    const q = `SELECT domain, warning_signs FROM vendor_risk WHERE domain IN (${doms.map(() => '?').join(',')}) AND error IS NULL`;
    try { for (const r of (await ctx.db.prepare(q).bind(...doms).all()).results || []) risk.set(r.domain, r.warning_signs || 0); } catch { /* table missing in a test */ }
  }
  return tools.map((t) => {
    const flags = [...t.flags];
    if (t.dom && !GIANTS.has(t.dom)) {
      for (const a of (registry?.apis || []).filter((x) => (x.status === 'ended' || x.status === 'scheduled') && (x.hosts || []).some((h) => cleanVendorDomain(h) === t.dom)).slice(0, 2)) {
        flags.push({ text: `${a.name} ${a.status === 'ended' ? 'ended' : 'ends'}${a.date ? ` ${a.date}` : ''}.`, date: a.date || '', url: a.source?.url || '' });
      }
      if ((risk.get(t.dom) || 0) > 0) flags.push({ text: `${t.dom} shows ${risk.get(t.dom)} warning sign${risk.get(t.dom) === 1 ? '' : 's'} on Doomsday.`, date: '', url: `https://scriptsold.com/doomsday/${t.dom}` });
    }
    return { ...t, flags };
  });
}

// ── storage ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function storedAudit(ctx, domain) {
  try {
    const row = await ctx.db.prepare('SELECT checked_at, result_json FROM doomsday_audit WHERE domain = ?').bind(domain).first();
    return row ? { checked_at: row.checked_at, ...JSON.parse(row.result_json) } : null;
  } catch { return null; }
}
export const auditFresh = (a, nowMs) => Boolean(a && a.version === AUDIT_VERSION && Date.parse(a.checked_at) > nowMs - AUDIT_DAYS * DAY);
export async function runAudit(ctx, domain, name = null) {
  const a = await auditSite(ctx, domain, { name });
  a.tools = await flagTools(ctx, a.tools, ctx.registry);
  await ctx.db.prepare('INSERT INTO doomsday_audit (domain, checked_at, result_json) VALUES (?, ?, ?) ON CONFLICT(domain) DO UPDATE SET checked_at = excluded.checked_at, result_json = excluded.result_json')
    .bind(domain, a.checked_at, JSON.stringify(a)).run();
  return a;
}
/** The top risks across the dossier and the audit, most serious first (for the pack's summary page). */
export function topRisks({ doom, graveyard = [], audit }, max = 5) {
  const out = [];
  for (const a of graveyard) if (a.status === 'ended' || a.status === 'scheduled') out.push({ w: a.status === 'ended' ? 100 : 90, text: `${a.name} ${a.status === 'ended' ? 'ended' : 'ends'}${a.date ? ` ${a.date}` : ''}.`, url: a.url || '' });
  for (const l of audit?.libraries || []) if (l.sign) out.push({ w: l.status === 'ended' ? 85 : l.status === 'vulnerable' ? 80 : 60, text: l.text, url: l.url });
  for (const f of doom?.findings || []) if (f.sign) out.push({ w: 70, text: f.text, url: f.url || '' });
  for (const t of audit?.tools || []) for (const fl of t.flags || []) out.push({ w: 65, text: `${t.name} (${t.category}): ${fl.text}`, url: fl.url || '' });
  for (const n of audit?.neglect || []) if (n.sign && n.kind !== 'library') out.push({ w: 50, text: n.text, url: n.url || '' });
  return out.sort((a, b) => b.w - a.w).slice(0, max);
}
