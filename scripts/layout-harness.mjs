// Layout harness. Not part of npm test, because it needs Microsoft Edge. It serves public/ on a local port and a page that
// loads each site page in an iframe of exact width (390 or 1200 px, so the media queries are those of a phone or a
// desktop), then reports whether the page scrolls sideways, which elements stick out, and the text colour in use.
//
//   node scripts/layout-harness.mjs                 (port 8099; the browser's own colour scheme)
//   FORCE_LIGHT=1 node scripts/layout-harness.mjs   (the light palette applied whatever the browser says)
//   node scripts/layout-harness.mjs --run           (does all four runs itself with headless Edge and prints a table)
//
// Run it from the repository root. It sends nothing anywhere: the pages' own /api calls get a 404 from this server, which
// the pages handle (the list page shows "not signed in").
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
export const PAGES = ['index', 'service/proxycurl', 'confirm', 'signin', 'manage', 'privacy', 'about', '404', 'calendar', 'calendar/circleci-graphql-unstable', 'calendar/lusha-person-v2', 'calendar/google-secops-legacy-apis'];
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = join(process.cwd(), 'public');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain' };
const pageUrl = (p) => (p === 'index' ? '/index.html' : p === 'calendar' || p.includes('/') ? `/${p}/` : `/${p}.html`);
const harness = (width, pages, hash) => `<!doctype html><meta charset="utf-8"><title>harness</title>
<body style="margin:0;background:#888"><pre id="out" style="font:12px monospace;white-space:pre-wrap;background:#fff;color:#000;margin:0;padding:6px">pending</pre>
<iframe id="f" width="${width}" height="1400" style="border:0;display:block;background:#fff"></iframe>
<script>
const pages = ${JSON.stringify(pages)};
const urlOf = ${pageUrl.toString()};
const f = document.getElementById('f');
const lines = [];
function name(el) { return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''); }
function measure(p) {
  const d = f.contentDocument, w = f.contentWindow, de = d.documentElement;
  const off = [];
  for (const el of d.querySelectorAll('body *')) {
    if (el.closest('.skip')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > de.clientWidth + 0.5 && r.width > 0) off.push(name(el) + ' right=' + Math.round(r.right));
  }
  const small = [];
  for (const el of d.querySelectorAll('a, button, input, select, textarea')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.height < 24 || r.width < 24)) small.push(name(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }
  return p + ': width=' + de.clientWidth + ' scrollWidth=' + de.scrollWidth + ' PAGE_OVERFLOW=' + (de.scrollWidth > de.clientWidth) +
    ' light=' + w.matchMedia('(prefers-color-scheme: light)').matches + ' bg=' + w.getComputedStyle(d.body).backgroundColor + ' fg=' + w.getComputedStyle(d.body).color +
    ' offenders=' + (off.length ? off.slice(0, 5).join(', ') : 'none') + ' smallTargets=' + (small.length ? small.slice(0, 5).join(', ') : 'none');
}
let i = 0;
function next() {
  if (i >= pages.length) { document.getElementById('out').textContent = 'DONE\\n' + lines.join('\\n'); return; }
  const p = pages[i++];
  f.onload = () => setTimeout(() => { lines.push(measure(p)); next(); }, 400);
  f.src = urlOf(p) + '${hash}';
}
next();
</script>`;
// Counts the table rows fully inside the first screen of a page loaded in an iframe of exact size.
const rowsHarness = (w, h) => `<!doctype html><meta charset="utf-8"><title>rows</title><body style="margin:0">
<pre id="out">pending</pre><iframe id="f" width="${w}" height="${h}" style="border:0;display:block"></iframe>
<script>
const pages = ['/', '/manage', '/calendar/'];
const f = document.getElementById('f'); const lines = []; let i = 0;
function next() {
  if (i >= pages.length) { document.getElementById('out').textContent = lines.join(' | '); return; }
  const p = pages[i++];
  f.onload = () => setTimeout(() => {
    const d = f.contentDocument, win = f.contentWindow;
    const rows = [...d.querySelectorAll('table.svc tbody tr')].filter((r) => r.offsetParent !== null);
    const vis = rows.filter((r) => r.getBoundingClientRect().bottom <= win.innerHeight + 0.5).length;
    const first = rows[0] ? Math.round(rows[0].getBoundingClientRect().height) : 0;
    lines.push(p + ': ' + vis + ' of ' + rows.length + ' rows visible without scrolling (row ' + first + ' px, viewport ' + win.innerWidth + 'x' + win.innerHeight + ')');
    next();
  }, 900);
  f.src = p;
}
next();
</script>`;
// demo: a signed-in visitor for screenshots (local only; nothing is real)
const DEMO_ME = { email: 'you@example.com', watches: [{ id: 'proxycurl' }, { id: 'google-custom-search' }, { id: 'lusha-person-v2' }], sent: [{ sent_at: '2026-12-01T01:05:00.000Z', items: [{ service: 'Lusha Person API v2', change: 'Reminder: 7 days left' }] }] };
export function serve(port, forceLight, { demo = false } = {}) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    if (p === '/__rows.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(rowsHarness(Number(u.searchParams.get('w') || 1440), Number(u.searchParams.get('h') || 900))); }
    if (demo && p === '/api/whoami') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ email: DEMO_ME.email })); }
    if (demo && p === '/api/me') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(DEMO_ME)); }
    if (p === '/__h.html') {
      const pages = (u.searchParams.get('pages') || PAGES.join(',')).split(',').filter((x) => PAGES.includes(x));
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(harness(Number(u.searchParams.get('w') || 390), pages, u.searchParams.get('hash') || ''));
    }
    if (p === '/') p = '/index.html';
    if (p.endsWith('/')) p += 'index.html';
    if (!extname(p) && existsSync(join(root, `${p}.html`))) p += '.html';
    const file = join(root, p);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"none"}'); }
    let body = readFileSync(file);
    if (forceLight && p === '/styles.css') body = Buffer.from(body.toString('utf8').replace('@media (prefers-color-scheme: light)', '@media all'));
    if (forceLight && p === '/calendar.css') body = Buffer.from(body.toString('utf8').replace('@media (prefers-color-scheme: dark)', '@media not all'));
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/plain', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
async function runAll() {
  const results = [];
  for (const [scheme, forceLight, port] of [['dark', false, 8097], ['light', true, 8098]]) {
    const server = await serve(port, forceLight);
    for (const width of [390, 1200]) {
      const profile = mkdtempSync(join(tmpdir(), 'edge-sw-'));
      const url = `http://localhost:${port}/__h.html?w=${width}`;
      // async, because the server that Edge loads from runs in this same process
      const r = await new Promise((resolve) => {
        const child = spawn(EDGE, ['--headless', '--disable-gpu', `--user-data-dir=${profile}`, `--window-size=${width + 40},1500`, '--virtual-time-budget=20000', '--dump-dom', url], { stdio: ['ignore', 'pipe', 'ignore'] });
        let stdout = '';
        child.stdout.on('data', (d) => { stdout += d; });
        const timer = setTimeout(() => child.kill(), 90000);
        child.on('close', (status) => { clearTimeout(timer); resolve({ stdout, status }); });
      });
      const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout || '');
      results.push({ scheme, width, text: m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : `no output (exit ${r.status})` });
    }
    server.close();
  }
  for (const r of results) console.log(`\n=== ${r.scheme} ${r.width}px ===\n${r.text}`);
  const bad = results.some((r) => !r.text.startsWith('DONE') || /PAGE_OVERFLOW=true/.test(r.text) || /offenders=(?!none)/.test(r.text));
  process.exitCode = bad ? 1 : 0;
  console.log(bad ? '\nLAYOUT PROBLEMS FOUND' : '\nAll pages fit with no sideways scrolling and nothing sticking out.');
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  if (process.argv.includes('--run')) await runAll();
  else {
    const port = Number(process.env.PORT || 8099);
    await serve(port, process.env.FORCE_LIGHT === '1');
    console.log(`serving public on ${port}`);
  }
}
