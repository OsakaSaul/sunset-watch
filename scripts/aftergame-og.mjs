// Row 6095: the Aftergame share cards (1200x630 PNG), tombstone style, our own design: one for the hub and one per game
// page, served from scriptsold.com/aftergame/og/<slug>.png. Re-run after the data or the design changes:
// node scripts/aftergame-og.mjs (needs sharp in node_modules; the PNGs are committed, so the build never needs it).
// Only cards that are missing or whose text changed are written (the text is kept in data/aftergame-og-cards.json).
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs';
import { loadAftergame, hasPage, dateWords } from './aftergame-page.mjs';

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
// Split a name into at most three lines of about `width` characters.
function lines(name, width) {
  const out = [''];
  for (const w of String(name).split(/\s+/)) {
    const cur = out[out.length - 1];
    if (cur && (cur + ' ' + w).length > width) out.push(w); else out[out.length - 1] = cur ? `${cur} ${w}` : w;
  }
  if (out.length > 3) { out.length = 3; out[2] = out[2].replace(/\s*\S*$/, '') + '…'; }
  return out;
}
export function cardSvg({ top, name, when, foot }) {
  const size = name.length > 34 ? 50 : name.length > 20 ? 60 : 74;
  const ls = lines(name, size >= 74 ? 16 : size >= 60 ? 21 : 26);
  const y0 = 300 - ((ls.length - 1) * size * 0.55);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0d18"/><stop offset="1" stop-color="#1b1530"/></linearGradient>
<linearGradient id="st" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4157"/><stop offset="1" stop-color="#232838"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#sky)"/>
<circle cx="1040" cy="110" r="46" fill="#fde68a" opacity="0.9"/><circle cx="1058" cy="98" r="44" fill="#0e1020"/>
<g fill="#cbd5e1" opacity="0.6"><circle cx="120" cy="80" r="2"/><circle cx="260" cy="140" r="1.6"/><circle cx="940" cy="210" r="1.8"/><circle cx="1120" cy="260" r="1.4"/><circle cx="60" cy="300" r="1.5"/></g>
<rect x="0" y="560" width="1200" height="70" fill="#141826"/>
<path d="M330 575 L330 190 Q330 60 600 60 Q870 60 870 190 L870 575 Z" fill="url(#st)" stroke="#4b5574" stroke-width="4"/>
<text x="600" y="150" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34" letter-spacing="10" fill="#fcd34d">${x(top)}</text>
${ls.map((l, i) => `<text x="600" y="${Math.round(y0 + i * size * 1.1)}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${size}" font-weight="700" fill="#f8fafc">${x(l)}</text>`).join('\n')}
<text x="600" y="${Math.round(y0 + ls.length * size * 1.1 + 30)}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="30" font-style="italic" fill="#e2e8f0">${x(when)}</text>
<text x="600" y="540" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${foot.length > 40 ? Math.max(15, Math.floor(24 * 40 / foot.length)) : 24}" font-weight="700" fill="#94a3b8">${x(foot)}</text>
<rect x="912" y="508" width="14" height="40" rx="3" fill="#f8fafc"/><path d="M919 494 Q911 506 919 512 Q927 506 919 494 Z" fill="#f59e0b"/>
</svg>`;
}

const doc = loadAftergame();
mkdirSync('public/aftergame/og', { recursive: true });
const metaPath = 'data/aftergame-og-cards.json';
const before = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
const cards = { aftergame: { top: 'AFTERGAME', name: 'Where did this online game go?', when: `${doc.games.length} closed or closing online worlds`, foot: 'scriptsold.com/aftergame' } };
for (const g of doc.games.filter(hasPage)) {
  const d = dateWords(g.shutdown);
  const top = g.status === 'shut_down' ? 'SERVERS CLOSED' : g.status === 'announced' ? 'SERVERS CLOSING' : 'FINAL YEAR ONLINE';
  const when = g.status === 'shut_down' ? `Offline since ${d.text}` : g.status === 'announced' ? `Until ${d.text}` : d.text;
  cards[g.slug] = { top, name: g.name, when, foot: `scriptsold.com/aftergame/${g.slug}` };
}
let made = 0;
for (const [slug, c] of Object.entries(cards)) {
  const file = `public/aftergame/og/${slug}.png`;
  if (existsSync(file) && JSON.stringify(before[slug]) === JSON.stringify(c)) continue;
  await sharp(Buffer.from(cardSvg(c))).png({ compressionLevel: 9, palette: true, colours: 64 }).toFile(file);
  made++;
}
for (const f of readdirSync('public/aftergame/og')) if (f.endsWith('.png') && !cards[f.slice(0, -4)]) unlinkSync(`public/aftergame/og/${f}`);
writeFileSync(metaPath, JSON.stringify(cards, null, 1) + '\n');
console.log(`cards: ${Object.keys(cards).length}, written now: ${made}`);
