// Row 6043: the Fleet report drawer on /projects: every project on one page, the white-label PDF, the share link and the
// company name, colour and logo. Opens in place (a drawer); links to sources open in a new tab.
import { callApi } from '/scan/lib/api.js';
import { renderFutures } from '/scan/futures-ui.js';   // row 6067

const API = '/projects/api';
const $ = (id) => document.getElementById(id);
const LOGO_MAX = 200 * 1024;
const STATUS = { ended: 'Ended', scheduled: 'Ending', moved: 'Moved', deprecated: 'Deprecated', vulnerable: 'Vulnerable', behind: 'Behind' };
const CATS = [
  ['dead', 'Dead API', 'An API the code calls has already shut down.'],
  ['ending', 'Shutting down', 'An API, runtime or library with an end date still ahead, or an API that moved to a new address.'],
  ['eol', 'End of life', 'A runtime, framework or library past its end of life.'],
  ['vulnerable', 'Vulnerable', 'A version with known vulnerabilities (OSV.dev; the ones on the CISA list of exploited vulnerabilities count most).'],
  ['abandoned', 'Deprecated or abandoned', 'A package or library its maintainers mark deprecated or abandoned.'],
  ['behind', 'Just behind', 'Still supported, but a major version or more behind its latest release.'],
];
const RISK_TIP = 'Risk score: 100 minus points for each finding (100 = nothing to fix). The same score as the Scan page.';

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const hours = (lo, hi) => { const h = (n) => { if (n < 8) return `${n} h`; const d = Math.round((n / 8) * 10) / 10; return `${d} day${d === 1 ? '' : 's'}`; }; return hi === null ? `${h(lo)} or more` : lo === hi ? `about ${h(hi)}` : `${h(lo)} to ${h(hi)}`; };

