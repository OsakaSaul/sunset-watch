// Scriptsold Scan v0.3.0 (rows 5884-5885, 5894, 2026-12-19). One box that unites Resurrect (find dead and dying APIs in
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
import { parseRepoUrl, readRepo, blobUrl } from './repo.js';
import { vulnResults } from './vulns-ui.js';
import { snippet, foundCall, whyDead, sideBySide, unfillable, optionsList, runTest } from './card-extra.js';
import { saveBlock } from './save-project.js';
import { estimateApi, estimateBlock, projectTotal, sitesOf, RULES } from './estimate.js';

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
    try { hits = detect(f.text, watchRegistry); } catch { hits = []; }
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
    p.append(el('a', { href: blobUrl(repo, l.path, l.line), target: '_blank', rel: 'noopener', class: 'mono', title: `Open ${l.path} at line ${l.line} on GitHub in a new tab` }, `${l.path} line ${l.line}`));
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
  node.estimate = estimateApi({ status: api.status, date: api.date || null, sites, options, dropIn: eps.length > 0 }, new Date().toISOString().slice(0, 10));
  node.estimateKey = `api:${api.id}`;
  box.append(estimateBlock(node.estimate));
  const newCode = el('div', {});
  if (eps.length) for (const ep of eps) newCode.append(codeTabs(fixApi, ep));
  else if (api.retirement) newCode.append(el('p', { class: 'muted' }, api.retirement.replacement.length ? `Change the model id to ${api.retirement.replacement.join(' or ')}, the replacement the notice names, and run your tests before the date.` : 'The notice names no replacement model id: pick a current model from the vendor list.'));
  else newCode.append(el('p', { class: 'muted' }, options.length ? 'No drop-in code for this one yet: the options below say what replaces it.' : 'No drop-in replacement yet. The vendor notice names the official way forward.'));
  box.append(sideBySide(found, newCode));
  // The fields that cannot be filled: from the endpoint the code calls when it has a table, else from the best FoxAPIs match.
  const epFox = eps.length && fox ? { ...fox, missing: (eps[0].mapping.result?.fieldMap || []).filter((r) => r.rule === 'null').map((r) => ({ field: r.old, why: r.reason || r.note || '' })) } : fox;
  const gap = unfillable(epFox);
  if (gap) box.append(gap);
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
  if (text.trim()) out.push({ name: '', text });
  for (const f of $('files').files || []) {
    if (f.size > MAX_FILE_BYTES) { out.push({ name: f.name, text: '', tooBig: true }); continue; }
    out.push({ name: f.name, text: await f.text() });
  }
  return out;
}

// Row 5929: count the start by the page it was started from (a count only; nothing scanned is sent).
function countStart() {
  callApi(window, 'POST', '/scan/api/start', { from: location.pathname.replace(/\/?$/, '/') }).catch(() => {});
}

async function run(ev) {
  if (ev) ev.preventDefault();
  countStart();
  const out = $('findings');
  out.replaceChildren();
  $('results').hidden = false;
  if ($('repo') && $('repo').value.trim()) return runRepo($('repo').value);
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
  const pageEstimates = [];
  const totalSlot = el('div');
  out.append(totalSlot);
  if (code.trim()) {
    const cards = group([{ path: '', text: code }]).map((g) => card(g)).filter(Boolean);
    pageEstimates.push(...cards.map((c) => ({ key: c.estimateKey, e: c.estimate })));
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
      out.append(saveBlock({ kind: 'site', target: address }, 'this website'));
    } catch (e) { status.textContent = e.message; }
  }
  if (manifests.length) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    const { section, findings } = await dependencyResults(manifests, watchRegistry, (t) => { status.textContent = t; }, { replacements: optionTable });
    status.remove();
    out.append(section);
    pageEstimates.push(...findings.map((f) => ({ key: f.estimateKey, e: f.estimate })));
    const packages = manifests.flatMap((m) => m.packages).slice(0, 400);
    const runtimes = manifests.flatMap((m) => m.runtimes).map((r) => ({ product: r.product, version: r.version })).slice(0, 50);
    out.append(saveBlock({ kind: 'manifest', files: [...new Set(manifests.map((m) => m.file))].slice(0, 40), packages, runtimes }, 'these dependency files'));
  }
  const tl = totalLine(pageEstimates);
  if (tl) totalSlot.append(tl);
}

$('scan-form').addEventListener('submit', run);
$('example-btn').addEventListener('click', async () => {
  try { $('code').value = (await loadJson(window, '/scan/example.json')).code; } catch { return; }
  run();
});
$('clear-btn').addEventListener('click', () => { $('code').value = ''; $('files').value = ''; $('site').value = ''; if ($('repo')) $('repo').value = ''; $('findings').replaceChildren(); $('results').hidden = true; $('code').focus(); });

