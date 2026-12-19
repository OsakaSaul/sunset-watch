// Scriptsold Scan v0.2.0 (rows 5884-5885, 2026-12-19). One box that unites Resurrect (find dead and dying APIs in
// pasted code, with replacement code) and Sunset Watch (an email before a shutdown).
// The pasted code never leaves this page: detection runs here, on a copy of the Resurrect engine (public/scan/engine,
// copied from the scriptsold repo, which stays frozen until the Kiroween results). The only request this page makes
// with user input is "Watch this": the API's id and the email address, nothing else.
import { detect } from './engine/detect.js';
import { emitJs, emitPy, emitCurl } from './engine/emit.js';
import { callApi, loadJson } from '/scan/lib/api.js';
import { parseManifest } from './manifests.js';
import { dependencyResults } from './deps-ui.js';
import { websiteResults } from './site-ui.js';

const $ = (id) => document.getElementById(id);
let watchRegistry = null;   // Sunset Watch list: every API we track (detection + the ids "Watch this" sends)
let fixRegistry = null;     // Resurrect list: endpoints with a drop-in replacement


const STATUS = {
  ended: { word: 'Ended', tip: 'The vendor shut this down.', cls: 'st-ended', date: (d) => `shut down on ${d}` },
  scheduled: { word: 'Scheduled', tip: 'The vendor announced an end date that has not come yet.', cls: 'st-scheduled', date: (d) => `ends on ${d}` },
  moved: { word: 'Moved', tip: 'The vendor moved this into another product; no end date was published.', cls: 'st-moved', date: (d) => (d ? `moved, notice dated ${d}` : 'moved, no end date published') },
  deprecated: { word: 'Deprecated', tip: 'The vendor marked this deprecated; it still answers for now.', cls: 'st-scheduled', date: (d) => (d ? `deprecated since ${d}` : 'deprecated') },
};

async function load() {
  if (watchRegistry && fixRegistry) return;
  [watchRegistry, fixRegistry] = await Promise.all([loadJson(window, '/scan/registry.json'), loadJson(window, '/scan/engine/resurrect-registry.json')]);
}

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

// Group detector hits by API: lines and endpoints.
function group(code) {
  const byApi = new Map();
  for (const hit of detect(code, watchRegistry)) {
    const g = byApi.get(hit.apiId) || { apiId: hit.apiId, lines: [], endpointIds: new Set(), evidence: [] };
    if (hit.line !== undefined && hit.line !== null) g.lines.push(Number(hit.line) + 1);
    if (hit.endpointId) g.endpointIds.add(hit.endpointId);
    for (const e of hit.evidence || []) if (!g.evidence.includes(e)) g.evidence.push(e);
    byApi.set(hit.apiId, g);
  }
  return [...byApi.values()];
}

function codeTabs(api, ep) {
  const box = el('div', { class: 'tabs' });
  const name = el('p', { class: 'tabs-title' }, `Replacement for ${ep.name}`);
  const bar = el('div', { class: 'tab-bar', role: 'tablist', 'aria-label': `Replacement code for ${ep.name}` });
  const pre = el('pre', { class: 'code', tabindex: '0' });
  const codeEl = el('code');
  pre.append(codeEl);
  const langs = [['JavaScript', () => emitJs(api, ep)], ['Python', () => emitPy(api, ep)], ['curl', () => emitCurl(api, ep)]];
  const buttons = [];
  const show = (i) => {
    buttons.forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
    try { codeEl.textContent = langs[i][1](); } catch { codeEl.textContent = 'This replacement could not be written for this language.'; }
  };
  langs.forEach(([label], i) => {
    const b = el('button', { type: 'button', role: 'tab', class: 'tab', title: `Show the replacement in ${label}`, 'aria-label': `${label}: show the replacement in ${label}` }, label);
    b.addEventListener('click', () => show(i));
    buttons.push(b);
    bar.append(b);
  });
  const copy = el('button', { type: 'button', class: 'btn-quiet copy', title: 'Copy the code shown to the clipboard', 'aria-label': 'Copy: copy the code shown to the clipboard' }, 'Copy');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(codeEl.textContent); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select and copy by hand'; }
    setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
  });
  bar.append(copy);
  box.append(name, bar, pre);
  show(0);
  return box;
}

