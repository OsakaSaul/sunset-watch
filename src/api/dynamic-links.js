// Row 7308: POST /firebase-dynamic-links/api/resolve { links: ["https://name.page.link/abc", ...] } -> where each short link leads
// today. A browser cannot read that itself. Only addresses on page.link are asked, one request each, the redirect is read and not
// followed, and nothing is stored or logged. From 11 January 2027 Google answers 404 for all of them, and this says "gone".
import { apiError, json, readJson, sameOrigin } from '../lib/http.js';
import { createLimiter } from '../lib/limits.js';

export const MAX_LINKS = 20;
export const linkLimiter = createLimiter({ max: 40, windowMs: 3600 * 1000 });
const LINK = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.page\.link(?:\/[A-Za-z0-9_.~-]{1,100}){1,4}$/;
const STORE = /^(?:itms-apps?:|market:|https?:\/\/(?:play\.google\.com\/store|(?:itunes|apps)\.apple\.com)\/)/i;
// Our own name; Google answers it like a computer's browser, with the page itself.
const AGENT = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; page.link look-up)';

async function one(ctx, link) {
  try {
    const r = await ctx.fetch(link, { redirect: 'manual', headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(8000) });
    const to = r.headers.get('location') || '';
    if (r.body) await r.body.cancel();
    if (r.status === 404 || r.status === 410) return { link, to: null, state: 'gone' };
    if (r.status < 300 || r.status > 399 || !to) return { link, to: null, state: 'unknown' };
    if (STORE.test(to)) return { link, to: null, state: 'store' };
    const u = new URL(to);
    return /^https?:$/.test(u.protocol) && !/\.page\.link$/i.test(u.hostname) && to.length <= 4000 ? { link, to, state: 'known' } : { link, to: null, state: 'unknown' };
  } catch { return { link, to: null, state: 'unknown' }; }
}

export async function resolveLinks(ctx, request) {
  if (!sameOrigin(request)) return apiError(403, 'This request did not come from the Scriptsold site.');
  if (!linkLimiter.hit(request.headers.get('cf-connecting-ip') || 'none', ctx.now())) return apiError(429, 'Too many links were looked up from here. Try again in an hour.');
  const body = await readJson(request, 12000);
  if (body.response) return body.response;
  const links = Array.isArray(body.value.links) ? [...new Set(body.value.links)].filter((x) => typeof x === 'string' && LINK.test(x)).slice(0, MAX_LINKS) : [];
  if (!links.length) return apiError(400, 'There is no page.link address in this request.');
  return json({ links: await Promise.all(links.map((l) => one(ctx, l))) });
}
