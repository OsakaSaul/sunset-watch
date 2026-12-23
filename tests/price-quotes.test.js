// Row 6596: dated prices for the other options in the website report (suite plan item 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_QUOTES, FRESH_DAYS, quoteFrom, priceQuotes, withPrices } from '../src/lib/price-quotes.js';
import { gzipText } from '../src/lib/vendor-pages.js';
import { buildReport } from '../public/scan/report-model.js';
import { makeTestCtx } from './helpers/ctx.js';

// Short pieces of the real pricing texts our reader stored on 2026-12-21 and 22 (line breaks as stored).
const FILLOUT = 'Start free and upgrade based on your needs.\nFree\n$0 / month\nFree forever\nStarter\n$15 / month\nPro\n$40 / month';
const PLAUSIBLE = 'Starter\n$9 /month\nGrowth\n$14 /month';
const CALENDLY = 'Free\nAlways free\nStandard\nAdd Notetaker\n$10\n/seat/mo Seats are required for users';

test('a quote holds only while its own phrase is on the page; white space does not matter', () => {
  assert.deepEqual(quoteFrom('fillout.com', FILLOUT), { free: 'free plan', paid: 'paid from $15 a month', text: 'free plan; paid from $15 a month' });
  assert.equal(quoteFrom('calendly.com', CALENDLY).text, 'free plan; paid from $10 a seat a month', 'the amount and its unit on separate lines');
  assert.equal(quoteFrom('plausible.io', PLAUSIBLE).text, 'from $9 a month');
  // the vendor changed its price: the phrase is gone, so nothing is quoted (never an old price shown as current)
  assert.equal(quoteFrom('plausible.io', PLAUSIBLE.replace('$9', '$12')), null);
  // half still holds: only that half is said
  assert.deepEqual(quoteFrom('fillout.com', FILLOUT.replace('$15', '$19')), { free: 'free plan', paid: null, text: 'free plan' });
  assert.equal(quoteFrom('unknown.example', FILLOUT), null, 'only domains we quote');
  assert.equal(quoteFrom('fillout.com', ''), null);
});

test('every quote names a free plan or a paid price, never a price of ours', () => {
  for (const [d, qd] of Object.entries(PRICE_QUOTES)) {
    assert.ok(qd.free || qd.paid, d);
    for (const x of [qd.free, qd.paid].filter(Boolean)) { assert.ok(x.needle.length >= 6, `${d}: a phrase, not a bare amount`); assert.ok(x.say.length > 3); }
    assert.ok(!/scriptsold|foxchat|foxapis|foxplug|mentionfox/.test(d), `${d}: our own products link only`);
  }
});

async function withPage(t, domain, text, { status = 'baseline', ago = 1 } = {}) {
  const at = new Date(t.clock.now() - ago * 86400000).toISOString();
  await t.db.prepare("INSERT INTO vendor_pages (domain, url, kind, found_via, added_at, checked_at, status, text_gz) VALUES (?, ?, 'pricing', 'home page link', ?, ?, ?, ?)")
    .bind(domain, `https://${domain}/pricing`, at, at, status, text ? await gzipText(text) : null).run();
  return at.slice(0, 10);
}

test('prices come from the latest stored reading, dated; a stale, skipped or missing page is not quoted', async () => {
  const t = await makeTestCtx();
  const day = await withPage(t, 'fillout.com', FILLOUT);
  await withPage(t, 'plausible.io', PLAUSIBLE, { ago: FRESH_DAYS + 1 });
  await withPage(t, 'calendly.com', CALENDLY, { status: 'skipped_needs_js' });
  const m = await priceQuotes(t.ctx, ['fillout.com', 'plausible.io', 'calendly.com', 'tally.so', 'nobody.example']);
  assert.deepEqual([...m.keys()], ['fillout.com']);
  assert.deepEqual(m.get('fillout.com'), { free: 'free plan', paid: 'paid from $15 a month', text: 'free plan; paid from $15 a month', read_on: day, page: 'https://fillout.com/pricing' });
  t.db.resetStats();
  await priceQuotes(t.ctx, ['nobody.example', 'getfoxchat.com']);
  assert.equal(t.db.stats.queries, 0, 'no query when no domain is quoted');
});

test('the report shows each option\'s price with its date, and says which ones have a free plan', async () => {
  const t = await makeTestCtx();
  const day = await withPage(t, 'fillout.com', FILLOUT);
  await withPage(t, 'tally.so', 'Tally gives you unlimited forms and submissions, completely free, as long as you stay within our fair usage');
  const tools = [
    { id: 'typeform', name: 'Typeform', cat: 'forms', dom: 'typeform.com', flags: [], alternatives: [{ name: 'Tally', url: 'https://tally.so/pricing' }, { name: 'Fillout', url: 'https://www.fillout.com/pricing' }] },
    { id: 'intercom', name: 'Intercom', cat: 'chat', dom: 'intercom.com', flags: [], alternatives: [{ name: 'GetFoxChat', url: 'https://getfoxchat.com/pricing', recommended: true }] },
  ];
  const priced = await withPrices(t.ctx, tools);
  assert.equal(priced[0].alternatives[1].price.text, 'free plan; paid from $15 a month');
  assert.equal(priced[1].alternatives[0].price, undefined, 'our own product is never quoted');
  const r = buildReport({ domain: 'shop.example', findings: [], plugins: [] }, null, { read: true, items: [], tools: priced });
  const item = r.sections.find((s) => s.id === 'better').items.find((i) => i.title.startsWith('Typeform'));
  assert.equal(item.title, 'Typeform (forms): Tally and Fillout have a free plan');
  assert.equal(item.links[1].note, `free plan; paid from $15 a month, as its pricing page showed it on ${day}`);
  assert.match(item.fix, /price their own pricing page shows/);
  const chat = r.sections.find((s) => s.id === 'better').items.find((i) => i.title.startsWith('Intercom'));
  assert.equal(chat.links[0].note, undefined);
  assert.equal(chat.title, 'Intercom (chat): other options to compare', 'unchanged without a price');
});

test('a failed price lookup never fails the report', async () => {
  const ctx = { now: () => Date.now(), db: { prepare() { throw new Error('d1 down'); } } };
  const tools = [{ name: 'Typeform', dom: 'typeform.com', alternatives: [{ name: 'Tally', url: 'https://tally.so/pricing' }] }];
  assert.deepEqual(await withPrices(ctx, tools), tools);
});
