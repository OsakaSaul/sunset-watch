// Scriptsold Scan v0.3.0 (rows 5884-5885, 5894, 2026-12-19). One box that unites Resurrect (find dead and dying APIs in
// pasted code, with replacement code) and Sunset Watch (an email before a shutdown).
// The pasted code never leaves this page: detection runs here, on a copy of the Resurrect engine (public/scan/engine,
// copied from the scriptsold repo, which stays frozen until the Kiroween results). The only request this page makes
// with user input is "Watch this": the API's id and the email address, nothing else.
import { detect, modelRegistry, MODEL_ONLY_FILE, PLAIN_CONFIG_FILE } from './engine/detect.js';
import { emitJs, emitPy, emitCurl } from './engine/emit.js';
import { callApi, loadJson } from '/scan/lib/api.js';
import { parseManifest } from './manifests.js';
import { dependencyResults } from './deps-ui.js';
import { websiteResults } from './site-ui.js';
import { GITLAB_ENTRIES, LIMITS, parseRepoUrl, readRepo, blobUrl, treeUrl, shareUrl, projectTarget, repoLabel, hostName } from './repo.js';   // rows 6032, 6046: GitHub, GitLab, Bitbucket, Azure DevOps
import { vulnResults } from './vulns-ui.js';
import { snippet, foundCall, whyDead, sideBySide, unfillable, optionsList, runTest } from './card-extra.js';
import { saveBlock } from './save-project.js';
import { estimateApi, estimateBlock, projectTotal, sitesOf, RULES } from './estimate.js';
import { riskScore, pageItems } from './score.js';
import { firstFix, endsSoon } from './first-fix.js';   // row 6848: the one thing to do first
import { readInput, readingLine } from './read-input.js';   // row 6846: one box

const $ = (id) => document.getElementById(id);
let watchRegistry = null;   // Sunset Watch list: every API we track (detection + the ids "Watch this" sends)
let fixRegistry = null;     // Resurrect list: endpoints with a drop-in replacement
let optionTable = null;     // Row 5896: replacement options per API (public/scan/replacements.json)


const STATUS = {
  ended: { word: 'Ended', tip: 'The vendor shut this down.', cls: 'st-ended', date: (d) => `shut down on ${d}` },
  scheduled: { word: 'Scheduled', tip: 'The vendor announced an end date that has not come yet.', cls: 'st-scheduled', date: (d) => `ends on ${d}` },
  moved: { word: 'Moved', tip: 'The vendor moved this into another product; no end date was published.', cls: 'st-moved', date: (d) => (d ? `moved, notice dated ${d}` : 'moved, no end date published') },
  deprecated: { word: 'Deprecated', tip: 'The vendor marked this deprecated; it still answers for now.', cls: 'st-scheduled', date: (d) => (d ? `deprecated since ${d}` : 'deprecated') },
};

async function load() {
  if (watchRegistry && fixRegistry && optionTable) return;
  [watchRegistry, fixRegistry, optionTable] = await Promise.all([loadJson(window, '/scan/registry.json'), loadJson(window, '/scan/engine/resurrect-registry.json'), loadJson(window, '/scan/replacements.json').catch(() => ({ apis: {} }))]);
}

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

// Group detector hits by API: where (file and line) and endpoints. files: [{ path, text }] (path '' for the box).
function group(files) {
  const byApi = new Map();
  for (const f of files) {
    let hits = [];
    try { hits = detect(f.text, f.path && MODEL_ONLY_FILE.test(f.path) ? modelRegistry(watchRegistry) : watchRegistry, { plain: Boolean(f.path && PLAIN_CONFIG_FILE.test(f.path)) }); } catch { hits = []; }   // row 6228: JSON for model ids only
    for (const hit of hits) {
      const g = byApi.get(hit.apiId) || { apiId: hit.apiId, lines: [], locs: [], snips: [], endpointIds: new Set(), evidence: [] };
      if (hit.line !== undefined && hit.line !== null) {
        const line = Number(hit.line) + 1;
        g.lines.push(line);
        g.locs.push({ path: f.path, line });
        // Row 5896: the exact call, with the lines around it (the first 2 places).
        if (g.snips.length < 2 && !g.snips.some((x) => x.path === f.path && x.line === line)) { const sn = snippet(f.text, line); if (sn) g.snips.push({ path: f.path, ...sn }); }
      }
      if (hit.endpointId) g.endpointIds.add(hit.endpointId);
      if (hit.finding && !g.finding) g.finding = hit.finding;   // row 5992: an AI model retirement's sentence
      for (const e of hit.evidence || []) if (!g.evidence.includes(e)) g.evidence.push(e);
      byApi.set(hit.apiId, g);
    }
  }
  return [...byApi.values()];
}

