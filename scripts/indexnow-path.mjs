// Row 7292: IndexNow for a folder of scriptsold.com that this Worker serves. The key file lies in the folder, so it speaks
// for the addresses in that folder only.   node scripts/indexnow-path.mjs /google-custom-search/
import { INDEXNOW_KEY } from './site-pages.mjs';
import { ENDPOINT } from './indexnow.mjs';

const folder = process.argv[2];
if (!/^\/[a-z0-9-]+\/$/.test(folder || '')) { console.error('Give the folder, such as /google-custom-search/'); process.exit(1); }
const base = `https://scriptsold.com${folder}`;
const map = await (await fetch(`${base}sitemap.xml`)).text();
const urlList = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).filter((u) => u.startsWith(base));
for (const u of urlList) { const r = await fetch(u); if (r.status !== 200) { console.error(`${u} answers ${r.status}; nothing sent`); process.exit(1); } }
const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: 'scriptsold.com', key: INDEXNOW_KEY, keyLocation: `${base}${INDEXNOW_KEY}.txt`, urlList }) });
console.log(`IndexNow: ${urlList.length} address(es), answer ${r.status}`);
