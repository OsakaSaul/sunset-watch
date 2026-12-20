// Row 5930: vendor-death early warning for watched Scriptsold projects.
// A project's API vendors are read from its dependency files: an official SDK package (VENDOR_PACKAGES) names the vendor.
// Each vendor domain is looked up with FoxAPIs vendor_risk at most once every VENDOR_RISK_DAYS, on our own internal FoxAPIs
// account (Worker secret FOXAPIS_INTERNAL_KEY; never a customer's credits), and at most VENDOR_RISK_WEEKLY_MAX calls a week.
// vendor_risk returns dated, sourced public records (layoff notices, an old last Form D, executive departures, an
// acquisition, a silent changelog) and counts the checks that show a sign. There is no score or prediction: the email says
// these are signals, not an announcement. The first lookup of a vendor only sets the baseline; a warning is sent when the
// count of signs goes up, with the new records' links.

import { vendorPageInfo } from './vendor-pages.js';

export const VENDOR_API = 'https://api.foxapis.com/v1/vendor_risk';

// Official SDK package -> the vendor behind it. Only packages published by the vendor itself.
const V = (name, domain, company) => ({ name, domain, company: company || name });
const STRIPE = V('Stripe', 'stripe.com'), TWILIO = V('Twilio', 'twilio.com'), SENDGRID = V('SendGrid', 'sendgrid.com', 'Twilio');
const MAILGUN = V('Mailgun', 'mailgun.com'), POSTMARK = V('Postmark', 'postmarkapp.com'), SLACK = V('Slack', 'slack.com');
const ALGOLIA = V('Algolia', 'algolia.com'), AUTH0 = V('Auth0', 'auth0.com', 'Okta'), SEGMENT = V('Segment', 'segment.com', 'Twilio');
const MIXPANEL = V('Mixpanel', 'mixpanel.com'), AMPLITUDE = V('Amplitude', 'amplitude.com'), PLAID = V('Plaid', 'plaid.com');
const HUBSPOT = V('HubSpot', 'hubspot.com'), MAILCHIMP = V('Mailchimp', 'mailchimp.com'), CONTENTFUL = V('Contentful', 'contentful.com');
const AIRTABLE = V('Airtable', 'airtable.com'), NOTION = V('Notion', 'notion.so', 'Notion Labs'), SHOPIFY = V('Shopify', 'shopify.com');
const SQUARE = V('Square', 'squareup.com', 'Block'), CLOUDINARY = V('Cloudinary', 'cloudinary.com'), PUSHER = V('Pusher', 'pusher.com');
const PUBNUB = V('PubNub', 'pubnub.com'), SUPABASE = V('Supabase', 'supabase.com'), RESEND = V('Resend', 'resend.com');
const VONAGE = V('Vonage', 'vonage.com'), ZENDESK = V('Zendesk', 'zendesk.com'), ASANA = V('Asana', 'asana.com');
const DROPBOX = V('Dropbox', 'dropbox.com'), BOX = V('Box', 'box.com'), DOCUSIGN = V('DocuSign', 'docusign.com'), MUX = V('Mux', 'mux.com');
const BRAINTREE = V('Braintree', 'braintreepayments.com', 'PayPal'), INTERCOM = V('Intercom', 'intercom.com'), LINEAR = V('Linear', 'linear.app');
const SANITY = V('Sanity', 'sanity.io'), CLERK = V('Clerk', 'clerk.com'), PADDLE = V('Paddle', 'paddle.com'), ONESIGNAL = V('OneSignal', 'onesignal.com');