// Row 5894: "Found in src/a.js line 12" with each place a link to that line on GitHub (first 8 places).
function whereRepo(node, g, repo, api) {
  const p = node.querySelector('.finding-where');
  p.textContent = 'Found in ';
  const seen = new Set();
  const locs = g.locs.filter((l) => { const k = `${l.path}:${l.line}`; if (seen.has(k)) return false; seen.add(k); return true; });
  locs.slice(0, 8).forEach((l, i) => {
    if (i) p.append(document.createTextNode(', '));
    p.append(el('a', { href: blobUrl(repo, l.path, l.line), target: '_blank', rel: 'noopener', class: 'mono', title: `Open ${l.path} at line ${l.line} on ${hostName(repo)} in a new tab` }, `${l.path} line ${l.line}`));
  });
  if (locs.length > 8) p.append(document.createTextNode(` and ${locs.length - 8} more places`));
  p.append(document.createTextNode(`. ${api.summary || ''}`));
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

function card(g, repo = null) {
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
  if (repo && g.locs.length) whereRepo(node, g, repo, api);
  else if (g.finding) node.querySelector('.finding-where').textContent = `Line ${lines.join(', ')}: ${g.finding}`;
  else node.querySelector('.finding-where').textContent = `Found ${lines.length ? `on line ${lines.join(', ')}` : 'in your code'}${g.evidence.length ? ` (${g.evidence.slice(0, 3).join(', ')})` : ''}. ${api.summary || ''}`;

  // Replacement code: the endpoints the code calls that have a drop-in; if the code only imports the library, every
  // endpoint of that API that has one.
  const box = node.querySelector('.finding-code');
  const eps = (fixApi?.endpoints || []).filter((e) => e.mapping && (g.endpointIds.size === 0 || g.endpointIds.has(e.id)));
  // Row 5896: the exact call, why it is dead, old beside new, the fields that cannot be filled, the options and a test.
  const options = optionTable?.apis?.[api.id] || [];
  const fox = options.find((o) => o.kind === 'foxapis');
  const found = foundCall(g.snips, repo ? (s) => blobUrl(repo, s.path, s.line) : null);
  box.append(whyDead(api, st.date(api.date).replace(/^./, (c) => c.toUpperCase())));
  // Row 5950: how much work moving off it is (rules and counts; the reasons open below the band).
  const sites = repo && g.locs.length ? sitesOf(g.locs) : { files: 1, lines: new Set(g.lines).size || 1 };
  node.estimate = estimateApi({ status: api.status, date: api.date || null, sites, options, dropIn: eps.length > 0, files: repo ? g.locs.map((l) => l.path) : [] }, new Date().toISOString().slice(0, 10));
  node.estimateKey = `api:${api.id}`;
  // Row 6848: what the top of a repository result needs. A drop-in only when every endpoint found has one, as Fix-it needs.
  const calls = [...g.endpointIds];
  const lang = eps.length && /\.(py|ipynb)$/.test(g.locs[0]?.path || '') ? emitPy : emitJs;
  let newCall = null;
  try { newCall = eps.length ? lang(fixApi, eps[0]) : null; } catch { newCall = null; }
  node.first = { id: api.id, name: api.name, status: api.status, date: api.date || null, at: g.locs[0] || null, instead: options.find((o) => o.kind === 'successor')?.name || null, dateText: st.date(api.date), dropIn: eps.length > 0 && calls.length > 0 && calls.every((id) => eps.some((e) => e.id === id)), code: newCall, model: api.retirement?.replacement?.[0] || null };
  box.append(estimateBlock(node.estimate));
  const newCode = el('div', {});
  if (eps.length) for (const ep of eps) newCode.append(codeTabs(fixApi, ep));
  else if (api.retirement) newCode.append(el('p', { class: 'muted' }, api.retirement.replacement.length ? `Change the model id to ${api.retirement.replacement.join(' or ')}${api.retirement.firstNamed ? '' : ', the replacement the notice names'}, and run your tests before the date.${api.retirement.firstNamed ? ` ${api.retirement.firstNamed}` : ''}` : api.retirement.firstNamed || 'The notice names no replacement model id: pick a current model from the vendor list.'));
  else newCode.append(el('p', { class: 'muted' }, options.length ? 'No drop-in code for this one yet: the options below say what replaces it.' : 'No drop-in replacement yet. The vendor notice names the official way forward.'));
  box.append(sideBySide(found, newCode));
  // The fields that cannot be filled: from the endpoint the code calls when it has a table, else from the best FoxAPIs match.
  const epFox = eps.length && fox ? { ...fox, missing: (eps[0].mapping.result?.fieldMap || []).filter((r) => r.rule === 'null').map((r) => ({ field: r.old, why: r.reason || r.note || '' })) } : fox;
  const gap = unfillable(epFox);
  if (gap) box.append(gap);
  // Row 7292: the page that writes the change for this one.
  const patchPage = api.id === 'google-custom-search' ? '/google-custom-search/' : /^openai-(tts-1|whisper-1|gpt-4o-(mini-)?(tts|transcribe))/.test(api.id) ? '/openai-tts-whisper/' : /^openai-(gpt-image-(1|2)(-|$)|chatgpt-image)/.test(api.id) && !/2-[56]/.test(api.id) ? '/openai-gpt-image-2/' : /^openai-gpt-4(o|-1)(-mini)?$/.test(api.id) ? '/gpt-4o/' : api.id === 'firebase-dynamic-links' ? '/firebase-dynamic-links/' : /^vertex-gemini-3-[67]-flash$/.test(api.id) ? '/gemini-flash-vertex/' : '';   // the second one: row 7306
  if (patchPage === '/gemini-flash-vertex/') box.append(el('p', {}, 'Only on Google Cloud (Vertex AI). With an API key this name goes on.'));   // row 7309
  if (patchPage) {
    const go = el('p');
    go.append(el('a', { href: patchPage, title: 'Every line that calls it, and a finished change to copy for your language' }, 'Get the finished change for your code'));   // row 7310: el() takes text only; the link stood there as plain text
    box.append(go);
  }
  const opts = optionsList(options, api.name);
  if (opts) box.append(opts);
  const testOpt = fox && eps.length ? { ...fox, endpoint: { ...fox.endpoint, path: eps[0].mapping.foxapis.path, method: eps[0].mapping.foxapis.method, async: Boolean(eps[0].mapping.async || eps[0].mapping.result?.kind === 'snapshot'), sample: eps[0].mapping.foxapis.path === fox.endpoint.path ? fox.endpoint.sample : (optionTable?.samples?.[eps[0].mapping.foxapis.path] || null) } } : fox;
  const test = runTest(testOpt, { repo: Boolean(repo) });
  if (test) box.append(test);

  // Watch this: only the API id and the email address are sent.
  const open = node.querySelector('.watch-open');
  // Row 5992: a model that is already retired has nothing left to watch.
  if (api.retirement && api.status !== 'scheduled') { node.querySelector('.watch-form').remove(); open.remove(); return node; }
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

// Row 5950: the total for everything on the page, one estimate per API or dependency (the first one seen).
function totalLine(estimates) {
  const seen = new Set();
  const list = estimates.filter((x) => x && x.e && !seen.has(x.key) && seen.add(x.key)).map((x) => x.e);
  const t = projectTotal(list);
  return t ? el('p', { class: 'estimate-total', title: RULES }, t.text) : null;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Everything to scan: the box (if filled) and every chosen file. Read here; nothing is uploaded.
async function sources() {
  const out = [];
  const text = $('code').value;
  if (text.trim() && reading().kind === 'code') out.push({ name: '', text });
  for (const f of $('files').files || []) {
    if (f.size > MAX_FILE_BYTES) { out.push({ name: f.name, text: '', tooBig: true }); continue; }
    out.push({ name: f.name, text: await f.text() });
  }
  return out;
}

// Row 5929: count the start by the page it was started from; row 6846: with the kind of scan, how it ended and the seconds
// it took. Counts only: never the code, the address or a name.
const COUNT_PAGE = /^\/repo\//.test(location.pathname) ? '/scan/' : location.pathname.replace(/\/?$/, '/');
function count(kind, step, seconds) {
  return callApi(window, 'POST', '/scan/api/start', { from: COUNT_PAGE, kind, step, ...(seconds === undefined ? {} : { seconds }) }).catch(() => {});
}

// Row 6846: what the box holds. forced is the visitor's own choice ("Treat it as code"), dropped when the text changes.
let forced = null;
function reading() {
  const r = readInput($('code').value);
  if (r.kind === 'empty' || !forced) return r;
  return { ...r, kind: forced, value: forced === 'code' ? $('code').value : r.value.trim() };
}
function showReading() {
  const box = $('box-read');
  const line = readingLine(reading(), readInput($('code').value).kind);
  box.replaceChildren();
  box.hidden = !line;
  if (!line) return;
  box.append(document.createTextNode(`${line.text} `));
  if (!line.other) return;
  const b = el('button', { type: 'button', class: 'linkish', title: { code: 'Scan the text itself for dead and dying APIs, in this page', website: 'Read this as a website address and scan that page', repository: 'Read this as the address of a public repository and scan its files' }[line.other] }, line.offer);
  b.addEventListener('click', () => { forced = line.other; showReading(); $('scan-btn').focus(); });
  box.append(b);
}
// The box shows two lines and grows with pasted code, up to twelve.
function fitBox() { $('code').rows = Math.min(12, Math.max(2, $('code').value.split('\n').length)); }
function setBox(text, kind = null) { $('code').value = text; forced = kind; fitBox(); showReading(); }
function showFiles() {
  const names = [...($('files').files || [])].map((f) => f.name);
  $('files-chosen').textContent = names.length ? `${names.length === 1 ? names[0] : `${names.length} files (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', ...' : ''})`} chosen. Press Scan.` : '';
}

let busy = false;
async function run(ev, as = null) {
  if (ev) ev.preventDefault();
  if (busy) return;
  const r = reading();
  const hasFiles = Boolean($('files').files?.length);
  if (r.kind === 'empty' && !hasFiles) { $('box-read').textContent = 'Paste code, a repository address or a website first, or choose files.'; $('box-read').hidden = false; $('code').focus(); return; }
  $('findings').replaceChildren();
  $('first-fix')?.remove();
  $('ends-soon')?.remove();
  $('results').hidden = false;
  if ($('example')) $('example').hidden = true;   // the example stays until the visitor scans something
  const kind = as || (r.kind === 'empty' ? 'code' : r.kind);
  const started = Date.now();
  busy = true;
  $('scan-btn').disabled = true;
  $('summary').textContent = 'Scanning...';
  count(kind, 'started');
  let ok = false;
  try {
    ok = r.kind === 'repository' ? await runRepo(r.value) : await runBox(r.kind === 'website' ? r.value : '');
  } catch { $('summary').textContent = 'The scan stopped before it finished. Try again.'; } finally {
    busy = false;
    $('scan-btn').disabled = false;
  }
  count(kind, ok ? 'finished' : 'failed', (Date.now() - started) / 1000);
}

// Code, dependency files and a website. -> true when the scan finished.
async function runBox(address) {
  const out = $('findings');
  let ok = true;
  const items = await sources();
  try { await load(); } catch { $('summary').textContent = 'The list of APIs did not load. Reload the page and try again.'; return false; }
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
  const pageEstimates = [];
  const riskSlot = el('div');
  const totalSlot = el('div');
  out.append(riskSlot, totalSlot);
  let codeGroups = [];
  if (code.trim()) {
    codeGroups = group([{ path: '', text: code }]);
    const cards = codeGroups.map((g) => card(g)).filter(Boolean);
    pageEstimates.push(...cards.map((c) => ({ key: c.estimateKey, e: c.estimate })));
    parts.push(cards.length ? `${cards.length} API${cards.length === 1 ? '' : 's'} in your code shut down, will shut down or moved.` : `No dead or dying API in your code among the ${watchRegistry.apis.length} we track.`);
    out.append(...cards);
  }
  $('summary').textContent = [...parts, ...notes].join(' ');
  if (code.trim() && !manifests.length) riskSlot.append(riskBlock(pageRisk(codeGroups, null, null, []), 10));
  if (address) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    try {
      out.append(await websiteResults(address, (t) => { status.textContent = t; }));
      status.remove();
      out.append(saveBlock({ kind: 'site', target: address }, 'this website', count, COUNT_PAGE));
    } catch (e) { status.textContent = e.message; ok = false; }
  }
  if (manifests.length) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    const { section, findings, answers } = await dependencyResults(manifests, watchRegistry, (t) => { status.textContent = t; }, { replacements: optionTable });
    out.append(section);
    // The same vulnerability check as a repository scan, so a file scores the same here, in the CLI and in MCP (row 6005).
    const vul = await vulnResults(manifests, (t) => { status.textContent = t; });
    out.append(vul.section);
    status.remove();
    riskSlot.append(riskBlock(pageRisk(codeGroups, answers, vul.answers, manifests), 10));
    pageEstimates.push(...findings.map((f) => ({ key: f.estimateKey, e: f.estimate })));
    const packages = manifests.flatMap((m) => m.packages).slice(0, 400);
    const runtimes = manifests.flatMap((m) => m.runtimes).map((r) => ({ product: r.product, version: r.version })).slice(0, 50);
    out.append(saveBlock({ kind: 'manifest', files: [...new Set(manifests.map((m) => m.file))].slice(0, 40), packages, runtimes }, 'these dependency files', count, COUNT_PAGE));
  }
  const tl = totalLine(pageEstimates);
  if (tl) totalSlot.append(tl);
  return ok;
}

