// Row 6589 (Scriptsold suite plan item 3): domain registration end date, name servers and robots.txt for a website,
// and the weekly watch that mails a change. No real outside request: the registry answers come from a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registrableDomain, readRdap, domainRecord, domainItem, robotsFingerprint, settingItems } from '../src/lib/site-upkeep.js';
import { siteExtras } from '../src/lib/site-extra.js';
import { diffItems } from '../src/lib/project-check.js';
import { changeLine } from '../src/emails/project.js';
import { buildReport } from '../public/scan/report-model.js';

const NOW = Date.parse('2026-12-23T08:00:00Z');
const rdap = (expires, ns = ['NS1.HOST.EXAMPLE.', 'ns2.host.example']) => ({
  objectClassName: 'domain', ldhName: 'CLIENT.EXAMPLE',
  events: [{ eventAction: 'registration', eventDate: '2015-03-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: `${expires}T10:20:30Z` }],
  nameservers: ns.map((n) => ({ objectClassName: 'nameserver', ldhName: n })),
});

test('the registrable domain: subdomains dropped, two-part country endings kept', () => {
  assert.equal(registrableDomain('client.example'), 'client.example');
  assert.equal(registrableDomain('www.app.client.com'), 'client.com');
  assert.equal(registrableDomain('shop.client.co.uk'), 'client.co.uk');
  assert.equal(registrableDomain('www.client.com.au.'), 'client.com.au');
  assert.equal(registrableDomain('blog.client.io'), 'client.io');
});

test('an RDAP answer gives the end date and the name servers, lower case and sorted', () => {
  assert.deepEqual(readRdap(rdap('2027-01-10')), { expires: '2027-01-10', ns: ['ns1.host.example', 'ns2.host.example'] });
  assert.deepEqual(readRdap({}), { expires: null, ns: [] });
});

test('the domain item: ok far out, scheduled inside 30 days, ended after the date, none when not read', () => {
  const rec = (expires) => ({ read: true, domain: 'client.com', expires, ns: [], url: 'https://rdap.org/domain/client.com' });
  assert.equal(domainItem(rec('2027-06-01'), NOW).status, 'ok');
  const soon = domainItem(rec('2027-01-12'), NOW);
  assert.equal(soon.status, 'scheduled');
  assert.equal(soon.key, 'domain:client.com');
  assert.match(soon.note, /in 19 days/);
  assert.equal(soon.fix, 'renew the domain');
  assert.equal(domainItem(rec('2026-12-01'), NOW).status, 'ended');
  assert.equal(domainItem({ read: false }, NOW), null);
  assert.equal(domainItem({ read: true, domain: 'x.com', expires: null }, NOW), null);
});

test('one registry request for the registrable domain; a failed answer reads as not read', async () => {
  const calls = [];
  const ok = { now: () => NOW, fetch: async (u) => { calls.push(String(u)); return new Response(JSON.stringify(rdap('2027-01-12'))); } };
  const r = await domainRecord(ok, 'www.client.com');
  assert.deepEqual(calls, ['https://rdap.org/domain/client.com']);
  assert.equal(r.read, true);
  assert.equal(r.expires, '2027-01-12');
  const bad = { now: () => NOW, fetch: async () => new Response('no', { status: 404 }) };
  assert.equal((await domainRecord(bad, 'client.com')).read, false);
  const down = { now: () => NOW, fetch: async () => { throw new Error('timeout'); } };
  assert.equal((await domainRecord(down, 'client.com')).read, false);
});

test('robots.txt fingerprint: rule count and hash; a missing file is a value; an unread file makes no item', async () => {
  const a = await robotsFingerprint(200, 'User-agent: *\nDisallow: /admin\nAllow: /\n');
  assert.match(a, /^2 rules, fingerprint [0-9a-f]{8}$/);
  assert.equal(await robotsFingerprint(200, 'User-agent: *\r\nDisallow: /admin\r\nAllow: /\r\n'), a, 'line endings do not count as a change');
  assert.notEqual(await robotsFingerprint(200, 'User-agent: *\nDisallow: /\n'), a);
  assert.equal(await robotsFingerprint(404, ''), 'no robots.txt');
  assert.equal(await robotsFingerprint(503, ''), '');
  assert.equal(await robotsFingerprint(undefined, ''), '');
  assert.equal(settingItems({ rec: null, host: 'client.com', robots: '' }).length, 0);
});

test('siteExtras: the domain ending in 19 days is an item, and the record comes back for the watch', async () => {
  const fetch = async (u) => {
    if (String(u).startsWith('https://rdap.org/')) return new Response(JSON.stringify(rdap('2027-01-12')));
    return new Response('[]', { status: 404 });
  };
  const x = await siteExtras({ now: () => NOW, fetch }, { html: '<html></html>', base: 'https://client.com/', assets: [], domain: 'client.com', isWordPress: false });
  assert.deepEqual(x.items.map((i) => `${i.key}=${i.status}`), ['domain:client.com=scheduled']);
  assert.equal(x.domain_read, true);
  assert.deepEqual(x.domain_rec.ns, ['ns1.host.example', 'ns2.host.example']);
  // In the one report it lands in "About to end" (no change was needed in report-model.js).
  const rep = buildReport({ domain: 'client.com', findings: [], plugins: [], tools: [] }, null, { read: true, items: x.items, tools: [] });
  const line = rep.sections.find((s) => s.id === 'dying').items.find((i) => /Domain registration for client\.com/.test(i.title));
  assert.ok(line, 'the domain line is in About to end');
});

test('the weekly watch: a name server or robots.txt change is mailed; the first check and an unread value are not', async () => {
  const rec = (ns) => ({ read: true, domain: 'client.com', expires: '2027-06-01', ns, url: 'https://rdap.org/domain/client.com' });
  const week1 = settingItems({ rec: rec(['ns1.host.example', 'ns2.host.example']), host: 'client.com', robots: await robotsFingerprint(200, 'User-agent: *\nAllow: /\n') });
  assert.equal(week1.length, 2);
  assert.deepEqual(diffItems(null, week1), [], 'the first check only sets the baseline');
  assert.deepEqual(diffItems(week1, week1), []);
  const week2 = settingItems({ rec: rec(['ns1.other.example', 'ns2.other.example']), host: 'client.com', robots: await robotsFingerprint(200, 'User-agent: *\nDisallow: /\n') });
  const ch = diffItems(week1, week2);
  assert.deepEqual(ch.map((c) => `${c.type}:${c.key}`).sort(), ['setting:setting:ns:client.com', 'setting:setting:robots:client.com']);
  const ns = ch.find((c) => c.key === 'setting:ns:client.com');
  assert.equal(ns.from_version, 'ns1.host.example, ns2.host.example');
  assert.equal(ns.version, 'ns1.other.example, ns2.other.example');
  const line = changeLine(ns);
  assert.match(line, /^Name servers for client\.com changed since the last weekly check: was ns1\.host\.example, ns2\.host\.example, now ns1\.other\.example, ns2\.other\.example\./);
  assert.match(line, /taken over/);
  // The registry did not answer this week: no name server item, so no change and no "gone" line.
  const unread = settingItems({ rec: null, host: 'client.com', robots: week1[1].version });
  assert.deepEqual(diffItems(week1, unread), []);
});

test('a domain registration reaching its last 30 days is mailed like a certificate', () => {
  const rec = (expires) => ({ read: true, domain: 'client.com', expires, ns: [], url: 'https://rdap.org/domain/client.com' });
  const ch = diffItems([domainItem(rec('2027-01-12'), NOW - 14 * 86400000)], [domainItem(rec('2027-01-12'), NOW)]);
  assert.deepEqual(ch.map((c) => `${c.type}:${c.from}>${c.to}`), ['status:ok>scheduled']);
  assert.match(changeLine(ch[0]), /^Domain registration for client\.com: was fine, now scheduled to end \(2027-01-12\)\. Replacement: renew the domain\.$/);
});