function card(g) {
  const api = watchRegistry.apis.find((a) => a.id === g.apiId);
  if (!api) return null;
  const fixApi = (fixRegistry.apis || []).find((a) => a.id === api.id);
  const node = $('card-tpl').content.firstElementChild.cloneNode(true);
  const st = STATUS[api.status] || STATUS.ended;
  node.querySelector('.finding-name').textContent = api.name;
  const badge = node.querySelector('.st');
  badge.textContent = st.word;
  badge.title = st.tip;
  badge.classList.add(st.cls);
  node.querySelector('.finding-date').textContent = st.date(api.date);
  const notice = node.querySelector('.finding-notice');
  if (api.source?.url) { notice.href = api.source.url; notice.setAttribute('aria-label', `Vendor notice for ${api.name}, opens in a new tab`); } else notice.remove();
  const lines = [...new Set(g.lines)].sort((a, b) => a - b);
  node.querySelector('.finding-where').textContent = `Found ${lines.length ? `on line ${lines.join(', ')}` : 'in your code'}${g.evidence.length ? ` (${g.evidence.slice(0, 3).join(', ')})` : ''}. ${api.summary || ''}`;

  // Replacement code: the endpoints the code calls that have a drop-in; if the code only imports the library, every
  // endpoint of that API that has one.
  const box = node.querySelector('.finding-code');
  const eps = (fixApi?.endpoints || []).filter((e) => e.mapping && (g.endpointIds.size === 0 || g.endpointIds.has(e.id)));
  if (eps.length) for (const ep of eps) box.append(codeTabs(fixApi, ep));
  else box.append(el('p', { class: 'muted' }, 'No drop-in replacement yet. The vendor notice names the official way forward.'));

  // Watch this: only the API id and the email address are sent.
  const open = node.querySelector('.watch-open');
  const form = node.querySelector('.watch-form');
  const result = node.querySelector('.watch-result');
  open.setAttribute('aria-label', `Watch this: email me before ${api.name} changes`);
  open.addEventListener('click', () => { form.hidden = false; open.hidden = true; form.querySelector('.watch-email').focus(); });
  node.querySelector('.watch-cancel').addEventListener('click', () => { form.hidden = true; open.hidden = false; result.textContent = ''; });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = form.querySelector('.watch-email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { result.textContent = 'Enter a valid email address, for example name@example.com.'; return; }
    result.textContent = 'Sending...';
    const r = await callApi(window, 'POST', '/scan/api/subscribe', { email, services: [api.id] });
    result.textContent = r.ok ? `Check ${email}: open the link in the email we just sent to start watching ${api.name}.` : r.error;
  });
  return node;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Everything to scan: the box (if filled) and every chosen file. Read here; nothing is uploaded.
async function sources() {
  const out = [];
  const text = $('code').value;
  if (text.trim()) out.push({ name: '', text });
  for (const f of $('files').files || []) {
    if (f.size > MAX_FILE_BYTES) { out.push({ name: f.name, text: '', tooBig: true }); continue; }
    out.push({ name: f.name, text: await f.text() });
  }
  return out;
}

async function run(ev) {
  if (ev) ev.preventDefault();
  const out = $('findings');
  out.replaceChildren();
  $('results').hidden = false;
  const address = $('site').value.trim();
  const items = await sources();
  if (!items.length && !address) { $('summary').textContent = 'Paste code or a dependency file, choose files, or enter a website address first.'; return; }
  try { await load(); } catch { $('summary').textContent = 'The list of APIs did not load. Reload the page and try again.'; return; }
  const manifests = [];
  const notes = [];
  let code = '';
  for (const it of items) {
    if (it.tooBig) { notes.push(`${it.name} is over 5 MB and was skipped.`); continue; }
    const m = parseManifest(it.name, it.text);
    if (m) manifests.push({ file: it.name || `pasted ${m.kind}`, ...m });
    else code += `${it.text}\n`;
  }
  const parts = [];
  if (code.trim()) {
    const cards = group(code).map(card).filter(Boolean);
    parts.push(cards.length ? `${cards.length} API${cards.length === 1 ? '' : 's'} in your code shut down, will shut down or moved.` : `No dead or dying API in your code among the ${watchRegistry.apis.length} we track.`);
    out.append(...cards);
  }
  $('summary').textContent = [...parts, ...notes].join(' ');
  if (address) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    try {
      out.append(await websiteResults(address, (t) => { status.textContent = t; }));
      status.remove();
    } catch (e) { status.textContent = e.message; }
  }
  if (manifests.length) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    const { section } = await dependencyResults(manifests, watchRegistry, (t) => { status.textContent = t; });
    status.remove();
    out.append(section);
  }
}

$('scan-form').addEventListener('submit', run);
$('example-btn').addEventListener('click', async () => {
  try { $('code').value = (await loadJson(window, '/scan/example.json')).code; } catch { return; }
  run();
});
$('clear-btn').addEventListener('click', () => { $('code').value = ''; $('files').value = ''; $('site').value = ''; $('findings').replaceChildren(); $('results').hidden = true; $('code').focus(); });