$('scan-form').addEventListener('submit', (ev) => run(ev));
$('code').addEventListener('input', () => { forced = null; fitBox(); showReading(); });
// Enter sends an address, as in any address box; in code it stays a new line.
$('code').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || !['repository', 'website'].includes(reading().kind)) return;
  run(ev);
});
$('files').addEventListener('change', showFiles);
$('example-btn')?.addEventListener('click', async () => {
  try { setBox((await loadJson(window, '/scan/example.json')).code, 'code'); } catch { return; }
  $('files').value = '';
  showFiles();
  await run(null, 'example');
  $('results').scrollIntoView({ block: 'start' });
});
$('clear-btn').addEventListener('click', () => { setBox(''); $('files').value = ''; showFiles(); $('findings').replaceChildren(); $('first-fix')?.remove(); $('ends-soon')?.remove(); $('results').hidden = true; if ($('example')) $('example').hidden = false; $('code').focus(); });
fitBox();
showReading();
count('page', 'opened');

// ---- Row 5894: a public GitHub repository; row 6032: or a public GitLab project ----
// Row 6005: one risk score per scan, from riskScore() in score.js (the same function as the CLI and the MCP tool).
// apiGroups: the APIs found in code; dep / vul: the answers of dependencyResults and vulnResults.
function pageRisk(apiGroups, dep, vul, manifests) {
  const apis = apiGroups.map((g) => watchRegistry.apis.find((a) => a.id === g.apiId)).filter(Boolean);
  return riskScore(pageItems({ apis, dep, vul, manifests, names: PRODUCT_WORDS }));
}
const PRODUCT_WORDS = { nodejs: 'Node.js', python: 'Python', ruby: 'Ruby', php: 'PHP', go: 'Go', 'eclipse-temurin': 'Java (Temurin)', django: 'Django', rails: 'Rails', laravel: 'Laravel', react: 'React', angularjs: 'AngularJS', nextjs: 'Next.js' };
const RULE_WORD = { 'api-ended': 'Ended', kev: 'Exploited', 'runtime-ended': 'Ended', critical: 'Critical', high: 'High', 'api-scheduled': 'Scheduled', 'runtime-scheduled': 'Ending', medium: 'Vulnerable', deprecated: 'Deprecated', 'api-moved': 'Moved', low: 'Low', behind: 'Behind' };
const RULE_RED = new Set(['api-ended', 'kev', 'runtime-ended', 'critical']);
// The score, then the fix-first list: each finding with its points, most points first.
function riskBlock(risk, top) {
  const box = el('div', { class: 'risk' });
  const p = el('p', { class: 'risk-line' });
  p.append(el('strong', { class: 'risk-score' }, `Risk score ${risk.score}/100`), document.createTextNode(risk.lines.length ? ` (100 = nothing to fix; ${risk.points} point${risk.points === 1 ? '' : 's'} found). ` : ' (100 = nothing to fix). '));
  p.append(el('a', { href: '#risk-score', title: 'The points for each kind of finding' }, 'How it is worked out'));
  box.append(p);
  // Row 6848: a package that is only behind is no reason to act, so it is counted here and listed under its own folded line.
  const lines = risk.lines.filter((l) => l.rule !== 'behind');
  const late = risk.lines.length - lines.length;
  const latePoints = risk.lines.filter((l) => l.rule === 'behind').reduce((s, l) => s + l.points, 0);
  const lateLine = () => { if (late) box.append(el('p', { class: 'muted small' }, `${latePoints} of the points ${latePoints === 1 ? 'is' : 'are'} for ${late} package${late === 1 ? '' : 's'} that ${late === 1 ? 'is' : 'are'} behind but still ${late === 1 ? 'works' : 'work'}.`)); };
  if (!lines.length) { lateLine(); return box; }
  const shown = lines.slice(0, top);
  box.append(el('h3', {}, `Fix ${shown.length === 1 ? 'this' : `these ${shown.length}`} first`));
  const ol = el('ol', { class: 'fix-first' });
  for (const l of shown) {
    const li = el('li');
    li.append(el('span', { class: `st ${RULE_RED.has(l.rule) ? 'st-ended' : 'st-scheduled'}`, title: l.why }, RULE_WORD[l.rule] || l.rule), el('span', { class: 'mono risk-pts', title: `${l.points} of the 100 points` }, ` -${l.points} `), document.createTextNode(`${l.what}: ${l.why}`));
    ol.append(li);
  }
  box.append(ol);
  if (lines.length > shown.length) box.append(el('p', { class: 'muted small' }, `And ${lines.length - shown.length} more with fewer points (below).`));
  lateLine();
  return box;
}

