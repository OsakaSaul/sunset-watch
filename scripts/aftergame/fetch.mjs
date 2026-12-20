import { writeFileSync } from 'node:fs';
const UA = 'aftergame-research/0.1 (https://scriptsold.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(params) {
  for (let i = 0; i < 6; i++) {
    const u = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
    const r = await fetch(u, { headers: { 'User-Agent': UA } });
    const t = await r.text();
    if (r.ok && t.startsWith('{')) { await sleep(1200); return JSON.parse(t); }
    await sleep(5000 * (i + 1));
  }
  throw new Error('api failed ' + JSON.stringify(params));
}
async function members(cat, type) {
  const out = []; let cont = {};
  do {
    const j = await api({ action: 'query', list: 'categorymembers', cmtitle: cat, cmlimit: '500', cmtype: type, ...cont });
    out.push(...j.query.categorymembers); cont = j.continue || null;
  } while (cont);
  return out;
}
const titles = new Map();
const years = await members('Category:Online games by year of shutdown', 'subcat');
for (const y of years) {
  const m = y.title.match(/(\d{4})/); if (!m) continue;
  for (const p of await members(y.title, 'page')) titles.set(p.title, { cat_year: m[1], cat: y.title });
}
for (const c of ['Category:Inactive massively multiplayer online games', 'Category:Inactive multiplayer online games', 'Category:Inactive online games'])
  for (const p of await members(c, 'page')) if (!titles.has(p.title)) titles.set(p.title, { cat_year: null, cat: c });
console.log('titles', titles.size, 'year cats', years.length);
const list = [...titles.keys()]; const pages = {};
for (let i = 0; i < list.length; i += 40) {
  const j = await api({ action: 'query', prop: 'revisions|info', rvprop: 'content|ids', rvslots: 'main', inprop: 'url', redirects: '1', titles: list.slice(i, i + 40).join('|') });
  const red = new Map((j.query.redirects || []).map((r) => [r.to, r.from]));
  for (const p of j.query.pages) {
    if (p.missing) continue;
    const from = red.get(p.title) || p.title;
    pages[p.title] = { ...(titles.get(from) || titles.get(p.title) || {}), title: p.title, url: p.fullurl, revid: p.revisions?.[0]?.revid, text: p.revisions?.[0]?.slots?.main?.content || '' };
  }
  process.stdout.write('.');
}
writeFileSync('pages.json', JSON.stringify(pages));
console.log('\npages', Object.keys(pages).length);
