// Row 6609 (Scriptsold suite plan item 7): security headers, HTTPS, mixed content and email DNS for the one report.
// Read only, like a visitor's browser and a mail server would see the site:
//   - the scanned page's own response headers and HTML (already fetched, no extra read),
//   - one GET of http://<host>/ without following redirects (does the plain address move visitors to https?),
//   - three DNS lookups through a public DNS-over-HTTPS service (MX, the domain's TXT for SPF, _dmarc TXT).
// Only clear findings become report lines; a read that fails or is refused is "not judged", never a problem.
// Items are kind 'security' with their own title and section: the report shows them (public/scan/report-model.js);
// the weekly watch and the agency view do not take them (site-scan.js reportExtra adds them to the report only).

const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; one page, respects robots.txt)';
const DOH = 'https://cloudflare-dns.com/dns-query';
const MDN = 'https://developer.mozilla.org/en-US/docs/Web';
export const SRC = {
  https: `${MDN}/Security/Practical_implementation_guides/TLS`,
  hsts: `${MDN}/HTTP/Reference/Headers/Strict-Transport-Security`,
  mixed: `${MDN}/Security/Mixed_content`,
  nosniff: `${MDN}/HTTP/Reference/Headers/X-Content-Type-Options`,
  frame: `${MDN}/HTTP/Reference/Headers/X-Frame-Options`,
  mail: 'https://support.google.com/a/answer/81126',
};

// The header lines a site should send, and how to add them on the host we can see in front of it.
// Row 6685: Cloudflare is never named. Read from a Worker, every answer carries CF-Ray and Server: cloudflare from our own
// fetch, which also hides the site's real Server header: ritekit.com (nginx) was told how to do it on Cloudflare. When no
// other host shows, the fix gives the line for each common server.
const WANT = {
  hsts: ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  nosniff: ['X-Content-Type-Options', 'nosniff'],
  frame: ['X-Frame-Options', 'SAMEORIGIN'],
};
export function hostOf(headers) {
  const h = (n) => headers.get(n) || '';
  if (h('x-vercel-id')) return 'vercel';
  if (h('x-nf-request-id')) return 'netlify';
  if (/nginx/i.test(h('server'))) return 'nginx';
  if (/apache/i.test(h('server'))) return 'apache';
  return '';
}
export function pasteLines(host, keys) {
  const pairs = keys.map((k) => WANT[k]);
  switch (host) {
    case 'vercel': return `In vercel.json: "headers": [{ "source": "/(.*)", "headers": [${pairs.map(([n, v]) => `{ "key": "${n}", "value": "${v}" }`).join(', ')}] }]`;
    case 'netlify': return `In a _headers file at the site root, under a line /* add: ${pairs.map(([n, v]) => `${n}: ${v}`).join('; ')}`;
    case 'nginx': return `In the nginx server block: ${pairs.map(([n, v]) => `add_header ${n} "${v}" always;`).join(' ')}`;
    case 'apache': return `In .htaccess or the Apache config: ${pairs.map(([n, v]) => `Header always set ${n} "${v}"`).join(' ')}`;
    default: return `Send ${pairs.length === 1 ? 'this response header' : 'these response headers'}: ${pairs.map(([n, v]) => `${n}: ${v}`).join('; ')}. ${pasteLines('nginx', keys)} ${pasteLines('apache', keys)}. On Cloudflare: a Response Header Transform Rule, or a _headers file on Pages.`;
  }
}

// The page without its comments and without the code inside <script>: a tag written in code is not on the page. The
// opening <script ...> stays, for its src.
export function withoutScripts(html) {
  return String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1</script>');
}