// Row 6848: one sentence and one button at the top of a repository result.
function firstBlock(f, repo, target) {
  const box = el('div', { class: 'first-fix', id: 'first-fix' });
  box.append(el('p', { class: 'first-fix-line' }, f.text));
  if (f.state === 'clean') { box.append(saveBlock({ kind: 'repo', target: projectTarget(repo) }, 'this repository', count, COUNT_PAGE)); return box; }
  const p = el('p', { class: 'first-fix-act' });
  if (f.button === 'fixit') {
    const a = el('a', { class: 'btn', href: `/github/?repo=${encodeURIComponent(projectTarget(repo))}`, title: 'Scriptsold writes the change and opens a pull request that you read and merge. The next page says what it may do in your repository.' }, 'Make the fix for me');
    a.addEventListener('click', async (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) { count('repository', 'fix'); return; }
      ev.preventDefault();
      await Promise.race([count('repository', 'fix'), new Promise((r) => { setTimeout(r, 500); })]);
      location.assign(a.href);
    });
    p.append(a);
  } else if (f.button === 'copy') {
    const b = el('button', { type: 'button', class: 'btn', title: 'Copy it to the clipboard' }, 'Copy the fix');
    b.addEventListener('click', async () => {
      count('repository', 'fix_copy');
      try { await navigator.clipboard.writeText(f.copy); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy by hand'; }
      setTimeout(() => { b.textContent = 'Copy the fix'; }, 2000);
    });
    p.append(b);
    if (f.copy.length <= 160 && !f.copy.includes('\n')) p.append(' ', el('code', { class: 'mono first-fix-code' }, f.copy));
  } else {
    const b = el('button', { type: 'button', class: 'btn', title: 'Go to this finding below: where it is, its source and what replaces it' }, 'Show me where');
    b.addEventListener('click', () => { count('repository', 'fix_show'); const to = target || document.querySelector('#findings section'); to.scrollIntoView({ block: 'center' }); to.setAttribute('tabindex', '-1'); to.focus({ preventScroll: true }); });
    p.append(b);
  }
  box.append(p);
  if (f.note) box.append(el('p', { class: 'muted small' }, f.note));
  return box;
}

