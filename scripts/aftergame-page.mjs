// Row 6095: Aftergame, scriptsold.com/aftergame. Where did this online game go: its status (shut down, shutdown
// announced), the date, who published it, the last archived copy of its site before it closed, and fan-run or preserved
// servers where a source says so. Every fact links to its source; what we do not know stays "Not known".
// Reads data/aftergame.json (built by scripts/aftergame/, see its README) and writes:
//   public/aftergame.html                  the hub: search, announced shutdowns, the full list, "watch a game"
//   public/aftergame/<slug>.html           one page per game with at least MIN_FACTS sourced facts
//   public/aftergame/games.json            the search index the hub's script reads
//   public/aftergame/sitemap.xml           the hub and the game pages
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SITE = 'https://scriptsold.com';
export const BASE = '/aftergame';
export const MIN_FACTS = 3;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safe = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : null);

export function loadAftergame() {
  return JSON.parse(readFileSync(join(root, 'data', 'aftergame.json'), 'utf8'));
}

// "30 November 2012", "November 2012" or "2012", with the word that fits it ("on", "in").
export function dateWords(s) {
  const [y, m, d] = String(s.date).split('-');
  if (s.precision === 'day' && d) return { on: 'on', text: `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}` };
  if (s.precision !== 'year' && m) return { on: 'in', text: `${MONTHS[Number(m) - 1]} ${y}` };
  return { on: 'in', text: y };
}

export function statusWords(g) {
  const d = dateWords(g.shutdown);
  if (g.status === 'announced') return { label: 'Shutdown announced', line: `Servers close ${d.on} ${d.text}`, cls: 'announced' };
  // Only the year is confirmed and it is this year: it may have closed already, so it is never called "closing soon".
  if (g.status === 'ending_this_year') return { label: 'Closed or closing this year', line: `Service ended or ends in ${d.text} (the exact day is not confirmed)`, cls: 'down' };
  return { label: 'Shut down', line: `Servers closed ${d.on} ${d.text}`, cls: 'down' };
}

// The sourced facts of one game, each { key, label, html, url, tip }. The shutdown always counts; the rest only when held.
export function factsOf(g) {
  const out = [];
  const s = g.shutdown;
  const d = dateWords(s);
  const own = s.source !== g.reference;
  const how = s.confirmed_by === 'year_category' ? 'Only the year is confirmed; the reference article lists it under games shut down that year.'
    : s.confirmed_by === 'knowledge_base' ? 'The date matches the open knowledge base record for this game.'
    : 'The date was checked against the page it comes from.';
  out.push({ key: 'shutdown', label: g.status === 'shut_down' ? 'Servers closed' : 'Servers close', html: esc(d.text), url: s.source, link: own ? 'Notice or report' : 'Reference article', tip: how, extra: s.source_archive ? { url: s.source_archive, link: 'Archived copy of that page' } : null });
  if (g.publisher) out.push({ key: 'publisher', label: 'Publisher', html: esc(g.publisher), url: g.reference, link: 'Reference article', tip: 'Who published the game, from the reference article' });
  if (g.developer && g.developer !== g.publisher) out.push({ key: 'developer', label: 'Developer', html: esc(g.developer), url: g.reference, link: 'Reference article', tip: 'Who made the game, from the reference article' });
  if (g.last_snapshot) out.push({ key: 'snapshot', label: 'Last archived copy of its site before closing', html: `${esc(dateWords({ date: g.last_snapshot.date, precision: 'day' }).text)}${g.publisher_domain ? ` (${esc(g.publisher_domain)})` : ''}`, url: g.last_snapshot.url, link: 'Open the archived copy', tip: 'The official site as a public web archive saved it, the last time before the servers closed' });
  if (g.fan_servers) out.push({ key: 'fan', label: 'Fan-run servers', html: 'Reported', url: g.fan_servers.source, link: 'Source', tip: 'A cited source says fans run or ran their own servers. We have not checked whether they are online today.' });
  if (g.preservation) out.push({ key: 'preservation', label: 'Preservation', html: 'Reported', url: g.preservation.source, link: 'Source', tip: 'A cited source says the game, its client or its server files were preserved' });
  return out.filter((f) => safe(f.url));
}
export const hasPage = (g) => factsOf(g).length >= MIN_FACTS;

