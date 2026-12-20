// Row 5895: checks every registry notice link once and writes data/graveyard-checks.json, which the graveyard pages
// use (a page is published only when its notice answers, or an archived copy exists). Run by hand: node scripts/check-notices.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECHECK_UA } from './site-pages.mjs';
import { fetchRobots, judge } from '../src/lib/robots.js';
const robotsBySite = new Map();

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const reg = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const today = new Date().toISOString().slice(0, 10);
const out = { about: 'Notice links checked by scripts/check-notices.mjs (row 5895). live = the notice answered 200 on checked_on; archived = it did not, and the Wayback Machine copy is linked instead.', checked_on: today, notices: {} };
for (const a of reg.apis) {
  const url = a.source.url;
  let status = 0;
  // Row 5970: ScriptsoldBot obeys robots.txt here too; a page it may not read is marked so and not fetched.
  const origin = new URL(url).origin;
  if (!robotsBySite.has(origin)) robotsBySite.set(origin, await fetchRobots(fetch, origin, RECHECK_UA, 10000));
  const verdict = judge(robotsBySite.get(origin), url);
  if (!verdict.allowed) { out.notices[a.id] = { url, status: 0, live: false, robots: verdict.why }; console.log(a.id, 'robots', verdict.why); continue; }
  try {
    const r = await fetch(url, { headers: { 'user-agent': RECHECK_UA, accept: 'text/html,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    status = r.status;
  } catch { status = 0; }
  const entry = { url, status, live: status >= 200 && status < 300 };
  // Row 6022: a source that is itself a Wayback Machine copy is the archived copy. The archive answers this script's HTTP
  // client with 429 at times; that says nothing about the notice, so it must not hold the page back.
  if (!entry.live && /^https:\/\/web\.archive\.org\/web\/\d{8,14}\//.test(url)) entry.archived = url;
  if (!entry.live && !entry.archived) {
    try {
      const w = await (await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(20000) })).json();
      const snap = w.archived_snapshots?.closest;
      if (snap && snap.available && String(snap.status) === '200') entry.archived = snap.url.replace(/^http:/, 'https:');
    } catch { /* no archive answer */ }
  }
  out.notices[a.id] = entry;
  console.log(a.id, status, entry.live ? 'live' : entry.archived ? 'archived' : 'NONE');
}
writeFileSync(join(root, 'data', 'graveyard-checks.json'), JSON.stringify(out, null, 1) + '\n');