// Row 7124: an API that ends within a month has its own line under "Fix this first": what, when, where, what replaces it.
function soonBlock(list, repo) {
  const box = el('div', { class: 'first-fix', id: 'ends-soon' });
  for (const s of list) {
    box.append(el('p', { class: 'first-fix-line' }, s.text));
    const p = el('p', {});
    if (s.at) p.append(document.createTextNode('The call: '), el('a', { href: blobUrl(repo, s.at.path, s.at.line), target: '_blank', rel: 'noopener', class: 'mono', title: `Open ${s.at.path} at line ${s.at.line} on ${hostName(repo)} in a new tab` }, `${s.at.path} line ${s.at.line}`), document.createTextNode('. '));
    if (s.instead) p.append(document.createTextNode(`The vendor names ${s.instead} as the replacement. `));
    box.append(p);
    const act = el('p', { class: 'first-fix-act' });
    const b = el('button', { type: 'button', class: 'btn-quiet', title: 'Go to this finding below: every call, the vendor notice and the other replacements', 'aria-label': `Show the call and the replacements for ${s.name}` }, 'Show the call and the replacements');
    b.addEventListener('click', () => { count('repository', 'fix_show'); s.card.scrollIntoView({ block: 'start' }); s.card.setAttribute('tabindex', '-1'); s.card.focus({ preventScroll: true }); });
    act.append(b);
    box.append(act);
  }
  return box;
}

