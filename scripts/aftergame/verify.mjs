import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const games = JSON.parse(readFileSync('games.json', 'utf8'));
const wd = JSON.parse(readFileSync('wd.json', 'utf8')).results.bindings;
const wdByArticle = new Map();
for (const b of wd) if (b.article) wdByArticle.set(decodeURIComponent(b.article.value).replace(/ /g, '_'), b.end.value.slice(0, 10));
const cache = existsSync('verify-cache.json') ? JSON.parse(readFileSync('verify-cache.json', 'utf8')) : {};
const M = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function variants(iso) {
  const [y, m, d] = iso.split('-').map(Number); const mon = M[m - 1], ab = mon.slice(0, 3);
  if (!d) return [new RegExp(`\\b${mon},? ${y}\\b`, 'i'), new RegExp(`\\b${ab}\\.? ${y}\\b`, 'i')];
  return [new RegExp(`\\b${mon} ${d}(?:st|nd|rd|th)?,? ${y}\\b`, 'i'), new RegExp(`\\b${d}(?:st|nd|rd|th)? ${mon},? ${y}\\b`, 'i'),
    new RegExp(`\\b${ab}\\.? ${d}(?:st|nd|rd|th)?,? ${y}\\b`, 'i'), new RegExp(`\\b${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}\\b`),
    // a page dated in its own year often writes the day without the year ("servers close on August 1")
    new RegExp(`\\b${mon} ${d}(?:st|nd|rd|th)?\\b(?!,? \\d{4})`, 'i'), new RegExp(`\\b${d}(?:st|nd|rd|th)? ${mon}\\b(?!,? \\d{4})`, 'i')];
}
const SHUTW = /shut|clos|offline|sunset|end of service|ceas|discontinu|terminat|final day|last day/i;
async function pageText(url) {
  if (cache[url] !== undefined) return cache[url];
  let t = null;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; aftergame-factcheck/0.1; +https://scriptsold.com)' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    if (r.ok && /html|text/.test(r.headers.get('content-type') || '')) t = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').slice(0, 400000);
  } catch {}
  cache[url] = t; return t;
}
function confirms(text, iso) {
  if (!text) return false;
  for (const re of variants(iso)) for (const m of text.matchAll(new RegExp(re.source, re.flags + 'g'))) {
    const win = text.slice(Math.max(0, m.index - 220), m.index + 220);
    if (SHUTW.test(win)) return true;
  }
  return false;
}
let ok = 0, wdOk = 0, down = 0, i = 0;
const todo = games.filter((g) => g.shutdown.precision !== 'year');
async function one(g) {
  const s = g.shutdown; const key = decodeURIComponent(g.article.split('/wiki/')[1] || '');
  const art = 'https://en.wikipedia.org/wiki/' + key;
  if (wdByArticle.get(art) === s.date) { s.verified = 'knowledge_base'; wdOk++; return; }
  let good = false;
  if (s.source !== g.article) good = confirms(await pageText(s.source), s.date) || (s.archive && confirms(await pageText(s.archive), s.date));
  if (good) { s.verified = 'cited_page'; ok++; return; }
  // not confirmed: keep only the year, sourced to the article (the category of the year it shut down)
  s.unconfirmed_date = s.date; s.date = s.date.slice(0, 4); s.precision = 'year'; s.source_unconfirmed = s.source; s.source = g.article; down++;
}
const q = [...todo];
await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { await one(q.shift()); if (++i % 25 === 0) process.stdout.write(i + ' '); } }));
writeFileSync('verify-cache.json', JSON.stringify(cache));
writeFileSync('games-verified.json', JSON.stringify(games, null, 1));
console.log('\nchecked', todo.length, 'cited page confirms', ok, 'knowledge base agrees', wdOk, 'down to year', down);
for (const g of games.filter((g) => /City of Heroes|Sims Online|Star Wars Galaxies|Club Penguin|Toontown|Marvel Heroes|WildStar|Spellbreak|Knockout|Rumbleverse|The Crew$|Concord|Anthem|New World|Matrix Online|Tabula Rasa/.test(g.name)))
  console.log(g.name, '|', g.shutdown.date, '|', g.shutdown.verified || '-', g.shutdown.unconfirmed_date ? '(was ' + g.shutdown.unconfirmed_date + ')' : '');
