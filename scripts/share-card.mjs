// Row 7880 (2027-01-02): draws public/home/og.png (1200 x 630), the picture a link to scriptsold.com shows on social sites and in
// chats. The mark is the site's own (public/home/mark.svg). Run by hand after a change of the words, not by the build:
//   node scripts/share-card.mjs <folder that has node_modules/sharp>
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(join(resolve(process.argv[2] || root), 'package.json'))('sharp');
const mark = readFileSync(join(root, 'public', 'home', 'mark.svg'), 'utf8').replace(/<svg [^>]*>/, '<svg x="70" y="135" width="360" height="360" viewBox="0 0 512 512">');
const font = 'font-family="Segoe UI, Arial, sans-serif"';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="card" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1d0f33"/><stop offset="0.6" stop-color="#3b1674"/><stop offset="1" stop-color="#8a1f5c"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#card)"/>
${mark}
<text x="490" y="180" ${font} font-size="40" font-weight="700" fill="#ffc27a">Scriptsold</text>
<g ${font} font-size="66" font-weight="700" fill="#ffffff"><text x="488" y="266">Find the dead APIs</text><text x="488" y="346">in your code.</text></g>
<g ${font} font-size="40" fill="#e9e2ff"><text x="490" y="418">Get the call that replaces them.</text></g>
<text x="490" y="488" ${font} font-size="32" fill="#7dff8f">Free scan for developers, in your browser</text>
</svg>`;
const out = join(root, 'public', 'home', 'og.png');
const info = await sharp(Buffer.from(svg)).png().toFile(out);
console.log(`${out} ${info.width} x ${info.height}, ${Math.round(info.size / 1024)} KB`);