let lastFocus = null;
function open() {
  lastFocus = document.activeElement;
  $('fleet-drawer').hidden = false;
  $('fleet-btn').setAttribute('aria-expanded', 'true');
  $('fleet-close').focus();
  load();
}
function close() {
  $('fleet-drawer').hidden = true;
  $('fleet-btn').setAttribute('aria-expanded', 'false');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

function render(report) {
  const body = $('fleet-body');
  body.replaceChildren();
  const n = report.projects.length;
  if (!n) { body.append(el('p', {}, 'No projects yet. Save a repository or a website first, then the Fleet report covers all of them.')); return; }
  body.append(el('p', { class: 'sub' }, `${n} project${n === 1 ? '' : 's'}.${report.fleet_score === null ? '' : ` Average risk score ${report.fleet_score}/100.`}${report.estimate ? ` Estimated upgrade work: ${report.estimate.text}.` : ''}`));
  const totals = el('ul', { class: 'fleet-totals' });
  for (const [k, t, tip] of CATS) { const li = el('li', { title: tip }); li.append(el('span', { class: 'n' }, String(report.totals[k])), document.createTextNode(` ${t}`)); totals.append(li); }
  body.append(totals);
  const t = el('table', { class: 'overview' });
  const hr = el('tr');
  const heads = [['Project', 'The saved project'], ['Last check', 'When it was last checked'], ['Risk score', RISK_TIP], ...CATS.map(([, a, b]) => [a, b])];
  if (report.estimate) heads.push(['Estimated work', 'Upgrade work estimated from rules and counts, never guessed (a day is 8 hours)']);
  for (const [h, tip] of heads) hr.append(el('th', { scope: 'col', title: tip }, h));
  const thead = el('thead'); thead.append(hr);
  const tb = el('tbody');
  for (const p of report.projects) {
    const tr = el('tr');
    tr.append(el('td', { title: p.kind_label }, p.name), el('td', {}, p.checked_at ? p.checked_at.slice(0, 10) : 'Not yet'), el('td', { title: RISK_TIP }, p.risk_score === null ? '-' : `${p.risk_score}/100`));
    for (const [k, , tip] of CATS) tr.append(el('td', { title: tip, class: 'num' }, String(p.categories[k])));
    if (report.estimate) tr.append(el('td', {}, p.estimate ? hours(p.estimate.lo, p.estimate.hi) : '-'));
    tb.append(tr);
  }
  t.append(thead, tb);
  const wrap = el('div', { class: 'table-wrap' }); wrap.append(t);
  body.append(el('h3', {}, 'Projects'), wrap, el('h3', {}, 'The 10 riskiest findings'));
  if (!report.top.length) body.append(el('p', {}, 'Nothing to fix among what was checked.'));
  else {
    const ol = el('ol', { class: 'fleet-top' });
    for (const f of report.top) {
      const li = el('li');
      li.append(el('strong', {}, f.what), document.createTextNode(` in ${f.project}: ${STATUS[f.status] || f.status}${f.date ? ` (${f.date})` : ''}, -${f.points}. ${f.fix ? `Fix: ${f.fix}. ` : ''}`));
      if (f.url) li.append(el('a', { href: f.url, target: '_blank', rel: 'noopener nofollow', title: 'The dated source, in a new tab' }, 'Source'));
      ol.append(li);
    }
    body.append(ol);
  }
  body.append(el('h3', {}, 'Dates in the next 12 months'));
  if (!report.timeline.length) body.append(el('p', {}, 'No shutdown or end-of-life date falls in the next 12 months.'));
  else {
    const ul = el('ul', { class: 'fleet-timeline' });
    for (const x of report.timeline) {
      const li = el('li');
      li.append(el('time', { datetime: x.date }, x.date), document.createTextNode(` ${x.what} (${x.project}): ${STATUS[x.status] || x.status} `));
      if (x.url) li.append(el('a', { href: x.url, target: '_blank', rel: 'noopener nofollow', title: 'The dated source, in a new tab' }, 'Source'));
      ul.append(li);
    }
    body.append(ul);
  }
  // Row 6067: Futures across the fleet: what dies for sure, what is likely, what is safe for now, what breaks first.
  if (report.futures) body.append(renderFutures(report.futures, { heading: 'Futures across the fleet', level: 'h3' }));
  // Row 6047: Vendor health across the fleet, the most at risk first.
  if (report.vendors && report.vendors.length) {
    body.append(el('h3', { title: 'The companies behind the APIs and SDKs your projects call, checked once a week in public filings and company signals' }, 'Vendor health'));
    const ul = el('ul', { class: 'vendor-list' });
    const cls = { healthy: 'ok', watch: 'behind', at_risk: 'scheduled', unknown: 'unknown' };
    for (const v of report.vendors) {
      const li = el('li');
      li.append(el('span', { class: `st st-${cls[v.tier] || 'unknown'}`, title: v.tip }, v.label), document.createTextNode(' '), el('strong', {}, v.name), document.createTextNode(` (${v.domain}), used by ${v.projects.join(', ')}`));
      (v.signals || []).slice(0, 4).forEach((s, k) => {
        li.append(document.createTextNode(`${k ? '; ' : ': '}${s.label}${s.date ? ` ${s.date}` : ''} `));
        if (s.url) li.append(el('a', { href: s.url, target: '_blank', rel: 'noopener nofollow', title: 'The public record behind this sign, in a new tab' }, 'Record'));
      });
      if (v.replacement) { li.append(document.createTextNode('. Named replacement: ')); li.append(el('a', { href: v.replacement.url, target: '_blank', rel: 'noopener nofollow', title: `A replacement on record${v.replacement.for ? ` for ${v.replacement.for}` : ''}` }, v.replacement.name)); }
      ul.append(li);
    }
    body.append(ul, el('p', { class: 'muted small' }, 'Signals, not an announcement: nothing here says a vendor is closing.'));
  }
}

function showBrand(b) {
  $('brand-company').value = b.company || '';
  $('brand-accent').value = b.accent || '#0969da';
  $('brand-logo-now').hidden = !b.has_logo;
  if (b.has_logo) $('brand-logo-img').src = b.logo_url;
  $('fleet-share').textContent = b.share_url ? 'Turn off share link' : 'Make share link';
  $('fleet-share').title = b.share_url ? 'Stop the read-only link: anyone who opens it gets "not shared" from now on' : 'Make a read-only link anyone can open without signing in; turn it off and the link stops working at once';
  $('fleet-share-row').hidden = !b.share_url;
  if (b.share_url) { $('fleet-share-url').href = b.share_url; $('fleet-share-url').textContent = b.share_url; }
  shareOn = Boolean(b.share_url);
}
let shareOn = false;

async function load() {
  $('fleet-status').textContent = 'Loading...';
  const r = await callApi(window, 'GET', `${API}/fleet`);
  if (!r.ok) { $('fleet-status').textContent = r.status === 401 ? 'Sign in first: the Fleet report covers the projects in your account.' : r.error; return; }
  $('fleet-status').textContent = `Built from your projects' last checks on ${r.data.report.generated_on}.`;
  render(r.data.report);
  showBrand(r.data.brand);
}

// The logo is drawn here: a PNG for pages and a JPEG on white for PDFs (a PDF shows a JPEG as it is). SVG is never sent.
function readImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    img.src = url;
  });
}
const toB64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 1) s += String.fromCharCode(b[i]); return btoa(s); };
async function drawLogo(file) {
  const img = await readImage(file);
  const w0 = img.naturalWidth || 600;
  const h0 = img.naturalHeight || 200;
  const scale = Math.min(1, 800 / w0, 400 / h0, file.type === 'image/svg+xml' ? 4 : 1);
  const w = Math.max(1, Math.round(w0 * (file.type === 'image/svg+xml' ? Math.min(800 / w0, 400 / h0) : scale)));
  const h = Math.max(1, Math.round(h0 * (w / w0)));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  const png = await new Promise((res) => c.toBlob(res, 'image/png'));
  const j = document.createElement('canvas');
  j.width = w; j.height = h;
  const gj = j.getContext('2d');
  gj.fillStyle = '#ffffff'; gj.fillRect(0, 0, w, h); gj.drawImage(img, 0, 0, w, h);
  let jpg = await new Promise((res) => j.toBlob(res, 'image/jpeg', 0.9));
  if (jpg && jpg.size > LOGO_MAX) jpg = await new Promise((res) => j.toBlob(res, 'image/jpeg', 0.7));
  if (!png || !jpg || png.size > LOGO_MAX || jpg.size > LOGO_MAX) throw new Error('too big');
  return { logo_png: await toB64(png), logo_jpg: await toB64(jpg) };
}