function shareBlock(repo, apiIds) {
  const box = el('div', { class: 'repo-share' });
  const url = `https://scriptsold.com${shareUrl(repo)}`;
  const p = el('p', {});
  p.append(document.createTextNode('Share these results: '));
  p.append(el('a', { href: shareUrl(repo), class: 'mono', title: 'A link that runs this scan again for whoever opens it' }, url));
  box.append(p);
  if (!apiIds.length) return box;
  // An email before any API this repository calls changes. Sends the API ids and the address only.
  // Row 6847: "Watch this, free" (the whole repository) comes first and is the filled button; this one follows the APIs alone.
  const form = el('form', { class: 'watch-form repo-watch', novalidate: '' });
  const label = el('label', { class: 'field-label' }, `Or follow only the ${apiIds.length === 1 ? 'API' : `${apiIds.length} APIs`} found here: an email before one shuts down or changes date`);
  const input = el('input', { type: 'email', class: 'watch-email', autocomplete: 'email', required: '', placeholder: 'name@example.com', title: `Sends only the ${apiIds.length} API name${apiIds.length === 1 ? '' : 's'} found and your address; we send a link to confirm first.` });
  label.append(input);
  const btn = el('button', { type: 'submit', class: 'btn-quiet', title: 'Send a confirmation link to this address', 'aria-label': 'Follow only these APIs: send a confirmation link' }, 'Follow only these APIs');
  const result = el('p', { class: 'watch-result', role: 'status' });
  form.append(label, btn, result);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { result.textContent = 'Enter a valid email address, for example name@example.com.'; return; }
    result.textContent = 'Sending...';
    const r = await callApi(window, 'POST', '/scan/api/subscribe', { email, services: apiIds });
    result.textContent = r.ok ? `Check ${email}: open the link in the email we just sent to start watching.` : r.error;
  });
  box.append(form);
  return box;
}

