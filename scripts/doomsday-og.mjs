// Row 6064: the Doomsday Check's share cards (1200x630 PNG), one per meter state and sign count, served from our own
// domain at scriptsold.com/doomsday/og/<tier>-<n>.png. Re-run after a design change: node scripts/doomsday-og.mjs
// (needs sharp in node_modules; the PNGs are committed, so the build and the Worker never need it).
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

export const CARDS = [['healthy', 0], ['watch', 1], ['at_risk', 2], ['at_risk', 3], ['at_risk', 4], ['at_risk', 5], ['at_risk', 6], ['unknown', 0]];
const LOOK = {
  healthy: { word: 'Healthy', color: '#22c55e', pos: 0.12 },
  watch: { word: 'Watch', color: '#f59e0b', pos: 0.5 },
  at_risk: { word: 'At risk', color: '#ef4444', pos: 0.88 },
  unknown: { word: 'Not checked', color: '#94a3b8', pos: null },
};
const svg = (tier, n) => {
  const l = LOOK[tier];
  const signs = tier === 'unknown' ? 'Type any company to check it' : `${n} of 6 signs`;
  const x = l.pos == null ? null : 120 + l.pos * 960;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b0f19"/><stop offset="1" stop-color="#1c1325"/></linearGradient>
<linearGradient id="m" x1="0" x2="1"><stop offset="0" stop-color="#22c55e"/><stop offset="0.5" stop-color="#f59e0b"/><stop offset="1" stop-color="#ef4444"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#bg)"/>
<text x="120" y="130" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="700" fill="#cbd5e1" letter-spacing="6">DOOMSDAY METER</text>
<text x="120" y="270" font-family="Arial, Helvetica, sans-serif" font-size="128" font-weight="900" fill="${l.color}">${l.word}</text>
<text x="120" y="350" font-family="Arial, Helvetica, sans-serif" font-size="52" font-weight="700" fill="#f8fafc">${signs}</text>
<rect x="120" y="410" width="960" height="36" rx="18" fill="url(#m)" opacity="${l.pos == null ? 0.35 : 1}"/>
${x == null ? '' : `<circle cx="${x}" cy="428" r="34" fill="#0b0f19" stroke="#f8fafc" stroke-width="8"/>`}
<text x="120" y="540" font-family="Arial, Helvetica, sans-serif" font-size="30" fill="#94a3b8">Signals, not an announcement. From public filings and company signals.</text>
<text x="120" y="585" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#e2e8f0">scriptsold.com/doomsday</text>
</svg>`;
};
mkdirSync('public/doomsday/og', { recursive: true });
for (const [tier, n] of CARDS) {
  await sharp(Buffer.from(svg(tier, n))).png({ compressionLevel: 9, palette: true }).toFile(`public/doomsday/og/${tier}-${n}.png`);
  console.log(`public/doomsday/og/${tier}-${n}.png`);
}
