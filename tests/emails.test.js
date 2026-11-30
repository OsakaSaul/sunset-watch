import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toServiceRow } from '../src/lib/registry.js';
import { alertEmail, alertSubject, headline, stopUrlFor, unsubUrlFor } from '../src/emails/alert.js';
import { confirmEmail } from '../src/emails/confirm.js';
import { signinEmail } from '../src/emails/signin.js';
import { maintainerEmail } from '../src/emails/maintainer.js';
import { DISCLAIMER, FOXAPIS_KEY_URL, POSTAL_ADDRESS } from '../src/emails/common.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const baseline = registry.copied.baseline_ids;
const ORIGIN = 'https://watch.scriptsold.com';
const TODAY = '2026-12-01';
const row = (id, over = {}) => ({ ...toServiceRow(registry.apis.find((a) => a.id === id), 'rev', '2026-12-01T00:00:00.000Z', baseline), ...over });
const state = (s, over = {}) => ({ name: s.name, status: s.status, date: s.date, summary: s.summary, source_url: s.source_url, source_read_on: s.source_read_on, quote: s.quote, ...over });
const unsub = unsubUrlFor(ORIGIN, '5.' + 'U'.repeat(43));
const stop = stopUrlFor(ORIGIN, '5.' + 'U'.repeat(43));
const make = (items, over = {}) => alertEmail({ origin: ORIGIN, today: TODAY, items, unsubUrl: unsub, stopUrl: stop, ...over });
const item = (service, event) => ({ service, event: { id: 1, ...event } });

