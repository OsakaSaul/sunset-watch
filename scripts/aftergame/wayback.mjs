import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const games = JSON.parse(readFileSync('games-verified.json', 'utf8'));
const vc = JSON.parse(readFileSync('verify-cache.json', 'utf8'));
const wc = existsSync('wb-cache.json') ? JSON.parse(readFileSync('wb-cache.json', 'utf8')) : {};
const UA = 'Mozilla/5.0 (compatible; aftergame-factcheck/0.1; +https://scriptsold.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function avail(url, ts) {
  const k = url + '@' + (ts || '');
  if (wc[k] !== undefined) return wc[k];
  let out = null;
  for (let a = 0; a < 3 && out === null; a++) {
    try {
      const r = await fetch('https://archive.org/wayback/available?' + new URLSearchParams({ url, ...(ts ? { timestamp: ts } : {}) }), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (r.status === 429) { await sleep(10000); continue; }
      const j = await r.json(); const s = j?.archived_snapshots?.closest;
      out = s && s.available && String(s.status).startsWith('2') ? { url: s.url.replace(/^http:/, 'https:'), ts: s.timestamp } : false;
    } catch { await sleep(3000); }
  }
  wc[k] = out ?? false; await sleep(700); return wc[k];
}
// re-use verify.mjs rules
const M = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function variants(iso) { const [y, m, d] = iso.split('-').map(Number); const mon = M[m - 1], ab = mon.slice(0, 3);
  if (!d) return [new RegExp(`\\b${mon},? ${y}\\b`, 'i')];
  return [new RegExp(`\\b${mon} ${d}(?:st|nd|rd|th)?,? ${y}\\b`, 'i'), new RegExp(`\\b${d}(?:st|nd|rd|th)? ${mon},? ${y}\\b`, 'i'), new RegExp(`\\b${ab}\\.? ${d}(?:st|nd|rd|th)?,? ${y}\\b`, 'i'),
    new RegExp(`\\b${mon} ${d}(?:st|nd|rd|th)?\\b(?!,? \\d{4})`, 'i'), new RegExp(`\\b${d}(?:st|nd|rd|th)? ${mon}\\b(?!,? \\d{4})`, 'i')]; }
const SHUTW = /shut|clos|offline|sunset|end of service|ceas|discontinu|terminat|final day|last day/i;
const confirms = (t, iso) => !!t && variants(iso).some((re) => [...t.matchAll(new RegExp(re.source, re.flags + 'g'))].some((m) => SHUTW.test(t.slice(Math.max(0, m.index - 220), m.index + 220))));
async function raw(snap) {
  const k = 'RAW ' + snap.url; if (vc[k] !== undefined) return vc[k];
  let t = null;
  try { const u = snap.url.replace(/\/web\/(\d+)\//, '/web/$1id_/'); const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
    if (r.ok) t = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 400000); } catch {}
  vc[k] = t; await sleep(700); return t;
}
let snaps = 0, reconf = 0, n = 0;
const q = [...games];
await Promise.all(Array.from({ length: 3 }, async () => { while (q.length) { const g = q.shift(); n++;
  const s = g.shutdown;
  if (g.website) {
    const before = (s.precision === 'year' ? `${s.date}0101` : s.date.replace(/-/g, '').padEnd(8, '01'));
    const snap = await avail(g.website, before);
    if (snap && snap.ts.slice(0, 8) <= (s.date > '2026-12-21' ? '99999999' : (s.precision === 'year' ? `${s.date}1231` : s.date.replace(/-/g, '').padEnd(8, '31')))) { g.last_snapshot = snap; snaps++; }
  }
  if (s.unconfirmed_date && s.source_unconfirmed && !/wikipedia\.org/.test(s.source_unconfirmed)) {
    const snap = await avail(s.source_unconfirmed, null);
    if (snap && confirms(await raw(snap), s.unconfirmed_date)) {
      s.date = s.unconfirmed_date; s.precision = s.date.length === 10 ? 'day' : 'month'; s.source = s.source_unconfirmed; s.source_archive = snap.url; s.verified = 'cited_page_archived';
      delete s.unconfirmed_date; delete s.source_unconfirmed; reconf++;
    }
  }
  if (n % 25 === 0) { process.stdout.write(n + ' '); writeFileSync('wb-cache.json', JSON.stringify(wc)); }
} }));
writeFileSync('wb-cache.json', JSON.stringify(wc)); writeFileSync('verify-cache.json', JSON.stringify(vc));
writeFileSync('games-final.json', JSON.stringify(games, null, 1));
console.log('\nsnapshots', snaps, 'dates re-confirmed from archived copies', reconf, 'exact dates now', games.filter((g) => g.shutdown.precision !== 'year').length);
