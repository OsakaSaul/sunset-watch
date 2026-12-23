// Row 6589 (Scriptsold suite plan item 3): the things around a website that lapse or change without anyone touching the
// site: the domain registration (end date from the domain registry, RDAP), the name servers the registry points to, and
// the robots.txt the site serves. The certificate is already read in src/lib/site-extra.js.
// Outside reading only, one RDAP request (rdap.org sends it on to the registry that holds the domain); robots.txt is the
// copy the site scan already fetched. Nothing is logged in to or probed.
// A weekly check of a saved website (src/lib/project-check.js) compares the name servers and robots.txt with the last
// check and mails a change (kind 'setting', diffItems); the free scan shows only the registration end date.

const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; one page, respects robots.txt)';
// Second-level labels under a two-letter country code that are sold as a unit (example.co.uk, example.com.au).
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'ac', 'gov', 'edu', 'or', 'ne', 'go', 'gen', 'ltd', 'plc']);

// The registrable domain of a host: app.example.com -> example.com, www.shop.example.co.uk -> example.co.uk.
export function registrableDomain(host) {
  const parts = String(host || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const keep = parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

// RDAP answer -> { expires: 'YYYY-MM-DD' | null, ns: ['a.example.net', ...] }
export function readRdap(data) {
  const ev = (Array.isArray(data?.events) ? data.events : []).find((e) => /^expiration$/i.test(String(e?.eventAction || '')));
  const d = String(ev?.eventDate || '').slice(0, 10);
  const ns = (Array.isArray(data?.nameservers) ? data.nameservers : []).map((n) => String(n?.ldhName || '').toLowerCase().replace(/\.$/, '')).filter(Boolean);
  return { expires: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null, ns: [...new Set(ns)].sort() };
}

// -> { read, domain, expires, ns, url }
export async function domainRecord(ctx, host) {
  const domain = registrableDomain(host);
  const url = `https://rdap.org/domain/${encodeURIComponent(domain)}`;
  try {
    const r = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'application/rdap+json, application/json' }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return { read: false, domain, url };
    return { read: true, domain, url, ...readRdap(await r.json()) };
  } catch { return { read: false, domain, url }; }
}

// The registration end date as a project item (the same shape and day limits as the certificate item).
export function domainItem(rec, nowMs) {
  if (!rec?.read || !rec.expires) return null;
  const days = Math.floor((Date.parse(rec.expires) - nowMs) / 86400000);
  const status = days < 0 ? 'ended' : days <= 30 ? 'scheduled' : 'ok';
  const note = status === 'ok' ? `Registered until ${rec.expires} (domain registry).`
    : status === 'ended' ? `The domain registry gives ${rec.expires} as the end of the registration. If it is not renewed in the grace period, the site and its email stop working and the name can be bought by someone else.`
      : `The registration ends on ${rec.expires}, in ${days} day${days === 1 ? '' : 's'}. Check that auto-renew is on and the card on file is valid.`;
  return { key: `domain:${rec.domain}`, kind: 'library', name: `Domain registration for ${rec.domain}`, version: '', status, date: rec.expires, note, url: rec.url, fix: status === 'ok' ? '' : 'renew the domain' };
}

// A short fingerprint of robots.txt that a person can read in an email: its rule count and a hash of the text.
export async function robotsFingerprint(status, text) {
  if (status === 404 || status === 410) return 'no robots.txt';
  if (status !== 200) return '';   // not read this time: no item, so no change is reported
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  const rules = t.split('\n').filter((l) => /^\s*(allow|disallow)\s*:/i.test(l)).length;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].slice(0, 4).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${rules} rule${rules === 1 ? '' : 's'}, fingerprint ${hash}`;
}

// The weekly-watch items. version holds the value compared between checks; status stays 'ok' (a change is not a fault).
export function settingItems({ rec, host, robots }) {
  const out = [];
  if (rec?.read && rec.ns?.length) out.push({ key: `setting:ns:${rec.domain}`, kind: 'setting', name: `Name servers for ${rec.domain}`, version: rec.ns.join(', '), status: 'ok', date: '', note: 'Read from the domain registry. A change nobody on your side made can mean the domain was moved to another account or taken over.', url: rec.url, fix: '' });
  if (robots) out.push({ key: `setting:robots:${host}`, kind: 'setting', name: `robots.txt on ${host}`, version: robots, status: 'ok', date: '', note: 'A change can block search engines or AI crawlers from the whole site; open the file and check it is the one you meant.', url: `https://${host}/robots.txt`, fix: '' });
  return out;
}
