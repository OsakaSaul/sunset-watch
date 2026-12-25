// Scriptsold broken links and images v0.1.0 (row 6597, item 5 of the suite plan in report 6581): the scanned page and
// up to 3 of its own pages one level down, every link and image on them checked once. Outside reading only: robots.txt,
// 4 pages and at most 40 checks (HEAD, redirects not followed) = 45 outside requests, under the Workers limit of 50.
// Only a 404 or 410 counts as broken: a check refused (403, 405, 429) or not answered is counted, never reported as
// broken, since many sites turn checkers away. Same-site addresses robots.txt closes to us are not read or checked.
import { checkAddress, fetchText, robotsAllows } from '../api/site-scan.js';
import { withoutScripts } from './site-security.js';

export const LINK_CHECK_VERSION = '0.1.1';   // 0.1.1 row 6685: tags inside scripts and comments are not read
export const MAX_SUBPAGES = 3;
export const MAX_CHECKS = 40;
const MAX_HTML = 1_500_000;
const BATCH = 6;
const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; link check, respects robots.txt)';
const SKIP_PAGE = /\/(wp-admin|wp-json|wp-login|admin|login|logout|signin|sign-in|account|cart|checkout|basket|feed)(\/|$|\.)/i;
const FILE_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|gz|mp4|mp3|webm|css|js|json|xml|txt|docx?|xlsx?|pptx?)$/i;

const attr = (m) => (m[1] ?? m[2] ?? m[3] ?? '').trim();
function absolute(raw, base) {
  if (!raw || raw.startsWith('#') || /^(mailto|tel|javascript|data|sms|blob):/i.test(raw)) return null;
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'), base);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    u.hash = '';
    return u.toString();
  } catch { return null; }
}

// -> { links: [url], images: [url] }, absolute, in page order, each once
export function readLinks(html, base) {
  const links = new Set();
  const images = new Set();
  const h = withoutScripts(html);
  for (const m of h.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) { const u = absolute(attr(m), base); if (u) links.add(u); }
  for (const m of h.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) { const u = absolute(attr(m), base); if (u) images.add(u); }
  return { links: [...links], images: [...images] };
}

const sameSite = (u, host) => { const h = new URL(u).hostname.replace(/^www\./, ''); return h === host.replace(/^www\./, ''); };

// The site's own pages one level down: plain pages (no file, no query), not admin, login or cart pages, in page order.
export function subpagesOf(links, home, robotsText) {
  const h = new URL(home);
  const out = [];
  for (const l of links) {
    const u = new URL(l);
    if (!sameSite(l, h.hostname) || u.search || FILE_EXT.test(u.pathname) || SKIP_PAGE.test(u.pathname)) continue;
    if (u.pathname.replace(/\/$/, '') === h.pathname.replace(/\/$/, '')) continue;
    if (!robotsAllows(robotsText, u.pathname)) continue;
    const key = `${u.origin}${u.pathname.replace(/\/$/, '')}`;
    if (out.some((o) => o.key === key)) continue;
    out.push({ key, url: l });
    if (out.length >= MAX_SUBPAGES) break;
  }
  return out.map((o) => o.url);
}

// One HEAD, no redirects followed. -> 'ok' | 'broken' | 'refused' | 'no_answer'
export async function checkOne(ctx, url) {
  let r;
  try {
    r = await ctx.fetch(url, { method: 'HEAD', redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(6000) });
  } catch { return { state: 'no_answer' }; }
  if (r.status === 404 || r.status === 410) return { state: 'broken', status: r.status };
  if (r.status < 400) return { state: 'ok', status: r.status };
  return { state: 'refused', status: r.status };
}

const pathOf = (u) => { const x = new URL(u); return `${x.pathname}${x.search}`; };

export async function checkLinks(ctx, url) {
  const start = new URL(url);
  const host = start.hostname.replace(/^www\./, '');
  const robots = await fetchText(ctx, `${start.origin}/robots.txt`, 200000);
  const robotsText = robots.status === 200 ? robots.text : '';
  const out = { version: LINK_CHECK_VERSION, checked_at: new Date(ctx.now()).toISOString(), read: false, pages: [], checked: 0, broken: [], refused: 0, no_answer: 0, robots_skipped: 0, more: 0 };
  const home = await fetchText(ctx, start.toString(), MAX_HTML);
  if (home.status !== 200 || !home.text) return out;
  out.read = true;
  const homeUrl = home.finalUrl || start.toString();
  // target -> { kind, on: [page paths] }
  const targets = new Map();
  const add = (list, kind, page) => {
    for (const t of list) {
      const cur = targets.get(t);
      if (cur) { if (!cur.on.includes(page)) cur.on.push(page); if (kind === 'image') cur.kind = 'image'; } else targets.set(t, { kind, on: [page] });
    }
  };
  const first = readLinks(home.text, homeUrl);
  out.pages.push(pathOf(homeUrl));
  add(first.images, 'image', pathOf(homeUrl));
  add(first.links, 'link', pathOf(homeUrl));
  const subs = subpagesOf(first.links, homeUrl, robotsText);
  const read = await Promise.all(subs.map((s) => fetchText(ctx, s, MAX_HTML)));
  subs.forEach((s, i) => {
    const p = read[i];
    if (p.status !== 200 || !p.text) return;
    const found = readLinks(p.text, p.finalUrl || s);
    out.pages.push(pathOf(s));
    add(found.images, 'image', pathOf(s));
    add(found.links, 'link', pathOf(s));
  });
  // the pages we read answered; do not spend checks on them
  for (const s of [homeUrl, ...subs]) targets.delete(s);
  // order: images, own links, outside links; same-site ones robots.txt closes are skipped; private hosts never
  const order = [...targets.entries()].map(([u, t]) => ({ url: u, ...t, own: sameSite(u, host) }))
    .filter((t) => !checkAddress(t.url).error)
    .sort((a, b) => (a.kind === 'image' ? 0 : 1) - (b.kind === 'image' ? 0 : 1) || (a.own ? 0 : 1) - (b.own ? 0 : 1));
  const todo = [];
  for (const t of order) {
    if (t.own && !robotsAllows(robotsText, pathOf(t.url))) { out.robots_skipped += 1; continue; }
    todo.push(t);
  }
  out.more = Math.max(0, todo.length - MAX_CHECKS);
  const run = todo.slice(0, MAX_CHECKS);
  for (let i = 0; i < run.length; i += BATCH) {
    const part = run.slice(i, i + BATCH);
    const res = await Promise.all(part.map((t) => checkOne(ctx, t.url)));
    part.forEach((t, n) => {
      out.checked += 1;
      const r = res[n];
      if (r.state === 'broken') out.broken.push({ url: t.url, status: r.status, kind: t.kind, own: t.own, on: t.on.slice(0, 3) });
      else if (r.state === 'refused') out.refused += 1;
      else if (r.state === 'no_answer') out.no_answer += 1;
    });
  }
  return out;
}
