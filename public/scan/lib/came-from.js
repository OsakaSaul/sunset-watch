// came-from.js v0.1 (row 6617, 2026-12-23): where a visitor came from, kept with the account at sign-up, without storing anything in the
// browser (the privacy page promises one cookie, only when signed in). Read from the address and the referrer of the page the sign-up
// happens on; when a visitor goes from the page they landed on to a sign-up page, carry() adds the same few tags to that one link
// (ss_ref, ss_land, utm_source, utm_medium, utm_campaign). Only host names and short plain tags, never a full address or anything typed.
// Served from /scan/lib/ so it loads on scriptsold.com and watch.scriptsold.com alike.
const OWN = /(^|\.)scriptsold\.com$|(^|\.)workers\.dev$|^localhost$|^127\.0\.0\.1$/;
const TAG = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const PATH = /^\/[A-Za-z0-9._~\/-]{0,119}$/;
const SIGNUP = /^\/(projects\/?|signin|pricing)(\/|$|\?|#)/;

const tag = (v) => { const s = String(v || '').trim().toLowerCase(); return TAG.test(s) ? s : ''; };
export function hostOf(ref) {
  try { const h = new URL(String(ref || '')).hostname.toLowerCase().replace(/^www\./, ''); return h && HOST.test(h) && h.length <= 80 && !OWN.test(h) ? h : ''; } catch { return ''; }
}

// -> { ref?, utm_source?, utm_medium?, utm_campaign?, landing? } (empty object when nothing is known)
export function cameFrom(win) {
  const out = {};
  try {
    const q = new URLSearchParams(win.location.search);
    const carried = String(q.get('ss_ref') || '').toLowerCase();
    const ref = HOST.test(carried) && carried.length <= 80 && !OWN.test(carried) ? carried : hostOf(win.document.referrer);
    if (ref) out.ref = ref;
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) { const v = tag(q.get(k)); if (v) out[k] = v; }
    const land = String(q.get('ss_land') || '');
    if (PATH.test(land)) out.landing = land;
    else if (out.ref || out.utm_source) out.landing = PATH.test(win.location.pathname) ? win.location.pathname : '/';
  } catch { /* nothing known */ }
  return out;
}

// The same tags on a sign-up link the visitor presses, only when this page knows something. Nothing is stored.
export function carry(doc, win) {
  if (!doc || typeof doc.addEventListener !== 'function' || doc.__ssCarry) return;
  doc.__ssCarry = true;
  doc.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    let u;
    try { u = new URL(a.getAttribute('href'), win.location.href); } catch { return; }
    if (u.origin !== win.location.origin || !SIGNUP.test(u.pathname + u.search)) return;
    const c = cameFrom(win);
    if (!c.ref && !c.utm_source) return;
    if (c.ref && !u.searchParams.has('ss_ref')) u.searchParams.set('ss_ref', c.ref);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (c[k] && !u.searchParams.has(k)) u.searchParams.set(k, c[k]);
    if (c.landing && !u.searchParams.has('ss_land')) u.searchParams.set('ss_land', c.landing);
    a.setAttribute('href', u.pathname + u.search + u.hash);
  }, true);
}