async function save(ev, extra = {}) {
  if (ev) ev.preventDefault();
  const body = { company: $('brand-company').value.trim(), accent: $('brand-accent').value, ...extra };
  const f = $('brand-logo').files && $('brand-logo').files[0];
  if (f && !extra.remove_logo) {
    if (f.size > LOGO_MAX) { $('brand-result').textContent = 'The logo is over 200 KB. Choose a smaller PNG or SVG.'; return; }
    if (!/^image\/(png|svg\+xml)$/.test(f.type) && !/\.(png|svg)$/i.test(f.name)) { $('brand-result').textContent = 'Choose a PNG or SVG file.'; return; }
    try { Object.assign(body, await drawLogo(f)); } catch { $('brand-result').textContent = 'That logo could not be read. Choose a PNG or SVG file up to 200 KB.'; return; }
  }
  $('brand-save').disabled = true;
  $('brand-result').textContent = 'Saving...';
  const r = await callApi(window, 'POST', `${API}/brand`, body);
  $('brand-save').disabled = false;
  $('brand-result').textContent = r.ok ? 'Saved. The next PDF and the shared page use it.' : r.error;
  if (r.ok) { $('brand-logo').value = ''; showBrand(r.data.brand); }
}

$('fleet-btn').addEventListener('click', () => ($('fleet-drawer').hidden ? open() : close()));
$('fleet-close').addEventListener('click', close);
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('fleet-drawer').hidden) close(); });
$('brand-form').addEventListener('submit', (ev) => save(ev));
$('brand-logo-remove').addEventListener('click', () => save(null, { remove_logo: true }));
$('fleet-share').addEventListener('click', async () => {
  const r = await callApi(window, 'POST', `${API}/fleet/share`, { on: !shareOn });
  if (r.ok) showBrand(r.data.brand); else $('fleet-status').textContent = r.error;
});

// "Start free" on /for-agencies lands here with ?open=fleet. Signed out, the sign-in form sends that on, so the link in
// the email comes back to /projects/?open=fleet; once the account shows, the drawer opens. Nothing is stored in the browser.
const params = new URLSearchParams(location.search);
function maybeOpen() {
  if (params.get('open') !== 'fleet' || $('account').hidden) return false;
  history.replaceState(null, '', location.pathname + location.hash);
  open();
  return true;
}
if (!maybeOpen()) {
  const mo = new MutationObserver(() => { if (maybeOpen()) mo.disconnect(); });
  mo.observe($('account'), { attributes: true, attributeFilter: ['hidden'] });
}
