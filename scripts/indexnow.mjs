// IndexNow: tells search engines which pages are new or changed, once, after a deploy.
//
//   node scripts/indexnow.mjs --site https://watch.scriptsold.com [--dry-run]
//
// It hashes every public page and the feed, compares the hashes with .indexnow-state.json (the record of what was last
// sent, ignored by git), and sends only the addresses that are new or changed in one request. It does nothing unless the
// site address is the production address, because the key proves ownership of that host only. The record is rewritten
// only after the request was accepted, so a failed ping is retried by the next deploy. The key is public by design (it is
// served at the site root) but is never printed or logged here.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addressOf, INDEXNOW_KEY, publicFiles, SITE_ORIGIN } from './site-pages.mjs';
import { browserRegistry } from '../src/lib/browser-registry.js';
export const ENDPOINT = 'https://api.indexnow.org/indexnow';
export const MAX_URLS = 10000;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (text) => createHash('sha256').update(text).digest('hex');
// { address: sha256 of the file served there } for every page meant to be found, and the feed.
export function manifestOf(registry, readFile = (f) => readFileSync(join(root, 'public', f), 'utf8')) {
  const reg = registry.counts ? registry : browserRegistry(registry);
  const out = {};
  for (const file of [...publicFiles(reg), 'feed.xml']) out[file === 'feed.xml' ? '/feed.xml' : addressOf(file)] = sha(readFile(file));
  return out;
}
export const changedAddresses = (current, previous = {}) => Object.keys(current).filter((a) => previous[a] !== current[a]).sort();
// -> { ok, status, count }. Never throws, and nothing in the result or in an error carries the key.
export async function ping({ fetchImpl, host, urls, key = INDEXNOW_KEY }) {
  if (!urls.length) return { ok: true, status: 0, count: 0 };
  const list = urls.slice(0, MAX_URLS);
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList: list }),
      signal: AbortSignal.timeout(20000),
    });
    return { ok: res.status === 200 || res.status === 202, status: res.status, count: list.length };
  } catch {
    return { ok: false, status: 0, count: list.length };
  }
}
export async function run({ site, fetchImpl = fetch, statePath = join(root, '.indexnow-state.json'), registry, dryRun = false, readFile } = {}) {
  if (site !== SITE_ORIGIN) return { skipped: `not the production address (${SITE_ORIGIN}); nothing sent`, sent: 0 };
  const reg = registry || JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
  const current = manifestOf(reg, readFile);
  let previous = {};
  if (existsSync(statePath)) { try { previous = JSON.parse(readFileSync(statePath, 'utf8')).pages || {}; } catch { previous = {}; } }
  const changed = changedAddresses(current, previous);
  if (!changed.length) return { sent: 0, changed: [], message: 'no page is new or changed since the last ping' };
  if (dryRun) return { sent: 0, changed, dryRun: true };
  const host = new URL(site).host;
  const r = await ping({ fetchImpl, host, urls: changed.map((a) => `${site}${a}`) });
  if (!r.ok) return { sent: 0, changed, failed: true, status: r.status, message: `IndexNow answered ${r.status || 'nothing'}; the record was not updated, so the next deploy sends these again` };
  writeFileSync(statePath, `${JSON.stringify({ about: 'What was last sent to IndexNow. Safe to delete: the next deploy then sends every page again.', pages: current }, null, 2)}\n`);
  return { sent: r.count, changed, status: r.status };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const site = args[args.indexOf('--site') + 1];
  const r = await run({ site, dryRun: args.includes('--dry-run') });
  if (r.skipped) console.log(`IndexNow: ${r.skipped}`);
  else if (r.failed) { console.log(`IndexNow: ${r.message}`); process.exitCode = 1; } else console.log(`IndexNow: ${r.dryRun ? 'would send' : 'sent'} ${r.dryRun ? r.changed.length : r.sent} address${(r.dryRun ? r.changed.length : r.sent) === 1 ? '' : 'es'}${r.message ? ` (${r.message})` : ''}`);
}