// Plain http:// resources on an https page. Scripts, stylesheets and frames are blocked by browsers (active);
// images, audio and video are upgraded or shown with a warning (passive).
export function mixedContent(html) {
  const active = new Set();
  const passive = new Set();
  const h = withoutScripts(html);
  for (const m of h.matchAll(/<(script|iframe|link|img|audio|video|source|embed|object)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    if (tag === 'link' && !/rel\s*=\s*["']?[^"'>]*\b(stylesheet|preload|modulepreload)\b/i.test(attrs)) continue;
    const a = /\s(src|href|data)\s*=\s*(?:"(http:\/\/[^"]+)"|'(http:\/\/[^']+)'|(http:\/\/[^\s>]+))/i.exec(attrs);
    if (!a) continue;
    const url = (a[2] ?? a[3] ?? a[4]).replace(/&amp;/g, '&');
    if (/^http:\/\/(localhost|127\.|\[::1\])/i.test(url)) continue;
    (['script', 'iframe', 'link', 'embed', 'object'].includes(tag) ? active : passive).add(url);
  }
  return { active: [...active], passive: [...passive] };
}

// -> 'redirects' (to https), 'serves' (answers 200 on plain http), or 'unknown'
export async function plainHttpState(ctx, host) {
  try {
    const r = await ctx.fetch(`http://${host}/`, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
    try { await r.body?.cancel(); } catch { /* nothing to read */ }
    const loc = r.headers.get('location') || '';
    if (r.status >= 300 && r.status < 400) return /^https:\/\//i.test(loc) ? 'redirects' : 'unknown';   // a redirect that stays on http is not judged
    return r.status === 200 ? 'serves' : 'unknown';
  } catch { return 'unknown'; }
}

// One DNS question -> array of answer strings, or null when the lookup did not work (not judged).
export async function dnsTxt(ctx, name, type) {
  try {
    const r = await ctx.fetch(`${DOH}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json', 'user-agent': UA }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const j = await r.json();
    if (j.Status !== 0 && j.Status !== 3) return null;   // 3 = no such name: an answer, not a failure
    return (j.Answer || []).filter((a) => a.type === (type === 'MX' ? 15 : 16)).map((a) => String(a.data || '').replace(/"\s*"/g, '').replace(/^"|"$/g, ''));
  } catch { return null; }
}
export function mailState(mx, txt, dmarc) {
  if (!mx || !mx.length) return { judged: Boolean(mx), sends: false };   // no mail servers: the domain takes no mail, not judged
  const spf = txt ? txt.find((t) => /^v=spf1\b/i.test(t)) || '' : null;
  const dm = dmarc ? dmarc.find((t) => /^v=DMARC1\b/i.test(t)) || '' : null;
  return { judged: true, sends: true, spf, dmarc: dm, policy: dm ? ((/\bp\s*=\s*(none|quarantine|reject)/i.exec(dm) || [])[1] || '').toLowerCase() : '' };
}

const item = (o) => ({ kind: 'security', version: '', status: 'weak', date: '', ...o });

// Everything above -> report items (only problems) and a short read summary.
export async function securityItems(ctx, { headers, finalUrl, html, domain }) {
  const items = [];
  const page = new URL(finalUrl);
  const host = hostOf(headers);
  const read = { https: page.protocol === 'https:', plain_http: 'not checked', mail: 'not checked' };
  if (page.protocol === 'http:') {
    items.push(item({ key: 'sec:https', name: 'HTTPS', section: 'broken', harm: 3, cost: 2, title: 'The site is not served over HTTPS', seen: `The page answered at ${page.toString()}`, note: 'Browsers mark plain http pages "Not secure", and anything typed into them crosses the network readable.', url: SRC.https, fix: 'Turn on HTTPS at your host (most give a free certificate), then send every http address to https with a permanent redirect.' }));
  } else {
    const state = await plainHttpState(ctx, page.host);
    read.plain_http = state;
    if (state === 'serves') items.push(item({ key: 'sec:http-redirect', name: 'HTTP to HTTPS', section: 'broken', harm: 2, cost: 1, title: `http://${page.host}/ does not move visitors to https`, seen: `http://${page.host}/ answered 200 instead of a redirect`, note: 'Someone who types the address or follows an old link stays on the plain, readable version of the site.', url: SRC.https, fix: 'Add a permanent (301) redirect from every http address to the same https address; most hosts have a switch for it.' }));
    const mixed = mixedContent(html);
    if (mixed.active.length) items.push(item({ key: 'sec:mixed-active', name: 'Mixed content', section: 'broken', harm: 3, cost: 1, title: `${mixed.active.length === 1 ? 'A script, stylesheet or frame loads' : `${mixed.active.length} scripts, stylesheets or frames load`} over plain http, and browsers block ${mixed.active.length === 1 ? 'it' : 'them'}`, seen: mixed.active.slice(0, 3).join(', '), note: 'Browsers refuse scripts, stylesheets and frames from http on an https page, so that part of the page does not work for visitors.', url: SRC.mixed, fix: 'Change those addresses to https:// (or remove what no longer loads).' }));
    if (mixed.passive.length) items.push(item({ key: 'sec:mixed-passive', name: 'Mixed content', section: 'better', harm: 1, cost: 1, title: `${mixed.passive.length === 1 ? 'An image or media file loads' : `${mixed.passive.length} images or media files load`} over plain http`, seen: mixed.passive.slice(0, 3).join(', '), note: 'Browsers try https instead or show the page as not fully secure; when the other site has no https copy the file does not show.', url: SRC.mixed, fix: 'Change those addresses to https://.' }));
    const missing = [];
    if (!headers.get('strict-transport-security')) missing.push('hsts');
    if (!/nosniff/i.test(headers.get('x-content-type-options') || '')) missing.push('nosniff');
    if (!headers.get('x-frame-options') && !/frame-ancestors/i.test(headers.get('content-security-policy') || '')) missing.push('frame');
    if (missing.length) {
      const names = missing.map((k) => WANT[k][0]);
      items.push(item({ key: `sec:headers:${missing.join('+')}`, name: 'Security headers', section: 'better', harm: missing.includes('hsts') ? 2 : 1, cost: 1, title: `${missing.length === 1 ? 'One security header is' : `${missing.length} security headers are`} missing: ${names.join(', ')}`, seen: `The page's response headers have no ${names.join(', no ')}`, note: [missing.includes('hsts') ? 'Without Strict-Transport-Security a browser may still try the plain http address first.' : '', missing.includes('frame') ? 'Without frame protection another site can show your page inside its own (clickjacking).' : '', missing.includes('nosniff') ? 'Without nosniff a browser may guess a file\'s type and run it as a script.' : ''].filter(Boolean).join(' '), url: SRC[missing[0]], fix: pasteLines(host, missing) }));
    }
  }
  const apex = String(domain || page.hostname).replace(/^www\./i, '');
  const [mx, txt, dmarc] = await Promise.all([dnsTxt(ctx, apex, 'MX'), dnsTxt(ctx, apex, 'TXT'), dnsTxt(ctx, `_dmarc.${apex}`, 'TXT')]);
  const mail = mailState(mx, txt, dmarc);
  read.mail = !mail.judged ? 'not read' : !mail.sends ? 'no mail servers' : 'read';
  if (mail.sends && txt !== null && !mail.spf) items.push(item({ key: 'sec:spf', name: 'Email: SPF', section: 'broken', harm: 2, cost: 1, title: `${apex} takes email but has no SPF record`, seen: `MX ${mx.slice(0, 2).join(', ')}; no TXT record starting v=spf1`, note: 'Gmail and Yahoo require SPF or DKIM from every sender (and both, plus DMARC, from bulk senders since February 2024); without it your own mail is more likely to land in spam, and others can send as you more easily.', url: SRC.mail, fix: 'Add the TXT record your mail provider gives (for example v=spf1 include:_spf.google.com ~all for Google Workspace).' }));
  if (mail.sends && dmarc !== null && !mail.dmarc) items.push(item({ key: 'sec:dmarc', name: 'Email: DMARC', section: 'better', harm: 2, cost: 1, title: `${apex} has no DMARC record`, seen: `No TXT record at _dmarc.${apex}`, note: 'DMARC tells receiving servers what to do with mail that claims to be from you but fails the checks; Gmail and Yahoo require it from bulk senders.', url: SRC.mail, fix: `Add a TXT record at _dmarc.${apex}: v=DMARC1; p=none; rua=mailto:dmarc@${apex} (start with p=none, read the reports, then move to quarantine).` }));
  return { items, read };
}