const NEW_SCHEDULED = (s) => item(s, { kind: 'new', old: null, new: state(s) });
const words = (t) => new Set((t.replace(/https?:\/\/\S+/g, ' ').toLowerCase().match(/[a-z0-9]+/g) || []));
const htmlText = (h) => h.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const links = (text) => new Set(text.match(/https?:\/\/[^\s)<>"]+/g) || []);
const hrefs = (html) => new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')));

test('headlines come only from the event: new, update (status, date), source moved, reminder', () => {
  const g = row('google-custom-search');
  assert.equal(headline({ kind: 'new', old: null, new: state(g) }), 'end date announced: 2027-01-01');
  assert.equal(headline({ kind: 'new', old: null, new: state(row('proxycurl')) }), 'already ended 2025-07-04');
  assert.equal(headline({ kind: 'new', old: null, new: state(row('x-v11-search')) }), 'moved into another product, no end date published');
  assert.equal(headline({ kind: 'update', old: state(g), new: state(g, { date: '2027-03-01' }) }), 'end date changed from 2027-01-01 to 2027-03-01');
  assert.equal(headline({ kind: 'update', old: state(row('x-v11-search')), new: state(row('x-v11-search'), { status: 'scheduled', date: '2027-02-01' }) }), 'status changed from moved to scheduled; end date announced: 2027-02-01');
  assert.equal(headline({ kind: 'update', old: state(g), new: state(g, { status: 'ended', date: '2027-01-01' }) }), 'status changed from scheduled to ended');
  assert.equal(headline({ kind: 'update', old: state(g), new: state(g, { date: null }) }), 'end date removed (was 2027-01-01)');
  assert.equal(headline({ kind: 'source_moved', old: state(g), new: state(g) }), 'the notice moved to a new address');
  assert.equal(headline({ kind: 'reminder', old: null, new: { days: 7, date: '2027-01-01' } }), 'ends in 7 days (2027-01-01)');
  assert.equal(headline({ kind: 'reminder', old: null, new: { days: 1, date: '2027-01-01' } }), 'ends in 1 day (2027-01-01)');
});

test('an alert holds the change, the status, the dated source link, the days left and the stop link', () => {
  const g = row('google-custom-search');
  const m = make([NEW_SCHEDULED(g)]);
  assert.equal(m.subject, 'Google Custom Search JSON API: end date announced: 2027-01-01');
  for (const part of [`Google Custom Search JSON API`, 'End date announced: 2027-01-01.', 'Status: scheduled, ends 2027-01-01.', `Source: ${g.source_url}`, `(notice read ${g.source_read_on})`, '31 days left, counted in whole UTC calendar days.', 'No quote from the notice is recorded for this service.', `${ORIGIN}/u/5.`, '/s/google-custom-search']) {
    assert.ok(m.text.includes(part), `text is missing: ${part}`);
  }
  assert.ok(m.html.includes(`href="${g.source_url}"`));
});

test('a recorded quote is shown as a quote; a date that has passed shows no days left; today says "ends today"', () => {
  const g = row('google-custom-search', { quote: 'Custom Search JSON API closes on January 1, 2027.' });
  assert.ok(make([NEW_SCHEDULED(g)]).text.includes('> Custom Search JSON API closes on January 1, 2027.'));
  assert.ok(make([NEW_SCHEDULED(g)]).html.includes('<blockquote'));
  assert.ok(!make([NEW_SCHEDULED(g)], { today: '2027-01-02' }).text.includes('days left'));
  assert.ok(make([NEW_SCHEDULED(g)], { today: '2027-01-01' }).text.includes('It ends today (UTC).'));
  assert.ok(make([NEW_SCHEDULED(g)], { today: '2026-12-31' }).text.includes('1 day left'));
});

test('the replacement block: mapped, unverified, none and a recorded replacement', () => {
  const mapped = make([NEW_SCHEDULED(row('proxycurl'))]);
  assert.ok(mapped.text.includes('FoxAPIs has a matching endpoint for this service.'));
  assert.ok(mapped.text.includes('https://scriptsold.com/dead/proxycurl/'));
  assert.ok(mapped.text.includes(`Get a free FoxAPIs key: ${FOXAPIS_KEY_URL}`));
  assert.equal(FOXAPIS_KEY_URL, 'https://foxapis.com/signup?from=scriptsold');
  assert.ok(!/return=/.test(mapped.text), 'no return parameter');

  const un = make([NEW_SCHEDULED(row('alexa-awis'))]);
  assert.ok(un.text.includes('A FoxAPIs replacement is listed but not confirmed (unverified: endpoint not in the published contract).'));
  assert.ok(un.text.includes('https://scriptsold.com/dead/alexa-awis/'));
  assert.ok(!/working|matching endpoint/i.test(un.text));
  assert.ok(!un.text.includes(FOXAPIS_KEY_URL), 'no key link for an unverified replacement');

  const none = make([NEW_SCHEDULED(row('bing-search'))]);
  assert.ok(none.text.includes('No FoxAPIs equivalent is known.'));
  assert.ok(!/foxapis\.com/.test(none.text.replace(/FoxAPIs equivalent/g, '')) && !/foxapis\.com/.test(none.html), 'no FoxAPIs link for none');

  const recorded = make([NEW_SCHEDULED(toServiceRow({ id: 'new-api', name: 'New API', status: 'scheduled', date: '2027-06-30', summary: 's', source: { url: 'https://example.com/n', read_on: '2026-12-01' }, quote: 'The new API ends June 30, 2027.', replacement_url: 'https://example.com/v2', replacement_note: 'v2 is the successor.' }, 'rev', 'now', baseline))]);
  assert.ok(recorded.text.includes('A replacement is recorded for this service: https://example.com/v2 v2 is the successor.'));
  assert.ok(!recorded.text.includes(FOXAPIS_KEY_URL) && !/matching endpoint/.test(recorded.text));
});

test('every starting service renders: no endpoint path, no price, no performance claim, no remote image', () => {
  for (const a of registry.apis) {
    const s = row(a.id);
    const m = make([NEW_SCHEDULED(s)]);
    for (const raw of [m.text, m.html, m.subject]) {
      const out = raw.replace(/https?:\/\/[^\s"<>)]+/g, ' '); // prices and percentages are looked for in the words, not in URLs
      assert.ok(!/api\.foxapis\.com|\/v1\/(enrich|find|get_|brand)/.test(raw), `${a.id}: a FoxAPIs endpoint path`);
      assert.ok(!/similarweb/i.test(raw), `${a.id}: the traffic-data vendor`);
      assert.ok(!/[$€£¥]\s?\d/.test(out), `${a.id}: a price`);
      assert.ok(!/\b(fast|faster|instant|accurate|uptime|identical)\b|\d\s?%/i.test(out), `${a.id}: a performance claim`);
    }
    assert.ok(!/<img|url\(/i.test(m.html), `${a.id}: a remote image`);
  }
});

test('the text and HTML parts carry the same words and the same links', () => {
  const items = [NEW_SCHEDULED(row('proxycurl')), item(row('google-custom-search'), { kind: 'reminder', old: null, new: { days: 30, date: '2027-01-01' } }), NEW_SCHEDULED(row('alexa-awis'))];
  for (const m of [make(items), confirmEmail({ origin: ORIGIN, today: TODAY, services: [row('proxycurl'), row('google-custom-search')], confirmUrl: `${ORIGIN}/confirm#3.${'A'.repeat(43)}`, notMeUrl: unsub }), signinEmail({ origin: ORIGIN, signinUrl: `${ORIGIN}/signin#4.${'B'.repeat(43)}`, discardUrl: `${ORIGIN}/u/x/discard` }), maintainerEmail({ subject: 'Re-check', intro: 'Two sources need a look.', lines: ['a: changed', ['b: ', { href: 'https://example.com/b', label: 'moved' }]] })]) {
    const hw = words(htmlText(m.html));
    for (const w of words(m.text)) assert.ok(hw.has(w), `HTML lacks the word "${w}" of ${m.subject}`);
    for (const w of hw) assert.ok(words(m.text).has(w), `text lacks the word "${w}" of ${m.subject}`);
    for (const l of links(m.text)) assert.ok(hrefs(m.html).has(l) || htmlText(m.html).includes(l), `HTML lacks the link ${l}`);
    for (const h of hrefs(m.html)) assert.ok(m.text.includes(h), `text lacks the link ${h}`);
  }
});

test('hostile text in a service is escaped in HTML, and a subject can never hold a line break', () => {
  const s = row('proxycurl', { name: 'Evil <script>alert(1)</script> "x" & y\r\nBcc: spy@example.com', source_url: 'https://example.com/a?x=1&y="2"' });
  const m = make([NEW_SCHEDULED(s)]);
  assert.ok(!m.html.includes('<script>'));
  assert.ok(m.html.includes('&lt;script&gt;'));
  assert.ok(m.html.includes('href="https://example.com/a?x=1&amp;y=&quot;2&quot;"'));
  assert.ok(!/[\r\n]/.test(m.subject), 'no line break in the subject');
  assert.ok(m.subject.length <= 150);
});

test('several items give one email with a count in the subject and one block per service', () => {
  const m = make([NEW_SCHEDULED(row('proxycurl')), NEW_SCHEDULED(row('bing-search')), NEW_SCHEDULED(row('x-v11-search'))]);
  assert.equal(m.subject, 'Sunset Watch: 3 updates on services you watch');
  assert.equal(alertSubject([1, 2].map(() => NEW_SCHEDULED(row('proxycurl')))), 'Sunset Watch: 2 updates on services you watch');
  assert.equal((m.text.match(/Stop watching this service/g) || []).length, 3);
  assert.ok(m.text.includes('3 updates on services on your watch list.'));
});

test('every email ends with who sent it, why, privacy, the disclaimer and the postal address', () => {
  const all = [
    make([NEW_SCHEDULED(row('proxycurl'))]),
    confirmEmail({ origin: ORIGIN, today: TODAY, services: [row('proxycurl')], confirmUrl: `${ORIGIN}/confirm#1.x`, notMeUrl: unsub }),
    signinEmail({ origin: ORIGIN, signinUrl: `${ORIGIN}/signin#1.x`, discardUrl: `${ORIGIN}/u/1/discard` }),
  ];
  for (const m of all) {
    for (const t of [m.text, htmlText(m.html)]) {
      assert.ok(t.includes(POSTAL_ADDRESS), 'postal address');
      assert.ok(t.includes(DISCLAIMER), 'disclaimer');
      assert.ok(t.includes('hello@scriptsold.com'));
      assert.ok(t.includes('/privacy'));
    }
  }
  assert.ok(all[0].text.includes('Unsubscribe from everything'));
  assert.ok(all[0].text.includes('(one click, no sign-in)'));
});

test('the confirmation email lists each service with its status and dated notice, and says nothing is watched until confirmed', () => {
  const m = confirmEmail({ origin: ORIGIN, today: TODAY, services: [row('proxycurl'), row('google-custom-search')], confirmUrl: `${ORIGIN}/confirm#3.${'A'.repeat(43)}`, notMeUrl: unsub });
  assert.equal(m.subject, 'Confirm your Sunset Watch list');
  assert.ok(m.text.includes('Proxycurl: ended 2025-07-04.'));
  assert.ok(m.text.includes('Google Custom Search JSON API: scheduled, ends 2027-01-01.'));
  assert.ok(m.text.includes('31 days left, counted in UTC.'));
  assert.ok(m.text.includes('Nothing is watched until you confirm.'));
  assert.ok(m.text.includes(`${ORIGIN}/confirm#3.`), 'the token is in the fragment');
  assert.ok(!/confirm\?/.test(m.text), 'not in the query');
  assert.ok(m.text.includes('This was not me:'));
  assert.ok(!m.text.includes('Unsubscribe from everything'), 'the confirmation has a "not me" link, not the footer unsubscribe');
});

test('the sign-in email has the link in the fragment, the 15 minute and single-use words, and a way to cancel', () => {
  const m = signinEmail({ origin: ORIGIN, signinUrl: `${ORIGIN}/signin#4.${'B'.repeat(43)}`, discardUrl: `${ORIGIN}/u/4.x/discard` });
  assert.equal(m.subject, 'Your Sunset Watch sign-in link');
  assert.ok(m.text.includes('works once and expires in 15 minutes'));
  assert.ok(m.text.includes('There is no password.'));
  assert.ok(m.text.includes('cancel this sign-in link'));
});

test('the maintainer email names its subject and says subscribers were not told', () => {
  const m = maintainerEmail({ subject: 'Re-check results', lines: ['Proxycurl: unchanged'] });
  assert.equal(m.subject, 'Sunset Watch: Re-check results');
  assert.ok(m.text.includes('- Proxycurl: unchanged'));
  assert.ok(m.text.includes('Nothing here was sent to subscribers.'));
});