const head = ({ title, desc, url, image, noindex = false }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">${noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(image)}">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/aftergame/aftergame.css">
</head>
<body class="aftergame">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
<nav aria-label="Main"><ul><li><a href="/aftergame" title="Search every online game we hold a shutdown record for">Aftergame</a></li><li><a href="/projects/" title="Your saved projects and watches, checked every day">Projects</a></li></ul></nav></div></header>
<main id="main-content">`;
const foot = (script) => `</main>
<footer class="ag-foot"><p>Aftergame by <a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a>. Every fact links to its source; what we could not confirm is shown as "Not known". Spotted a mistake? <a href="mailto:hello@scriptsold.com?subject=Aftergame%20correction" title="Write to us about a wrong or missing fact">Tell us</a>. <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a>.</p></footer>
${script ? `<script type="module" src="${script}"></script>\n` : ''}</body>
</html>
`;

const watchHref = (g) => `/projects/?watch_game=${encodeURIComponent(g.slug)}`;

export function gamePage(g) {
  const st = statusWords(g);
  const facts = factsOf(g);
  const rows = facts.map((f) => `<tr><th scope="row" title="${esc(f.tip)}">${esc(f.label)}</th><td>${f.html}</td><td><a href="${esc(f.url)}" rel="noopener nofollow" title="${esc(f.tip)}">${esc(f.link)}</a>${f.extra && safe(f.extra.url) ? ` · <a href="${esc(f.extra.url)}" rel="noopener nofollow" title="A saved copy of the page the date comes from">${esc(f.extra.link)}</a>` : ''}</td></tr>`).join('\n');
  const unknown = [!g.publisher && 'publisher', !g.last_snapshot && 'last archived copy of its site', !g.fan_servers && 'fan-run servers', !g.preservation && 'preservation'].filter(Boolean);
  const open = g.status === 'announced';
  const watch = open
    ? `<p class="actions"><a class="btn" href="${esc(watchHref(g))}" title="Save a watch on your Scriptsold account: one email when the closing date is near or changes">Warn me before the servers close</a></p><p class="muted small">Free. You get one email when the closing date is near or changes. Nothing else.</p>`
    : `<p class="muted">These servers are already closed. <a href="${BASE}#watch" title="Watch a game that is still running, in case its publisher announces a shutdown">Watch a game that is still running</a>.</p>`;
  return `${head({ title: `${g.name}: ${st.label.toLowerCase()} ${dateWords(g.shutdown).on} ${dateWords(g.shutdown).text} | Aftergame`, desc: `${st.line}. ${g.publisher ? `Published by ${g.publisher}. ` : ''}Every fact on this page links to its source.`, url: `${SITE}${BASE}/${g.slug}`, image: `${SITE}${BASE}/og/${g.slug}.png` })}
<p class="crumbs"><a href="${BASE}" title="Back to the Aftergame search">Aftergame</a> › ${esc(g.name)}</p>
<section class="stone ${st.cls}" aria-label="Status">
<p class="eyebrow">${esc(st.label)}</p>
<h1>${esc(g.name)}</h1>
<p class="when">${esc(st.line)}</p>
</section>
${watch}
<h2 title="Each line links to the page it comes from">What we know</h2>
<table class="facts"><thead><tr><th scope="col">Fact</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
<tbody>
${rows}
</tbody></table>
${unknown.length ? `<p class="muted small" title="We list a fact only with a source. These have none yet.">Not known: ${esc(unknown.join(', '))}.</p>` : ''}
<p class="small"><a href="${esc(g.reference)}" rel="noopener nofollow" title="The article this record starts from">Reference article</a> · <a href="${BASE}" title="Search another game">Search another game</a></p>
${foot(null)}`;
}

export function hubPage(doc) {
  const games = doc.games;
  const pages = games.filter(hasPage);
  const soon = games.filter((g) => g.status === 'announced').sort((a, b) => String(a.shutdown.date).localeCompare(String(b.shutdown.date)));
  const byYear = new Map();
  for (const g of games.filter((x) => x.status !== 'announced')) { const y = String(g.shutdown.date).slice(0, 4); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(g); }
  const years = [...byYear.keys()].sort().reverse();
  const item = (g) => { const st = statusWords(g); return `<li>${hasPage(g) ? `<a href="${BASE}/${esc(g.slug)}" title="${esc(g.name)}: every fact we hold, with sources">${esc(g.name)}</a>` : `${esc(g.name)} <a class="small" href="${esc(g.shutdown.source)}" rel="noopener nofollow" title="The source for this shutdown">source</a>`} <span class="muted small">${esc(st.line)}</span></li>`; };
  // Row 6138: inside a year the year is not repeated on every line. A line shows its day or month only when one is
  // known; games with an exact date and their own page come first; one note says how many have only the year.
  const when = (g) => { const d = dateWords(g.shutdown); return g.shutdown.precision === 'year' ? '' : ` <span class="muted small">${esc(d.text.replace(/ \d{4}$/, ''))}</span>`; };
  const yItem = (g) => `<li>${hasPage(g) ? `<a href="${BASE}/${esc(g.slug)}" title="${esc(g.name)}: every fact we hold, with sources">${esc(g.name)}</a>` : `${esc(g.name)} <a class="small" href="${esc(g.shutdown.source)}" rel="noopener nofollow" title="The source for this shutdown">source</a>`}${when(g)}</li>`;
  const rank = (g) => (g.shutdown.precision === 'year' ? 2 : 0) + (hasPage(g) ? 0 : 1);
  const yearBlocks = years.map((y) => {
    const list = [...byYear.get(y)].sort((a, b) => rank(a) - rank(b) || String(b.shutdown.date).localeCompare(String(a.shutdown.date)) || a.name.localeCompare(b.name));
    const yearOnly = list.filter((g) => g.shutdown.precision === 'year').length;
    const thisYear = y === String(doc.built_on).slice(0, 4);
    return `<details><summary title="Show the ${list.length} games whose servers closed in ${y}${thisYear ? ' or close before the year ends' : ''}">${y} <span class="muted small">(${list.length})</span></summary>${yearOnly ? `<p class="muted small">${yearOnly === list.length ? 'For these' : `For the ${yearOnly} without a date`}, only the year is confirmed${thisYear ? ', so some may still be running until the year ends' : ''}.</p>` : ''}<ul class="list">${list.map(yItem).join('')}</ul></details>`;
  }).join('\n');
  // Row 6138: a chart of shutdowns per year from the same records (no art; drawn from the counts).
  const span = years.slice(0, 16).reverse();
  const maxN = Math.max(1, ...span.map((y) => byYear.get(y).length));
  const bw = Math.floor(600 / Math.max(1, span.length));
  const bars = span.map((y, i) => { const n = byYear.get(y).length; const h = Math.round((n / maxN) * 110); const x = 20 + i * bw; return `<g><title>${y}: ${n} shutdown${n === 1 ? '' : 's'}</title><rect x="${x + 3}" y="${130 - h}" width="${bw - 6}" height="${h}" rx="3" fill="#c0392b"/><text x="${x + bw / 2}" y="${126 - h}" font-size="11" text-anchor="middle" fill="#5b6475">${n}</text><text x="${x + bw / 2}" y="146" font-size="11" text-anchor="middle" fill="#5b6475">${String(y).slice(2)}</text></g>`; }).join('');
  const chart = span.length > 2 ? `<figure class="ag-chart"><svg viewBox="0 0 640 152" role="img" aria-labelledby="ag-ct"><title id="ag-ct">Online games and worlds whose servers closed, per year, ${span[0]} to ${span[span.length - 1]}</title><line x1="20" y1="130" x2="620" y2="130" stroke="#9aa3b5"/>${bars}</svg><figcaption class="muted small">Servers closed per year, ${span[0]} to ${span[span.length - 1]}, from the records below.${soon.length ? ` ${soon.length} more have a closing date announced.` : ''}</figcaption></figure>` : '';
  const exact = games.filter((g) => g.shutdown.precision !== 'year').length;
  // Row 6117: the hub alone loads /scan/ph.js (launch-week PostHog funnel); public/_headers /aftergame allows its hosts.
  const html = `${head({ title: 'Aftergame: where did this online game go? | Scriptsold', desc: `Search ${games.length} online games and worlds whose servers closed or are about to: the date, the notice, the last archived copy of the site and any fan-run servers, each with its source. Watch a game to get warned before its servers close.`, url: `${SITE}${BASE}`, image: `${SITE}${BASE}/og/aftergame.png` })}
<section class="hero">
<p class="eyebrow">Aftergame</p>
<h1>Where did this online game go?</h1>
<p class="lead">Type an online game or virtual world. See whether its servers closed, when, who said so, the last archived copy of its site and whether fans keep it running. Every fact links to its source.</p>
<form id="ag-form" class="search" data-ph-box="aftergame" role="search" action="${BASE}" method="get">
<label class="field-label" for="ag-q">Game or virtual world</label>
<input id="ag-q" name="q" type="search" autocomplete="off" maxlength="120" placeholder="City of Heroes" title="Type the name of an online game or virtual world" aria-describedby="ag-hint">
<button class="btn" type="submit" title="Search the games we hold a shutdown record for">Search</button>
<p id="ag-hint" class="muted small">${games.length} games and worlds with a confirmed or announced shutdown.</p>
</form>
<div id="ag-results" role="status" aria-live="polite"></div>
</section>
${soon.length ? `<h2 id="soon" title="Games whose publisher has announced the end of online service">Closing soon</h2>
<ul class="list soon">${soon.map(item).join('')}</ul>` : ''}
<h2 id="watch" title="For a game that is still running">Warn me before a game's servers close</h2>
<p>Pick a game that is still running and give us its publisher's website or news page. We read that page once a week and email you if it announces the end of online service. Free, on your Scriptsold account.</p>
<form id="ag-watch" class="watch" action="/projects/" method="get">
<label class="field-label" for="ag-wname">Game</label>
<input id="ag-wname" name="watch_game_name" maxlength="80" required placeholder="Your favourite online game" title="The game you want to be warned about">
<label class="field-label" for="ag-wsite">Publisher's website or news page</label>
<input id="ag-wsite" name="watch_game_site" maxlength="200" required placeholder="publisher.com/news" title="Where the publisher posts its announcements. Its news page works best">
<button class="btn" type="submit" title="Continue to your Scriptsold account to save this watch">Warn me</button>
<p class="muted small">You see the watch before you sign in; signing in keeps it. One email per announcement, nothing else.</p>
</form>
<h2 id="all" title="Every game we hold, by the year its servers closed">Every shutdown we hold, by year</h2>
${chart}
${yearBlocks}
<h2 id="how" title="How this list was made">How we know</h2>
<ul class="small method">
<li>We started from the reference articles listed under online games shut down in each year, ${games.length} games and worlds in all.</li>
<li>An exact date is shown only when the page it comes from says it near words about the shutdown, or when an open knowledge base holds the same date: ${exact} games. For the rest we show only the year.</li>
<li>Fan-run servers and preservation are shown only where a cited source says so. Their absence here means we found no source, not that none exist.</li>
<li>${pages.length} games have their own page: those with at least ${MIN_FACTS} sourced facts.</li>
</ul>
${foot('/aftergame/aftergame.js')}`;
  return html.replace('</head>', '<script src="/scan/ph.js" defer></script>\n</head>');
}

export function searchIndex(doc) {
  return doc.games.map((g) => { const st = statusWords(g); return { s: g.slug, n: g.name, st: g.status, l: st.line, p: g.publisher || null, page: hasPage(g), src: g.shutdown.source }; });
}

export function sitemap(doc) {
  const urls = [`${SITE}${BASE}`, ...doc.games.filter(hasPage).map((g) => `${SITE}${BASE}/${g.slug}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(u)}</loc><lastmod>${esc(doc.built_on)}</lastmod></url>`).join('\n')}\n</urlset>\n`;
}

export function aftergameAssets(doc = loadAftergame()) {
  const out = { 'aftergame.html': hubPage(doc), 'aftergame/games.json': JSON.stringify(searchIndex(doc)), 'aftergame/sitemap.xml': sitemap(doc) };
  for (const g of doc.games.filter(hasPage)) out[`aftergame/${g.slug}.html`] = gamePage(g);
  return out;
}