async function runRepo(input) {
  const out = $('findings');
  const summary = $('summary');
  const target = parseRepoUrl(input);
  if (!target) { summary.textContent = 'That is not a GitHub, GitLab, Bitbucket or Azure DevOps repository address. Use the form https://github.com/owner/repository, https://gitlab.com/group/project, https://bitbucket.org/workspace/repository or https://dev.azure.com/org/project/_git/repository.'; return false; }
  try { await load(); } catch { summary.textContent = 'The list of APIs did not load. Reload the page and try again.'; return false; }
  const started = Date.now();
  let repo;
  try { repo = await readRepo(window, target, (t) => { summary.textContent = t; }); } catch (e) { summary.textContent = e.message; return false; }
  const head = el('p', { class: 'muted' });
  head.append(el('a', { href: treeUrl(repo), target: '_blank', rel: 'noopener', class: 'mono', title: `Open the scanned commit on ${hostName(repo)} in a new tab` }, `${repoLabel(repo)} @ ${repo.sha.slice(0, 7)}`));
  head.append(document.createTextNode(` (${repo.ref}${repo.pushedAt ? `, last commit ${repo.pushedAt}` : ''}): ${repo.code.length} code files and ${repo.manifests.length} dependency files read.${repo.archived ? ' This repository is archived by its owner: abandoned.' : ''}${repo.truncated ? ` The repository is very large; only the first ${(repo.host === 'gitlab' ? GITLAB_ENTRIES : LIMITS.entries).toLocaleString('en-US')} entries were looked at.` : ''}${repo.skipped.over ? ` ${repo.skipped.over} files over the limit were left out; the ones most likely to call an outside service were read first.` : ''}${repo.skipped.big ? ` ${repo.skipped.big} large files were skipped.` : ''}${repo.failed ? ` ${repo.failed} files could not be read.` : ''}`));
  const topSlot = el('div');
  out.append(head, topSlot);

  const groups = group(repo.code);
  const order = { ended: 1, scheduled: 2, moved: 3, deprecated: 4 };
  groups.sort((a, b) => (order[watchRegistry.apis.find((x) => x.id === a.apiId)?.status] || 9) - (order[watchRegistry.apis.find((x) => x.id === b.apiId)?.status] || 9));
  const apiSection = el('section', { class: 'repo-apis', 'aria-labelledby': 'apis-h' });
  apiSection.append(el('h2', { id: 'apis-h' }, 'APIs in the code'));
  const cards = groups.map((g) => card(g, repo)).filter(Boolean);
  apiSection.append(cards.length ? el('p', { class: 'status-line' }, `${cards.length} API${cards.length === 1 ? '' : 's'} this code calls shut down, will shut down or moved.`) : el('p', {}, `No dead or dying API in the code among the ${watchRegistry.apis.length} we track.`));
  apiSection.append(...cards);
  out.append(apiSection);
  // Row 7124: shown as soon as the code is read; the package checks below can take a minute or two more.
  const showSoon = (not) => { $('ends-soon')?.remove(); const soon = endsSoon(cards.map((c) => ({ ...c.first, card: c })), new Date().toISOString().slice(0, 10), not); if (soon.length) summary.before(soonBlock(soon, repo)); };
  showSoon(null);
  if (repo.manifests.length) summary.textContent = `The code is read: ${cards.length} API${cards.length === 1 ? '' : 's'} found that ended, will end or moved (below). Now checking the packages in ${repo.manifests.length} dependency file${repo.manifests.length === 1 ? '' : 's'}...`;

  const manifests = [];
  for (const m of repo.manifests) {
    let parsed = null;
    try { parsed = parseManifest(m.path.split('/').pop(), m.text); } catch { parsed = null; }
    if (parsed) manifests.push({ file: m.path, ...parsed });
  }
  let depFindings = [];
  let depAnswers = null;
  let vulnAnswers = [];
  let vulnCount = 0;
  let depRows = new Map();
  let vulnRows = new Map();
  let read = { files: 0 };
  let gaps = Boolean(repo.truncated || repo.skipped?.over || repo.failed);
  if (manifests.length) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    const dep = await dependencyResults(manifests, watchRegistry, (t) => { status.textContent = t; }, { replacements: optionTable, repo: String(input || '').trim() });   // row 6257: upgrade links
    depFindings = dep.findings;
    depAnswers = dep.answers;
    depRows = dep.rows;
    read = dep.read;
    gaps = gaps || dep.gaps;
    // One "Fix these first" for the whole repository (at the top), not a second one for the dependencies.
    const own = dep.section.querySelector('.fix-first');
    if (own) { if (own.previousElementSibling?.tagName === 'H3') own.previousElementSibling.remove(); own.remove(); }
    // Each dependency file heading links to the file on its host.
    for (const h of dep.section.querySelectorAll('.file-h')) { const path = h.textContent; h.textContent = ''; h.append(el('a', { href: blobUrl(repo, path), target: '_blank', rel: 'noopener', title: `Open ${path} on ${hostName(repo)} in a new tab` }, path)); }
    out.append(dep.section);
    const vul = await vulnResults(manifests, (t) => { status.textContent = t; });
    vulnAnswers = vul.answers;
    vulnCount = vul.findings.length;
    vulnRows = vul.rows;
    gaps = gaps || vul.gaps;
    out.append(vul.section);
    status.remove();
  } else out.append(el('p', { class: 'muted' }, 'No dependency files found (package.json, requirements.txt, go.mod and the others).'));

  const tl = totalLine([...cards.map((c) => ({ key: c.estimateKey, e: c.estimate })), ...depFindings.map((f) => ({ key: f.estimateKey, e: f.estimate }))]);
  // Row 6848: the estimate counts APIs, runtimes and packages, not vulnerabilities, so it must not call a repository with some "optional".
  if (tl && vulnCount) tl.textContent = tl.textContent.replace('Nothing here has stopped working, so upgrading now is optional', 'The known vulnerabilities are not in this estimate; the rest still works');
  if (tl) topSlot.append(tl);
  const risk = pageRisk(groups, depAnswers, vulnAnswers, manifests);
  const f = firstFix({ risk, apis: cards.map((c) => c.first), runtimes: depAnswers?.runtimes || [], vul: vulnAnswers, manifests, names: PRODUCT_WORDS, locks: repo.locks || [], github: !repo.host || repo.host === 'github', read: { ...read, code: repo.code.length }, gaps });
  const at = { api: () => cards.find((c) => c.first.id === f.ref.key), runtime: () => depRows.get(`rt:${f.ref.key.replace(':', '@')}`), vuln: () => vulnRows.get(f.ref.key), package: () => depRows.get(f.ref.what.replace(/ \(pulled in by .*\)$/, '')) };
  summary.before(firstBlock(f, repo, f.ref ? at[f.ref.type]() : null));
  showSoon(f.ref?.type === 'api' ? f.ref.key : null);
  topSlot.append(riskBlock(risk, 5));
  const counts = { dead: groups.filter((g) => watchRegistry.apis.find((a) => a.id === g.apiId)?.status === 'ended').length, ending: groups.filter((g) => watchRegistry.apis.find((a) => a.id === g.apiId)?.status === 'scheduled').length };
  const depr = depFindings.filter((f) => f.label === 'deprecated').length;
  const eol = depFindings.filter((f) => f.rank === 1).length;
  const behind = depFindings.filter((f) => f.rank === 5).length;
  summary.textContent = `Scanned in ${Math.max(1, Math.round((Date.now() - started) / 1000))} s: ${counts.dead} dead API${counts.dead === 1 ? '' : 's'}, ${counts.ending} shutting down, ${eol} end-of-life runtime${eol === 1 ? '' : 's'} or framework${eol === 1 ? '' : 's'}, ${depr} deprecated or abandoned package${depr === 1 ? '' : 's'}, ${vulnCount} known vulnerabilit${vulnCount === 1 ? 'y' : 'ies'}, ${behind} just behind the latest major.`;
  if (f.state !== 'clean') topSlot.append(saveBlock({ kind: 'repo', target: projectTarget(repo) }, 'this repository', count, COUNT_PAGE));
  topSlot.append(shareBlock(repo, groups.map((g) => g.apiId).filter((id) => { const a = watchRegistry.apis.find((x) => x.id === id); return !(a && a.retirement && a.status !== 'scheduled'); })));
  return true;
}

