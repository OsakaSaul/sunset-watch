// kept-watch.js (row 6847): "Watch this, free" under a scan result, pressed before signing in. The wish is kept in this browser
// only (localStorage) and carried out once after sign-in on /projects/: the repository or website address, or for dependency
// files their names with the package names and versions (what a saved project keeps). Never code. It is forgotten when it is
// used, on "Not now", and 24 hours after the press, whichever comes first.
export const KEY = 'ss_watch';
export const KEEP_MS = 24 * 3600 * 1000;
const PAGE = /^\/[A-Za-z0-9._~%@\/-]{0,160}$/;

const text = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

// Only the fields the projects API takes, whatever was passed or found in the browser. null = nothing usable.
export function cleanBody(b) {
  if (!b || typeof b !== 'object') return null;
  if (b.kind === 'repo' || b.kind === 'site') { const target = text(b.target, 2000); return target ? { kind: b.kind, target } : null; }
  if (b.kind !== 'manifest' || !Array.isArray(b.files) || !b.files.length) return null;
  return {
    kind: 'manifest',
    files: b.files.filter((f) => text(f, 200)).slice(0, 40),
    packages: (b.packages || []).slice(0, 400).map((p) => ({ eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact) })),
    runtimes: (b.runtimes || []).slice(0, 50).map((r) => ({ product: r.product, version: String(r.version || '') })),
  };
}

// What to call it on screen.
export function wishName(b) {
  if (b.kind === 'repo') return b.target;
  if (b.kind === 'site') { try { return new URL(/^https?:\/\//i.test(b.target) ? b.target : `https://${b.target}`).hostname.replace(/^www\./, ''); } catch { return b.target; } }
  return b.files.length > 1 ? `${b.files[0]} and ${b.files.length - 1} more file${b.files.length === 2 ? '' : 's'}` : b.files[0];
}

// The kind of scan, in the words of the scan counts (src/api/scan-start.js).
export const countKind = (b) => ({ repo: 'repository', site: 'website' }[b.kind] || 'code');

// -> true when the browser kept it (false in a browser that refuses storage)
export function keepWatch(win, body, page = '/scan/', now = Date.now()) {
  const b = cleanBody(body);
  if (!b) return false;
  try { win.localStorage.setItem(KEY, JSON.stringify({ at: now, page: PAGE.test(page) ? page : '/scan/', body: b })); return true; } catch { return false; }
}
export function forgetWatch(win) {
  try { win.localStorage.removeItem(KEY); } catch { /* nothing kept */ }
}
// -> { at, page, body, name } or null; an old or unreadable wish is removed.
export function keptWatch(win, now = Date.now()) {
  let v = null;
  try { v = JSON.parse(win.localStorage.getItem(KEY) || 'null'); } catch { v = null; }
  if (!v) return null;
  const body = cleanBody(v.body);
  if (!body || !(now - v.at >= 0 && now - v.at < KEEP_MS)) { forgetWatch(win); return null; }
  return { at: v.at, page: PAGE.test(v.page) ? v.page : '/scan/', body, name: wishName(body) };
}

// The sign-in email carries a repository or website too, so the link also works when it is opened in another browser.
// Dependency files are too long for a link and stay in this browser.
export function wishNext(b) {
  if (b.kind === 'repo') return `repo:${b.target}`;
  if (b.kind !== 'site') return undefined;
  try { const u = new URL(/^https?:\/\//i.test(b.target) ? b.target : `https://${b.target}`); return `site:${u.origin}${u.pathname}`; } catch { return undefined; }
}
