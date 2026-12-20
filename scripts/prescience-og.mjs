// Row 6067: the /prescience share cards (1200x630 PNG), one per "dies for sure" count (0 to 5, 5 = five or more) and one
// plain card, served from our own domain at scriptsold.com/prescience/og/<name>.png. Re-run after a design change:
// node scripts/prescience-og.mjs (needs sharp in node_modules; the PNGs are committed, so the build never needs it).
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

export const CARDS = ['plain', 'sure-0', 'sure-1', 'sure-2', 'sure-3', 'sure-4', 'sure-5'];
const big = (name) => {
  if (name === 'plain') return { line: 'What dies first?', color: '#f8fafc', sub: 'Paste a dependency file. See what breaks in 6, 12 and 24 months.' };
  const n = Number(name.split('-')[1]);
  if (n === 0) return { line: 'Nothing dies for sure', color: '#22c55e', sub: 'No published end date inside 24 months. Odds for the rest inside.' };
  return { line: `${n === 5 ? '5+' : n} ${n === 1 ? 'thing dies' : 'things die'} for sure`, color: '#ef4444', sub: 'Each has a published end date inside 24 months, or already ended.' };
};
const svg = (name) => {
  const b = big(name);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b0f19"/><stop offset="1" stop-color="#2a1a0c"/></linearGradient>
<linearGradient id="m" x1="0" x2="1"><stop offset="0" stop-color="#ef4444"/><stop offset="0.5" stop-color="#f59e0b"/><stop offset="1" stop-color="#22c55e"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#bg)"/>
<text x="100" y="120" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="700" fill="#fbbf24" letter-spacing="8">PRESCIENCE</text>
<text x="100" y="270" font-family="Arial, Helvetica, sans-serif" font-size="${b.line.length > 20 ? 84 : 100}" font-weight="900" fill="${b.color}">${b.line}</text>
<text x="100" y="340" font-family="Arial, Helvetica, sans-serif" font-size="34" fill="#cbd5e1">${b.sub}</text>
<rect x="100" y="395" width="320" height="22" rx="11" fill="#ef4444"/><rect x="440" y="395" width="320" height="22" rx="11" fill="#f59e0b"/><rect x="780" y="395" width="320" height="22" rx="11" fill="#22c55e"/>
<text x="100" y="455" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#e2e8f0">Dies for sure</text><text x="440" y="455" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#e2e8f0">Likely</text><text x="780" y="455" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#e2e8f0">Safe for now</text>
<text x="100" y="545" font-family="Arial, Helvetica, sans-serif" font-size="34" font-style="italic" fill="#fbbf24">The API must flow.</text>
<text x="100" y="590" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#e2e8f0">scriptsold.com/prescience</text>
</svg>`;
};
mkdirSync('public/prescience/og', { recursive: true });
for (const name of CARDS) {
  await sharp(Buffer.from(svg(name))).png({ compressionLevel: 9, palette: true }).toFile(`public/prescience/og/${name}.png`);
  console.log(`public/prescience/og/${name}.png`);
}
