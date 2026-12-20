// Row 6095: games-final.json (scratch) -> data/aftergame.json. Usage: node scripts/aftergame/build-data.mjs <games-final.json> [today]
import { readFileSync, writeFileSync } from 'node:fs';
const [, , src, todayArg] = process.argv;
const today = todayArg || new Date().toISOString().slice(0, 10);
const https = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : null);
const okUrl = (u) => /^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? u : null;
const cleanWho = (s) => {
  const t = String(s || '').replace(/\([^)]*\)/g, '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
  return t && !/[{}|=\[\]]/.test(t) && t.length <= 90 ? t.replace(/,\s*$/, '') : null;
};
const games = JSON.parse(readFileSync(src, 'utf8'));
const out = [];
for (const g of games) {
  const s = g.shutdown;
  const ref = okUrl(https(g.article));
  if (!ref || !s?.date) continue;
  const future = s.precision === 'year' ? Number(s.date) > Number(today.slice(0, 4)) : s.date > today;
  const thisYear = s.precision === 'year' && s.date === today.slice(0, 4);
  const site = okUrl(https(g.website));
  let domain = null; try { domain = site ? new URL(site).hostname.replace(/^www\./, '') : null; } catch {}
  const rec = {
    slug: g.slug, name: g.name,
    status: future ? 'announced' : thisYear ? 'ending_this_year' : 'shut_down',
    shutdown: { date: s.date, precision: s.precision, source: okUrl(https(s.source)) || ref, source_archive: okUrl(https(s.source_archive || s.archive)) || null,
      confirmed_by: s.verified === 'knowledge_base' ? 'knowledge_base' : s.verified ? 'cited_page' : 'year_category' },
    publisher: cleanWho(g.publisher), developer: cleanWho(g.developer),
    official_site: site, publisher_domain: domain,
    last_snapshot: g.last_snapshot ? { url: okUrl(g.last_snapshot.url), date: `${g.last_snapshot.ts.slice(0, 4)}-${g.last_snapshot.ts.slice(4, 6)}-${g.last_snapshot.ts.slice(6, 8)}` } : null,
    fan_servers: g.fan_servers?.source && okUrl(https(g.fan_servers.source)) ? { source: okUrl(https(g.fan_servers.source)) } : null,
    preservation: g.preservation?.source && okUrl(https(g.preservation.source)) ? { source: okUrl(https(g.preservation.source)) } : null,
    reference: ref,
  };
  if (rec.last_snapshot && !rec.last_snapshot.url) rec.last_snapshot = null;
  out.push(rec);
}
out.sort((a, b) => a.name.localeCompare(b.name));
const doc = { built_on: today, method: 'scripts/aftergame/README.md', games: out };
writeFileSync(new URL('../../data/aftergame.json', import.meta.url), JSON.stringify(doc, null, 1) + '\n');
console.log('games', out.length, 'announced', out.filter((g) => g.status === 'announced').length, 'ending this year', out.filter((g) => g.status === 'ending_this_year').length);