export const VENDOR_PACKAGES = {
  npm: {
    stripe: STRIPE, twilio: TWILIO, '@sendgrid/mail': SENDGRID, '@sendgrid/client': SENDGRID, 'mailgun.js': MAILGUN, postmark: POSTMARK,
    '@slack/web-api': SLACK, '@slack/bolt': SLACK, algoliasearch: ALGOLIA, auth0: AUTH0, '@auth0/auth0-react': AUTH0, '@auth0/nextjs-auth0': AUTH0,
    '@segment/analytics-node': SEGMENT, 'analytics-node': SEGMENT, mixpanel: MIXPANEL, 'mixpanel-browser': MIXPANEL, '@amplitude/analytics-browser': AMPLITUDE,
    '@amplitude/analytics-node': AMPLITUDE, plaid: PLAID, '@hubspot/api-client': HUBSPOT, '@mailchimp/mailchimp_marketing': MAILCHIMP,
    contentful: CONTENTFUL, 'contentful-management': CONTENTFUL, airtable: AIRTABLE, '@notionhq/client': NOTION, '@shopify/shopify-api': SHOPIFY,
    square: SQUARE, cloudinary: CLOUDINARY, pusher: PUSHER, 'pusher-js': PUSHER, pubnub: PUBNUB, '@supabase/supabase-js': SUPABASE, resend: RESEND,
    '@vonage/server-sdk': VONAGE, 'node-zendesk': ZENDESK, asana: ASANA, dropbox: DROPBOX, 'box-node-sdk': BOX, 'docusign-esign': DOCUSIGN,
    '@mux/mux-node': MUX, braintree: BRAINTREE, 'intercom-client': INTERCOM, '@linear/sdk': LINEAR, '@sanity/client': SANITY, '@clerk/clerk-sdk-node': CLERK,
    '@clerk/nextjs': CLERK, '@paddle/paddle-node-sdk': PADDLE, '@onesignal/node-onesignal': ONESIGNAL,
  },
  pypi: {
    stripe: STRIPE, twilio: TWILIO, sendgrid: SENDGRID, postmarker: POSTMARK, 'slack-sdk': SLACK, 'slack-bolt': SLACK, algoliasearch: ALGOLIA,
    'auth0-python': AUTH0, 'segment-analytics-python': SEGMENT, 'analytics-python': SEGMENT, mixpanel: MIXPANEL, 'amplitude-analytics': AMPLITUDE,
    'plaid-python': PLAID, 'hubspot-api-client': HUBSPOT, 'mailchimp-marketing': MAILCHIMP, contentful: CONTENTFUL, pyairtable: AIRTABLE,
    'notion-client': NOTION, shopifyapi: SHOPIFY, squareup: SQUARE, cloudinary: CLOUDINARY, pusher: PUSHER, pubnub: PUBNUB, supabase: SUPABASE,
    resend: RESEND, vonage: VONAGE, zenpy: ZENDESK, asana: ASANA, dropbox: DROPBOX, boxsdk: BOX, 'docusign-esign': DOCUSIGN, 'mux-python': MUX,
    braintree: BRAINTREE, 'python-intercom': INTERCOM, 'paddle-python-sdk': PADDLE, onesignal_sdk: ONESIGNAL,
  },
};

export function vendorRiskLimits(env = {}) {
  const n = (v, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x > 0 ? x : d; };
  return { days: n(env.VENDOR_RISK_DAYS, 7), perProject: n(env.VENDOR_RISK_PER_PROJECT, 5), weeklyMax: n(env.VENDOR_RISK_WEEKLY_MAX, 50) };
}

const normName = (eco, name) => (eco === 'pypi' ? String(name).trim().toLowerCase().replace(/[-_.]+/g, '-') : String(name).trim().toLowerCase());
const PYPI = Object.fromEntries(Object.entries(VENDOR_PACKAGES.pypi).map(([k, v]) => [normName('pypi', k), v]));