async function lookFor(id) {
  let words = {};
  try { await load(); words = (await import('/scan/look-for.js')).LOOK_FOR; } catch { return; }
  const api = watchRegistry.apis.find((a) => a.id === id);
  if (!api || $('look-for')) return;
  const note = el('p', { id: 'look-for', class: 'look-for', role: 'status' });
  note.append(el('strong', {}, `Looking for ${api.name}. `), document.createTextNode('Paste your code, or the address of your repository or website, in the box below and press Scan: you see each line that uses it. To look yourself, search your code for '), el('code', {}, words[id] || api.name), document.createTextNode('.'));
  $('scan-form').before(note);
  $('code').classList.add('jump-first');
  $('code').addEventListener('input', () => $('code').classList.remove('jump-first'), { once: true });
  $('code').scrollIntoView({ block: 'center' });
  $('code').focus({ preventScroll: true });
}
// A share link (scriptsold.com/repo/<owner>/<repo>) scans that repository when the page opens.
{
  const m = /^\/repo\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/.exec(location.pathname);
  if (m) { setBox(`https://github.com/${m[1]}/${m[2]}`, 'repository'); run(); }
  // Row 6032: /scan/?repo=gitlab.com/<group>/<project> (the share link of a repository not on GitHub; row 6046 adds
  // bitbucket.org/<ws>/<repo> and dev.azure.com/<org>/<project>/_git/<repo>; a GitHub address works too) scans it on load.
  const rq = new URLSearchParams(location.search).get('repo');
  if (!m && rq && parseRepoUrl(rq)) { setBox(rq, 'repository'); run(); }
  // Row 5973: /scan/?site=<domain> (from a /site/<domain> page with no scan yet) scans that website on load.
  const site = new URLSearchParams(location.search).get('site');
  if (!m && site && /^[a-z0-9.-]{3,253}$/i.test(site)) { setBox(site, 'website'); run(); }
  // Row 7189: /scan/?service=<id> (from our emails, when we have not seen the person's code): names the service, says what
  // to search for, and marks the box as the first thing to do.
  const service = new URLSearchParams(location.search).get('service');
  if (!m && !rq && !site && /^[a-z0-9][a-z0-9._-]{1,80}$/i.test(service || '')) lookFor(service);
  // Row 7880: /scan/?example=1 (the demo link of the home page) runs the example on the page, as its button does.
  if (!m && !rq && !site && !service && new URLSearchParams(location.search).get('example') === '1') $('example-btn')?.click();
}