// ---- Row 5894: a public GitHub repository ----
const RANK_TOP = { ended: 1, kev: 2, scheduled: 3, runtime: 4, deprecated: 5, moved: 6, vulnerable: 7 };

function topList(apiGroups, depFindings, vulnFindings) {
  const items = [];
  for (const g of apiGroups) {
    const api = watchRegistry.apis.find((a) => a.id === g.apiId);
    if (!api) continue;
    const where = g.locs[0] ? ` in ${g.locs[0].path}` : '';
    items.push({ rank: RANK_TOP[api.status] || RANK_TOP.moved, label: api.status === 'ended' ? 'Ended' : api.status === 'scheduled' ? `Scheduled (${api.date})` : 'Moved', cls: api.status === 'ended' ? 'st-ended' : api.status === 'scheduled' ? 'st-scheduled' : 'st-moved', text: `${/\bAPIs?\b/.test(api.name) ? api.name : `${api.name} API`}${where}` });
  }
  for (const f of depFindings) {
    if (f.rank >= 5) continue;
    const rank = f.rank === 1 ? RANK_TOP.runtime : f.rank === 2 ? RANK_TOP.scheduled : f.rank === 3 ? RANK_TOP.ended : RANK_TOP.deprecated;
    items.push({ rank, label: f.label === 'ended' ? 'Ended' : f.label === 'scheduled' ? `Scheduled${f.date ? ` (${f.date})` : ''}` : f.label === 'deprecated' ? 'Deprecated' : 'Moved', cls: f.label === 'ended' ? 'st-ended' : 'st-scheduled', text: `${f.what}${f.version && !String(f.what).endsWith(f.version) && !String(f.version).startsWith(String(f.what).split(' ').pop()) ? ` ${f.version}` : ''} in ${f.file}` });
  }
  const onePer = new Set();   // the worst vulnerability per package (the list is already worst first)
  for (const v of vulnFindings.filter((x) => { const k = `${x.what}@${x.version}`; if (onePer.has(k)) return false; onePer.add(k); return true; })) items.push({ rank: v.kev ? RANK_TOP.kev : RANK_TOP.vulnerable, label: v.kev ? 'Exploited' : 'Vulnerable', cls: v.kev ? 'st-ended' : 'st-scheduled', text: `${v.what} ${v.version}: ${vulnFindings.filter((x) => x.what === v.what && x.version === v.version).length} known (worst ${v.cve || v.id}${v.fixed ? `, fixed in ${v.fixed}` : ''})` });
  const seen = new Set();
  return items.sort((a, b) => a.rank - b.rank).filter((i) => { const k = `${i.label}|${i.text}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
}

function shareBlock(repo, apiIds) {
  const box = el('div', { class: 'repo-share' });
  const url = `https://scriptsold.com/repo/${repo.owner}/${repo.repo}`;
  const p = el('p', {});
  p.append(document.createTextNode('Share these results: '));
  p.append(el('a', { href: `/repo/${repo.owner}/${repo.repo}`, class: 'mono', title: 'A link that runs this scan again for whoever opens it' }, url));
  box.append(p);
  if (!apiIds.length) return box;
  // Watch this repo: an email before any API this repository calls changes. Sends the API ids and the address only.
  const form = el('form', { class: 'watch-form repo-watch', novalidate: '' });
  const label = el('label', { class: 'field-label' }, 'Watch this repo: email me before an API it calls shuts down or changes date');
  const input = el('input', { type: 'email', class: 'watch-email', autocomplete: 'email', required: '', placeholder: 'name@example.com', title: `Sends only the ${apiIds.length} API name${apiIds.length === 1 ? '' : 's'} found and your address; we send a link to confirm first.` });
  label.append(input);
  const btn = el('button', { type: 'submit', class: 'btn', title: 'Send a confirmation link to this address', 'aria-label': 'Watch this repo: send a confirmation link' }, 'Watch this repo');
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
  if (!target) { summary.textContent = 'That is not a GitHub repository address. Use the form https://github.com/owner/repository.'; return; }
  try { await load(); } catch { summary.textContent = 'The list of APIs did not load. Reload the page and try again.'; return; }
  const started = Date.now();
  let repo;
  try { repo = await readRepo(window, target, (t) => { summary.textContent = t; }); } catch (e) { summary.textContent = e.message; return; }
  const head = el('p', { class: 'muted' });
  head.append(el('a', { href: `https://github.com/${repo.owner}/${repo.repo}/tree/${repo.sha}`, target: '_blank', rel: 'noopener', class: 'mono', title: 'Open the scanned commit on GitHub in a new tab' }, `${repo.owner}/${repo.repo} @ ${repo.sha.slice(0, 7)}`));
  head.append(document.createTextNode(` (${repo.ref}${repo.pushedAt ? `, last commit ${repo.pushedAt}` : ''}): ${repo.code.length} code files and ${repo.manifests.length} dependency files read.${repo.archived ? ' This repository is archived by its owner: abandoned.' : ''}${repo.truncated ? ' The repository is very large; only the first 5,000 entries were looked at.' : ''}${repo.skipped.over ? ` ${repo.skipped.over} files over the limit were left out.` : ''}${repo.skipped.big ? ` ${repo.skipped.big} large files were skipped.` : ''}${repo.failed ? ` ${repo.failed} files could not be read.` : ''}`));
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

  const manifests = [];
  for (const m of repo.manifests) {
    let parsed = null;
    try { parsed = parseManifest(m.path.split('/').pop(), m.text); } catch { parsed = null; }
    if (parsed) manifests.push({ file: m.path, ...parsed });
  }
  let depFindings = [];
  let vulnFindings = [];
  if (manifests.length) {
    const status = el('p', { class: 'muted', role: 'status' });
    out.append(status);
    const dep = await dependencyResults(manifests, watchRegistry, (t) => { status.textContent = t; }, { replacements: optionTable });
    depFindings = dep.findings;
    // One "Fix these first" for the whole repository (at the top), not a second one for the dependencies.
    const own = dep.section.querySelector('.fix-first');
    if (own) { if (own.previousElementSibling?.tagName === 'H3') own.previousElementSibling.remove(); own.remove(); }
    // Each dependency file heading links to the file on GitHub.
    for (const h of dep.section.querySelectorAll('.file-h')) { const path = h.textContent; h.textContent = ''; h.append(el('a', { href: blobUrl(repo, path), target: '_blank', rel: 'noopener', title: `Open ${path} on GitHub in a new tab` }, path)); }
    out.append(dep.section);
    const vul = await vulnResults(manifests, (t) => { status.textContent = t; });
    vulnFindings = vul.findings;
    out.append(vul.section);
    status.remove();
  } else out.append(el('p', { class: 'muted' }, 'No dependency files found (package.json, requirements.txt, go.mod and the others).'));

  const tl = totalLine([...cards.map((c) => ({ key: c.estimateKey, e: c.estimate })), ...depFindings.map((f) => ({ key: f.estimateKey, e: f.estimate }))]);
  if (tl) topSlot.append(tl);
  const top = topList(groups, depFindings, vulnFindings);
  if (top.length) {
    topSlot.append(el('h3', {}, `Fix ${top.length === 1 ? 'this' : `these ${top.length}`} first`));
    const ol = el('ol', { class: 'fix-first' });
    for (const t of top) { const li = el('li'); li.append(el('span', { class: `st ${t.cls}` }, t.label), document.createTextNode(` ${t.text}`)); ol.append(li); }
    topSlot.append(ol);
  }
  const counts = { dead: groups.filter((g) => watchRegistry.apis.find((a) => a.id === g.apiId)?.status === 'ended').length, ending: groups.filter((g) => watchRegistry.apis.find((a) => a.id === g.apiId)?.status === 'scheduled').length };
  const depr = depFindings.filter((f) => f.label === 'deprecated').length;
  const eol = depFindings.filter((f) => f.rank === 1).length;
  const behind = depFindings.filter((f) => f.rank === 5).length;
  summary.textContent = `Scanned in ${Math.max(1, Math.round((Date.now() - started) / 1000))} s: ${counts.dead} dead API${counts.dead === 1 ? '' : 's'}, ${counts.ending} shutting down, ${eol} end-of-life runtime${eol === 1 ? '' : 's'} or framework${eol === 1 ? '' : 's'}, ${depr} deprecated or abandoned package${depr === 1 ? '' : 's'}, ${vulnFindings.length} known vulnerabilit${vulnFindings.length === 1 ? 'y' : 'ies'}, ${behind} just behind the latest major.`;
  topSlot.append(shareBlock(repo, groups.map((g) => g.apiId).filter((id) => { const a = watchRegistry.apis.find((x) => x.id === id); return !(a && a.retirement && a.status !== 'scheduled'); })));
  topSlot.append(saveBlock({ kind: 'repo', target: `${repo.owner}/${repo.repo}` }, 'this repository'));
}

// A share link (scriptsold.com/repo/<owner>/<repo>) scans that repository when the page opens.
{
  const m = /^\/repo\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/.exec(location.pathname);
  if (m && $('repo')) { $('repo').value = `https://github.com/${m[1]}/${m[2]}`; run(); }
  // Row 5973: /scan/?site=<domain> (from a /site/<domain> page with no scan yet) scans that website on load.
  const site = new URLSearchParams(location.search).get('site');
  if (!m && site && /^[a-z0-9.-]{3,253}$/i.test(site) && $('site')) { $('site').value = site; run(); }
}