// The vendors a project's last check shows, at most `perProject`, in a stable order. -> [{ domain, name, company, via }]
// Registry APIs found in the code (kind 'api') count too, unless the API has already ended: its vendor is the API's first host,
// cut to the registered domain (graph.facebook.com -> facebook.com).
const baseDomain = (h) => String(h || '').toLowerCase().split('.').slice(-2).join('.');
// A vendor's domain from what a person typed: a URL, a host or a domain. api.stripe.com -> stripe.com. -> domain or null
export function cleanVendorDomain(input) {
  let d = String(input || '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:\s]/)[0].replace(/^www\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return null;
  const parts = d.split('.');
  // cut a subdomain off (api.stripe.com -> stripe.com), keeping two labels, or three under a short country suffix (co.uk)
  const keep = parts.length > 2 && parts[parts.length - 2].length <= 3 && parts[parts.length - 1].length === 2 ? 3 : 2;
  d = parts.slice(-keep).join('.');
  return d;
}

export function vendorsOfResult(result, perProject = 5, registry = null) {
  const out = new Map();
  for (const i of result?.items || []) {
    // Row 6064: a company watched on its own (a 'vendor' project, from the Doomsday Check's "Watch this company")
    if (i.kind === 'vendor' && i.domain) { if (!out.has(i.domain)) out.set(i.domain, { name: i.company || i.domain, domain: i.domain, company: i.company || i.domain, via: 'a company you watch' }); continue; }
    if (i.kind === 'api' && registry && i.status !== 'ended') {
      const a = (registry.apis || []).find((x) => `api:${x.id}` === i.key);
      const domain = a && baseDomain(a.hosts?.[0]);
      if (domain && domain.includes('.') && !out.has(domain)) out.set(domain, { name: a.name, domain, company: a.name, via: `the ${a.name} API` });
      continue;
    }
    if (i.kind !== 'package') continue;
    const v = i.eco === 'npm' ? VENDOR_PACKAGES.npm[normName('npm', i.name)] : i.eco === 'pypi' ? PYPI[normName('pypi', i.name)] : null;
    if (v && !out.has(v.domain)) out.set(v.domain, { ...v, via: `package ${i.name}` });
  }
  return [...out.values()].sort((a, b) => a.domain.localeCompare(b.domain)).slice(0, perProject);
}

// One FoxAPIs call. -> { http, credits, warning_signs, checks_run, summary, signals } or { http, credits, error }
export async function lookupVendor(ctx, v) {
  const key = ctx.env.FOXAPIS_INTERNAL_KEY;
  if (!key) return { http: 0, credits: 0, error: 'no key' };
  let r;
  // Domain only: sent with a company name, vendor_risk asked to choose between companies (live check 2026-12-19).
  try {
    r = await ctx.fetch(VENDOR_API, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'user-agent': 'scriptsold-projects/0.1 (+https://scriptsold.com/projects/)' }, body: JSON.stringify({ domain: v.domain }), signal: AbortSignal.timeout(25000) });
  } catch (e) { return { http: 0, credits: 0, error: `FoxAPIs did not answer (${String(e?.name || 'error').slice(0, 40)}: ${String(e?.message || '').slice(0, 120)})` }; }
  const credits = Number(r.headers.get('x-credits-charged')) || 0;
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) return { http: r.status, credits, error: `FoxAPIs answered ${r.status}` };
  const charged = Number(body.credits_charged) || credits;
  if (body.status === 'needs_disambiguation') return { http: r.status, credits: charged, error: 'company not identified' };
  const signals = (Array.isArray(body.signals) ? body.signals : []).slice(0, 20).map((s) => ({ kind: String(s.type || ''), date: String(s.date || ''), url: String(s.source_url || ''), text: String(s.sentence || '').slice(0, 300) }));
  return { http: r.status, credits: charged, warning_signs: Number.isInteger(body.warning_signs) ? body.warning_signs : null, checks_run: Number(body.checks_run) || 0, summary: String(body.summary || '').slice(0, 300), signals };
}

const sigKey = (s) => `${s.kind}|${s.date}|${s.url}`;
// prev: the stored row (or null). next: lookupVendor's answer. -> the warning to send, or null.
export function riseOf(prev, next) {
  if (!prev || prev.warning_signs == null || next.warning_signs == null) return null;   // first look, or nothing could be checked: a baseline, never an email
  if (next.warning_signs <= prev.warning_signs) return null;
  const seen = new Set(JSON.parse(prev.signals_json || '[]').map(sigKey));
  const fresh = next.signals.filter((s) => !seen.has(sigKey(s)));
  return { from: prev.warning_signs, to: next.warning_signs, signals: (fresh.length ? fresh : next.signals).slice(0, 4) };
}

