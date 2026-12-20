// Row 5973: the lookup behind the Scriptsold Chrome extension ("Is this site running dead code?"). The extension reads
// the page itself and sends only library names and versions here, never the page address or anything about the visitor.
// Each one is judged by the website scan's own checks (endoflife.date, the npm registry, OSV.dev, and since row 6001
// CISA's Known Exploited Vulnerabilities list, one read per call: 15 x 3 + 1 subrequests at most) and the answer is
// kept a day per library and version. Open to any origin (no cookies, nothing personal), so the extension needs no
// host permission.
import { apiError, json } from '../lib/http.js';
import { LIBRARIES, judgeItem } from './site-scan.js';

export const LIBS_CHECK_VERSION = '0.1.0';
export const MAX_LIBS = 15;
const EXTRA = {
  angular: { id: 'angular', name: 'Angular', npm: '@angular/core', eol: 'angular' },
  wordpress: { id: 'wordpress', name: 'WordPress', npm: null, eol: 'wordpress' },
  drupal: { id: 'drupal', name: 'Drupal', npm: null, eol: 'drupal' },
};
export const KNOWN = Object.fromEntries([...LIBRARIES.map((l) => [l.id, { id: l.id, name: l.name, npm: l.npm, eol: l.eol }]), ...Object.entries(EXTRA)]);
const VERSION = /^\d{1,4}(?:\.\d{1,5}){0,3}$/;
export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' };

// A page to read about each finding: the vendor's end-of-life page, else the package page.
export function replacementLink(r) {
  if (r.eol) return `https://endoflife.date/${r.eol}`;
  if (r.npm) return `https://www.npmjs.com/package/${r.npm}`;
  return null;
}

// -> { libs: [{ id, version }] } or { error }
export function readLibs(body) {
  const list = Array.isArray(body?.libs) ? body.libs : null;
  if (!list) return { error: 'Send { "libs": [{ "id": "jquery", "version": "1.12.4" }] }.' };
  if (list.length > MAX_LIBS) return { error: `At most ${MAX_LIBS} libraries at a time.` };
  const seen = new Set();
  const libs = [];
  for (const x of list) {
    const id = String(x?.id || '').toLowerCase();
    const version = String(x?.version || '').trim();
    if (!KNOWN[id] || !VERSION.test(version)) continue;
    if (seen.has(`${id}@${version}`)) continue;
    seen.add(`${id}@${version}`);
    libs.push({ id, version });
  }
  return { libs };
}

export async function libsCheck(ctx, request, { cache = typeof caches !== 'undefined' ? caches.default : null } = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const type = request.headers.get('content-type') || '';
  if (!/^(application\/json|text\/plain)\b/i.test(type)) return apiError(415, 'Send the request as JSON.', CORS);
  const text = await request.text();
  if (text.length > 4000) return apiError(413, 'That request is too large.', CORS);
  let body;
  try { body = JSON.parse(text); } catch { return apiError(400, 'That is not JSON.', CORS); }
  const { libs, error } = readLibs(body);
  if (error) return apiError(400, error, CORS);
  const todayIso = new Date(ctx.now()).toISOString().slice(0, 10);
  const eolCache = {};
  const results = await Promise.all(libs.map(async ({ id, version }) => {
    const key = `https://scriptsold.com/__libs/${LIBS_CHECK_VERSION}/${todayIso}/${id}@${version}`;
    if (cache) { const hit = await cache.match(key).catch(() => null); if (hit) return hit.json(); }
    const r = await judgeItem(ctx, { ...KNOWN[id], version, evidence: [] }, todayIso, eolCache);
    const out = {
      id, name: r.name, version, status: r.status,
      eolDate: r.eolDate || null, latest: r.latest || null, latestLine: r.latestLine || null, fixVersion: r.fixVersion || null,
      deprecated: r.deprecated || null, vulns: r.vulns || null, behindMajor: Boolean(r.behindMajor),
      sources: r.sources, link: replacementLink(r),
    };
    if (cache) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' } })).catch(() => {}));
    return out;
  }));
  return json({ version: LIBS_CHECK_VERSION, checked_at: new Date(ctx.now()).toISOString(), results }, 200, CORS);
}
