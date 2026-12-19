// Row 5930: vendor-death early warning for watched Scriptsold projects.
// A project's API vendors are read from its dependency files: an official SDK package (VENDOR_PACKAGES) names the vendor.
// Each vendor domain is looked up with FoxAPIs vendor_risk at most once every VENDOR_RISK_DAYS, on our own internal FoxAPIs
// account (Worker secret FOXAPIS_INTERNAL_KEY; never a customer's credits), and at most VENDOR_RISK_WEEKLY_MAX calls a week.
// vendor_risk returns dated, sourced public records (layoff notices, an old last Form D, executive departures, an
// acquisition, a silent changelog) and counts the checks that show a sign. There is no score or prediction: the email says
// these are signals, not an announcement. The first lookup of a vendor only sets the baseline; a warning is sent when the
// count of signs goes up, with the new records' links.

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
export function vendorsOfResult(result, perProject = 5, registry = null) {
  const out = new Map();
  for (const i of result?.items || []) {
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
  } catch { return { http: 0, credits: 0, error: 'FoxAPIs did not answer' }; }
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
