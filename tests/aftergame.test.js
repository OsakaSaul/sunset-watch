// Row 6095: Aftergame (scriptsold.com/aftergame): the data rules, the pages, and the game watch on Projects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { loadAftergame, factsOf, hasPage, MIN_FACTS, aftergameAssets, statusWords } from '../scripts/aftergame-page.mjs';
import { publisherPage, signCountsFor, gameSitesOf } from '../src/lib/aftergame.js';
import { GAME_NEXT } from '../src/api/links.js';
import { checkProject } from '../src/lib/project-check.js';
import { syncSites } from '../src/jobs/vendor-pages.js';
import { makeTestCtx } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const doc = loadAftergame();

test('aftergame data: at least 150 games, every fact sourced over https, statuses and dates well formed', () => {
  assert.ok(doc.games.length >= 150, `${doc.games.length} games`);
  const slugs = new Set();
  for (const g of doc.games) {
    assert.ok(!slugs.has(g.slug), `duplicate slug ${g.slug}`);
    slugs.add(g.slug);
    assert.match(g.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(['shut_down', 'announced', 'ending_this_year'].includes(g.status), g.slug);
    assert.match(g.shutdown.date, g.shutdown.precision === 'day' ? /^\d{4}-\d{2}-\d{2}$/ : g.shutdown.precision === 'month' ? /^\d{4}-\d{2}$/ : /^\d{4}$/);
    assert.ok(['cited_page', 'knowledge_base', 'year_category'].includes(g.shutdown.confirmed_by));
    // an exact day or month is shown only when it was confirmed; otherwise only the year
    if (g.shutdown.precision !== 'year') assert.notEqual(g.shutdown.confirmed_by, 'year_category', g.slug);
    assert.match(g.reference, /^https:\/\//);
    for (const f of factsOf(g)) assert.match(f.url, /^https:\/\/[^\s"'<>]+$/, `${g.slug} ${f.key}`);
  }
});

test('aftergame pages: only games with at least 3 sourced facts get a page; no vendor or model names in the copy', () => {
  const a = aftergameAssets(doc);
  const pages = Object.keys(a).filter((k) => /^aftergame\/[a-z0-9-]+\.html$/.test(k));
  assert.equal(pages.length, doc.games.filter(hasPage).length);
  assert.ok(pages.length >= 1);
  for (const g of doc.games) if (hasPage(g)) assert.ok(factsOf(g).length >= MIN_FACTS);
  const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  for (const k of ['aftergame.html', ...pages]) {
    const t = text(a[k]);
    assert.doesNotMatch(t, /wikipedia|wikidata|wayback|internet archive|archive\.org|openai|anthropic|claude|gpt|gemini/i, k);
    assert.doesNotMatch(a[k], /<script>|style="/, `${k}: inline script or style breaks the content policy`);
  }
  // every game page names its share card on our own domain, and the card exists
  for (const k of pages) {
    const slug = k.slice(10, -5);
    assert.match(a[k], new RegExp(`og:image" content="https://scriptsold\\.com/aftergame/og/${slug}\\.png"`));
    assert.ok(existsSync(`public/aftergame/og/${slug}.png`), `card for ${slug}`);
  }
  assert.ok(existsSync('public/aftergame/og/aftergame.png'));
  // a closed game offers no watch; a game still running does
  for (const g of doc.games.filter((x) => x.status !== 'announced' && hasPage(x))) assert.doesNotMatch(a[`aftergame/${g.slug}.html`], /watch_game=/, g.slug);
  // "Closing soon" holds only games with an announced date still ahead
  const soon = (a['aftergame.html'].split('id="soon"')[1] || '').split('</ul>')[0];
  for (const g of doc.games.filter((x) => x.status !== 'announced')) assert.ok(!soon.includes(`>${g.name.replace(/&/g, '&amp;')}<`), `${g.slug} is not closing soon`);
  const open = doc.games.find((g) => g.status === 'announced' && hasPage(g));
  if (open) assert.match(a[`aftergame/${open.slug}.html`], new RegExp(`/projects/\\?watch_game=${open.slug}`));
  assert.match(statusWords({ status: 'shut_down', shutdown: { date: '2012-11-30', precision: 'day' } }).line, /Servers closed on 30 November 2012/);
  assert.match(statusWords({ status: 'shut_down', shutdown: { date: '2012', precision: 'year' } }).line, /Servers closed in 2012/);
});

test('aftergame seed migration holds every game', () => {
  const sql = readFileSync('migrations/0015_aftergame-seed.sql', 'utf8');
  const n = (sql.match(/^\('/gm) || []).length;
  assert.equal(n, doc.games.length);
});

test('aftergame helpers: publisher page, the sign rule, the sign-in intent', () => {
  assert.deepEqual(publisherPage('Publisher.com/news/'), { domain: 'publisher.com', page: 'https://publisher.com/news/' });
  assert.deepEqual(publisherPage('https://www.publisher.com'), { domain: 'publisher.com', page: null });
  assert.equal(publisherPage('not a site'), null);
  const sign = { text: 'Changelog mentions shutting down on 2027-03-01', snippet: 'Star Quest Online will end its online service on March 1, 2027.' };
  assert.equal(signCountsFor(sign, 'Star Quest Online', false), true);
  assert.equal(signCountsFor(sign, 'Other Game', false), false);
  assert.equal(signCountsFor(sign, 'Other Game', true), true);   // the visitor's own news page counts by itself
  assert.equal(signCountsFor({ text: 'Price page mentions a price increase', snippet: 'Prices go up' }, 'Star Quest Online', true), false);
  assert.ok(GAME_NEXT.test('game:new-world'));
  assert.ok(GAME_NEXT.test('game:star-quest@publisher.com/news'));
  assert.ok(!GAME_NEXT.test('game:https://evil.example/x'));
  assert.deepEqual(gameSitesOf([{ kind: 'game', name: 'Star Quest', target: 'publisher.com~star-quest', inputs_json: '{"page":"https://publisher.com/news"}' }, { kind: 'game', name: 'X', target: 'new-world', inputs_json: '{}' }]), [{ domain: 'publisher.com', name: 'Star Quest', page: 'https://publisher.com/news' }]);
});

async function signedIn(t, email, next) {
  const r = await handle(t.ctx, new Request(`${SITE}/projects/api/signin`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ email, next }) }));
  assert.equal(r.status, 202);
  await t.flush();
  const text = t.ses.last().body.Content.Simple.Body.Text.Data;
  const token = (/#confirm=(\d+\.[A-Za-z0-9_-]{43})/.exec(text) || [])[1];
  const c = await handle(t.ctx, new Request(`${SITE}/projects/api/confirm`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ token }) }));
  return { text, cookie: c.headers.get('set-cookie').split(';')[0] };
}
const addGame = (t, cookie, body) => handle(t.ctx, new Request(`${SITE}/projects/api/projects`, { method: 'POST', headers: { origin: SITE, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'game', watch: true, ...body }) }));

test('aftergame watch: a listed game keeps the intent through sign-up and is checked from our record', async () => {
  const t = await makeTestCtx();
  const g = doc.games.find((x) => x.status === 'shut_down');
  const { text, cookie } = await signedIn(t, 'player@example.com', `game:${g.slug}`);
  assert.match(text, new RegExp(`/projects/\\?watch_game=${g.slug}#confirm=`));
  const add = await addGame(t, cookie, { target: g.slug });
  assert.equal(add.status, 201);
  const p = (await add.json()).project;
  assert.deepEqual([p.kind, p.name, p.watched], ['game', g.name, true]);
  const item = JSON.parse(t.db.rows('SELECT result_json FROM projects')[0].result_json).items[0];
  assert.deepEqual([item.key, item.status, item.date], [`game:${g.slug}`, 'ended', g.shutdown.date]);
  assert.equal((await addGame(t, cookie, { target: 'no-such-game-here' })).status, 400);
});

test('aftergame watch: a game we do not list is watched through its publisher page and flips on a shutdown notice', async () => {
  const t = await makeTestCtx();
  const { text, cookie } = await signedIn(t, 'fan@example.com', 'game:star-quest@publisher.example/news');
  assert.match(text, /watch_game_name=Star%20Quest&watch_game_site=publisher\.example%2Fnews#confirm=/);
  const add = await addGame(t, cookie, { name: 'Star Quest', site: 'publisher.example/news' });
  assert.equal(add.status, 201);
  const row = t.db.rows('SELECT * FROM projects')[0];
  assert.equal(row.target, 'publisher.example~star-quest');
  assert.equal(JSON.parse(row.result_json).items[0].status, 'ok');
  // the weekly page watch picks the site and the visitor's news page up
  const s = await syncSites(t.ctx);
  assert.equal(s.games, 1);
  assert.deepEqual(t.db.rows("SELECT domain, kind, url, found_via FROM vendor_pages WHERE found_via = 'game watch'"), [{ domain: 'publisher.example', kind: 'changelog', url: 'https://publisher.example/news', found_via: 'game watch' }]);
  assert.equal(t.db.rows("SELECT source FROM vendor_sites WHERE domain = 'publisher.example'")[0].source, 'aftergame');
  // a meaningful change on that page about ending the service -> scheduled
  await t.ctx.db.prepare("INSERT INTO vendor_page_changes (page_id, domain, kind, url, created_at, added_json, removed_json, added_count, removed_count, meaningful, sign_text, sign_date, snippet) VALUES (1, 'publisher.example', 'changelog', 'https://publisher.example/news', ?, '[]', '[]', 1, 0, 1, 'Changelog mentions shutting down on 2027-03-01', '2027-03-01', 'Star Quest will end its online service and shut down its servers on March 1, 2027.')").bind(new Date(t.ctx.now()).toISOString()).run();
  const r = await checkProject(t.ctx, row, null);
  assert.deepEqual([r.result.items[0].status, r.result.items[0].date], ['scheduled', '2027-03-01']);
});
