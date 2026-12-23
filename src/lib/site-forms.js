// Row 6598 (Scriptsold suite plan item 6): forms that send nowhere. A contact or sign-up form whose target address is
// gone loses every message in silence. Read from the page already fetched; for at most MAX_FORMS forms we load the
// address the form sends to with one GET, the way a browser opens a link. Nothing is ever filled in or sent.
// Only a clear answer counts: 404 or 410 means the target is gone. 405 (wants a POST), 5xx, a timeout or no answer are
// not reported, so a busy server never reads as a dead form. Search, log-in and same-page forms are skipped.

const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; one page, respects robots.txt)';
export const MAX_FORMS = 3;

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/');

function plainHost(h) {
  const host = h.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) return false;   // no IP addresses
  return host.includes('.');
}

// The page's forms worth checking -> [{ url, label, host }], one per target address.
export function formsOf(html, base) {
  const out = [];
  const seen = new Set();
  const page = new URL(base);
  for (const m of String(html || '').matchAll(/<form\b([^>]*)>([\s\S]*?)(?:<\/form>|$)/gi)) {
    const tag = `<form ${m[1]}>`;
    const body = m[2].slice(0, 20000);
    const method = (attr(tag, 'method') || 'get').toLowerCase();
    const action = decode(attr(tag, 'action') || '').trim();
    if (!action || action.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(action)) continue;   // same page, or handled by script or mail
    if (/role\s*=\s*["']?search/i.test(tag) || /type\s*=\s*["']?password/i.test(body)) continue;           // search or log-in
    if (method !== 'post' && /name\s*=\s*["']?(q|s|query|search|keyword)["'\s>]/i.test(body)) continue;      // a GET search box
    let u;
    try { u = new URL(action, page); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || !plainHost(u.hostname)) continue;
    if (u.host === page.host && u.pathname === page.pathname) continue;
    if (u.host === page.host && /\/(wp-admin|wp-login|admin|account|login|user|cart|checkout)\b/i.test(u.pathname)) continue;
    const key = `${u.origin}${u.pathname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = attr(tag, 'aria-label') || attr(tag, 'name') || attr(tag, 'id') || '';
    out.push({ url: u.toString(), key, host: u.host, label: label.slice(0, 60), method });
  }
  return out;
}

// -> 'gone' (404/410), 'ok' (any other answer) or 'unknown' (no answer)
export async function formTargetState(ctx, form) {
  try {
    const r = await ctx.fetch(form.url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8' }, signal: AbortSignal.timeout(8000) });
    try { await r.body?.cancel(); } catch { /* nothing to read */ }
    return r.status === 404 || r.status === 410 ? `gone:${r.status}` : 'ok';
  } catch { return 'unknown'; }
}

// The dead ones as project items (kind 'api', status 'ended': the report shows them under "Broken now").
export async function formItems(ctx, html, base) {
  const forms = formsOf(html, base).slice(0, MAX_FORMS);
  const states = await Promise.all(forms.map((f) => formTargetState(ctx, f)));
  const items = [];
  forms.forEach((f, i) => {
    if (!states[i].startsWith('gone')) return;
    const code = states[i].split(':')[1];
    const which = f.label ? `The form "${f.label}"` : 'A form on the page';
    items.push({
      key: `form:${f.key}`, kind: 'api', name: `${which}, which sends to ${f.host}`, version: '', status: 'ended', date: '',
      note: `${which} sends what visitors type to ${f.key}, and that address answers ${code} (${code === '410' ? 'gone' : 'not found'}). Messages sent through it are most likely lost without anyone knowing. We only opened the address; nothing was filled in or sent.`,
      url: f.url, fix: 'point the form at a working address (or your form service\'s new one), send yourself a test message, or remove the form',
    });
  });
  return { items, seen: forms.length, unknown: states.filter((s) => s === 'unknown').length };
}
