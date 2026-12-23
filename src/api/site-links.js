// Row 6597: POST /scan/api/links { url } -> broken links and images on a site scanned in the last 24 hours
// (src/lib/link-check.js). Its own request, so its 45 outside reads do not share the scan's or the AI-search check's
// limit of 50. Needs that scan (no extra free scan) and is kept 24 hours per domain, so a domain is checked once a day.
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { checkAddress } from './site-scan.js';
import { checkLinks } from '../lib/link-check.js';

const FRESH_HOURS = 24;

export async function siteLinks(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  const body = await readJson(request, 2000);
  if (body.response) return body.response;
  const addr = checkAddress(body.value.url);
  if (addr.error) return apiError(400, addr.error);
  const since = ctx.now() - FRESH_HOURS * 3600 * 1000;
  const scan = await ctx.db.prepare('SELECT scanned_at, result_json, removed FROM site_scans WHERE domain = ?').bind(addr.domain).first();
  if (scan && scan.removed) return apiError(410, 'The owner of this site asked us not to scan it or show a page for it.');
  if (!scan || Date.parse(scan.scanned_at) <= since) return apiError(409, 'Scan the website first; the link check follows it.');
  const row = await ctx.db.prepare('SELECT checked_at, result_json FROM link_checks WHERE domain = ?').bind(addr.domain).first();
  if (row && Date.parse(row.checked_at) > since) return json({ cached: true, links: JSON.parse(row.result_json) });
  const url = JSON.parse(scan.result_json).url || addr.url.toString();
  const links = await checkLinks(ctx, url);
  await ctx.db.prepare('INSERT INTO link_checks (domain, checked_at, result_json) VALUES (?, ?, ?) ON CONFLICT (domain) DO UPDATE SET checked_at = excluded.checked_at, result_json = excluded.result_json').bind(addr.domain, links.checked_at, JSON.stringify(links)).run();
  return json({ cached: false, links });
}