// ── Row 6047: Vendor health. One line per vendor on the project page, the shared page, the PDF and the Fleet report, and
// the MCP tool vendor_health. Read from the stored lookup (nothing is looked up to show it), with three plain tiers:
// healthy = no sign; watch = one sign (healthy companies show these too); at risk = two or more at once. The signs are the
// counted checks of the lookup plus one of our own: the vendor's domain registration ending within DOMAIN_EXPIRY_DAYS.
// The FoxAPIs check found that these signs did not tell closed companies from live ones in its November 2026 test, so
// "at risk" is never written as a prediction: every line and email says these are signals, not an announcement.
export const DOMAIN_EXPIRY_DAYS = 30;
export const TIERS = {
  healthy: { label: 'Healthy', tip: 'No warning sign in public filings and company signals at the last check.' },
  watch: { label: 'Watch', tip: 'One warning sign. Worth knowing, and often nothing: healthy companies show these too.' },
  at_risk: { label: 'At risk', tip: 'Two or more warning signs at once. These are signals, not an announcement: nothing here says the vendor is closing.' },
  unknown: { label: 'Not checked', tip: 'Not checked yet, or the company could not be identified from its domain. Vendors are checked once a week.' },
};
// Plain words for each kind of sign; the records themselves are linked. No source names (row 6047 copy rule).
const SIGN_WORDS = {
  layoff_notice: 'Layoff notice', layoff_8k: 'Layoffs reported in a company filing', layoff_notice_same_name: 'Layoff notice under a similar name',
  funding_gap: 'No new funding filing since', executive_departure: 'Executive departure', acquisition: 'Acquisition',
  changelog_silence: 'Changelog quiet since', domain_expiry: 'Domain registration ends', page_change: 'Vendor page change',
};
export const signWords = (kind) => SIGN_WORDS[kind] || 'Public record';

const DAY = 86400000;
// The vendor's domain registration end, from the public registration record (free, no key). -> 'YYYY-MM-DD' or null.
export async function domainExpiry(ctx, domain) {
  try {
    const r = await ctx.fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { headers: { accept: 'application/rdap+json', 'user-agent': 'scriptsold-projects/0.1 (+https://scriptsold.com/projects/)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const body = await r.json().catch(() => null);
    const ev = (body?.events || []).find((e) => e.eventAction === 'expiration');
    const d = ev && String(ev.eventDate || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : null;
  } catch { return null; }
}

const expiringSoon = (expires, today) => Boolean(expires && today && Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) <= DOMAIN_EXPIRY_DAYS * DAY && expires >= today);

// The tier of a stored vendor_risk row (or null). today: 'YYYY-MM-DD'.
// Row 6055: pageSign (a meaningful change on the vendor's own pricing, docs, changelog or status page in the last 90 days,
// src/lib/vendor-pages.js) is one more sign; on its own, with no lookup yet, it makes the vendor "watch".
export function tierOf(row, today, pageSign = null) {
  const page = pageSign ? 1 : 0;
  if (!row || row.warning_signs == null) return page ? 'watch' : 'unknown';
  const n = row.warning_signs + (expiringSoon(row.domain_expires, today) ? 1 : 0) + page;
  return n === 0 ? 'healthy' : n === 1 ? 'watch' : 'at_risk';
}

// The graveyard's named replacement for a vendor: an API of this vendor on our list (ended first, then ending) that has a
// replacement on record. registry: the dead-API list; options: { apis: { <id>: [{ name, url }] } }. -> { name, url, for } or null
export function replacementFor(domain, registry, options) {
  const order = { ended: 0, scheduled: 1, moved: 2 };
  const apis = (registry?.apis || []).filter((a) => (a.hosts || []).some((h) => baseDomain(h) === domain)).sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || String(a.id).localeCompare(String(b.id)));
  for (const a of apis) {
    const o = options?.apis?.[a.id]?.[0];
    if (o && o.name && /^https:\/\//.test(o.url || '')) return { name: String(o.name), url: String(o.url), for: String(a.name) };
  }
  return null;
}

// One vendor's health, as every surface shows it. vendor: { domain, name, via }; row: its vendor_risk row or null.
// Row 6055: pages = { checked, checked_on, sign } from vendorPageInfo (the vendor's own pages read this week, and the page sign).
export function healthOf(vendor, row, { today, replacement = null, pages = null } = {}) {
  const pageSign = pages?.sign || null;
  const tier = tierOf(row, today, pageSign);
  const signals = row && row.warning_signs != null ? JSON.parse(row.signals_json || '[]').map((s) => ({ kind: s.kind, label: signWords(s.kind), date: s.date || '', url: /^https?:\/\//.test(s.url || '') ? s.url : '' })) : [];
  if (row && row.warning_signs != null && expiringSoon(row.domain_expires, today)) signals.push({ kind: 'domain_expiry', label: signWords('domain_expiry'), date: row.domain_expires, url: `https://rdap.org/domain/${vendor.domain}` });
  signals.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  // the page sign first: it is this week's news, written as a sentence ("Docs mention retiring on 2027-03-01")
  if (pageSign) signals.unshift({ kind: 'page_change', label: pageSign.text, date: '', seen: pageSign.seen, url: /^https:\/\//.test(pageSign.url || '') ? pageSign.url : '', snippet: pageSign.snippet || '' });
  const n = tier === 'unknown' ? 0 : (row?.warning_signs || 0) + (signals.some((s) => s.kind === 'domain_expiry') ? 1 : 0) + (pageSign ? 1 : 0);
  const head = `${vendor.name} (${vendor.domain})`;
  const signText = signals.slice(0, 4).map((s) => `${s.label}${s.date ? ` ${s.date}` : ''}`).join('; ');
  const line = tier === 'unknown' ? `${head}: not checked yet.`
    : tier === 'healthy' ? `${head}: healthy, no warning sign at the last check.`
      : `${head}: ${TIERS[tier].label.toLowerCase()}, ${n} warning sign${n === 1 ? '' : 's'}${signText ? ` (${signText})` : ''}. Signals, not an announcement.`;
  return {
    domain: vendor.domain, name: vendor.name, via: vendor.via || null, tier, label: TIERS[tier].label, tip: TIERS[tier].tip,
    signs: tier === 'unknown' ? null : n, checks_run: row?.checks_run ?? null, checked_on: row?.checked_at ? String(row.checked_at).slice(0, 10) : null,
    pages_checked: pages ? pages.checked || 0 : 0, pages_checked_on: pages?.checked_on || null,
    signals: signals.slice(0, 8), replacement: tier === 'healthy' || tier === 'unknown' ? null : replacement, line: replacement && tier !== 'healthy' && tier !== 'unknown' ? `${line} Named replacement: ${replacement.name}.` : line,
  };
}

// The stored rows for a set of domains. -> Map domain -> row
export async function vendorRows(ctx, domains) {
  const list = [...new Set(domains)].filter(Boolean);
  if (!list.length) return new Map();
  const out = new Map();
  for (let i = 0; i < list.length; i += 90) {
    const part = list.slice(i, i + 90);
    for (const r of (await ctx.db.prepare(`SELECT * FROM vendor_risk WHERE domain IN (${part.map(() => '?').join(',')})`).bind(...part).all()).results) out.set(r.domain, r);
  }
  return out;
}

// The replacement options the graveyard publishes (public/scan/replacements.json), read once per Worker instance; none in tests.
let optionsCache = null;
export async function replacementOptions(ctx) {
  if (optionsCache) return optionsCache;
  try {
    const r = await ctx.env?.ASSETS?.fetch(new Request('https://assets.local/scan/replacements.json'));
    if (r && r.ok) optionsCache = await r.json();
  } catch { /* none */ }
  return optionsCache || { apis: {} };
}

// Vendor health for many projects at once. projects: rows with result_json. -> { [projectId]: [health, ...] }
export async function vendorHealthFor(ctx, projects, today) {
  const lim = vendorRiskLimits(ctx.env);
  const per = new Map();
  for (const p of projects) {
    let r = null;
    try { r = p.result_json ? JSON.parse(p.result_json) : null; } catch { r = null; }
    per.set(p.id, r ? vendorsOfResult(r, lim.perProject, ctx.registry) : []);
  }
  const domains = [...per.values()].flat().map((v) => v.domain);
  const rows = await vendorRows(ctx, domains);
  const pages = await vendorPageInfo(ctx, domains);
  const options = await replacementOptions(ctx);
  const out = {};
  for (const [id, vs] of per) out[id] = vs.map((v) => healthOf(v, rows.get(v.domain) || null, { today, replacement: replacementFor(v.domain, ctx.registry, options), pages: pages.get(v.domain) || null }));
  return out;
}

// Row 6047: the Fleet report's Vendor health: each vendor once, with the projects that use it, the most at risk first.
// vh: vendorHealthFor's answer; projects: rows with id and name. -> [{ ...health, projects: [name] }]
const TIER_ORDER = { at_risk: 0, watch: 1, unknown: 2, healthy: 3 };
export function fleetVendors(vh, projects) {
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const by = new Map();
  for (const [id, list] of Object.entries(vh || {})) {
    for (const h of list) {
      const e = by.get(h.domain) || { ...h, via: null, projects: [] };
      if (names.has(Number(id)) || names.has(id)) e.projects.push(names.get(Number(id)) ?? names.get(id));
      by.set(h.domain, e);
    }
  }
  return [...by.values()].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.projects.length - a.projects.length || a.domain.localeCompare(b.domain));
}
