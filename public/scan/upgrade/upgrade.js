// Row 6257: scriptsold.com/scan/upgrade/. "What breaks if I upgrade?" The answer comes from /scan/api/upgrade-impact
// (src/lib/upgrade-impact.js); this page only sends the five values below and shows the answer. Nothing is stored here.
import { callApi } from '/scan/lib/api.js';
import { parseRepoUrl } from '/scan/repo.js';
const SCHEME = 'https:' + '//';   // an address typed without it (github.com/owner/repo)

const $ = (id) => document.getElementById(id);
const NAMES = { npm: ['express', 'react', 'react-dom', 'react-router-dom', 'vue', 'next', 'eslint', 'jest', 'mongoose', 'mongodb', 'glob', 'uuid', 'chalk', 'node-fetch', 'got', 'execa', 'ora', 'inquirer', 'nanoid'], pypi: ['pydantic', 'numpy', 'pandas', 'sqlalchemy', 'django', 'flask', 'openai', 'urllib3'], runtime: ['nodejs', 'python'] };

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const safeUrl = (u) => (/^https:\/\//.test(String(u || '')) ? String(u) : null);
function link(url, text, title) {
  const u = safeUrl(url);
  if (!u) return el('span', {}, text);
  return el('a', { href: u, rel: 'noopener', target: '_blank', title: title || `Open ${u} in a new tab` }, text);
}

function fillNames() {
  const dl = $('up-names');
  dl.textContent = '';
  for (const n of NAMES[$('up-kind').value] || []) dl.append(el('option', { value: n }));
  $('up-name').placeholder = $('up-kind').value === 'runtime' ? 'nodejs or python' : $('up-kind').value === 'pypi' ? 'pydantic' : 'express';
  $('up-from').placeholder = $('up-kind').value === 'runtime' ? 'for example 18 or 3.8' : 'read from your files';
  $('up-to').placeholder = $('up-kind').value === 'runtime' ? 'for example 22 or 3.13' : 'the newest';
}

function values() {
  return { repo: $('up-repo').value.trim(), kind: $('up-kind').value, name: $('up-name').value.trim(), from: $('up-from').value.trim(), to: $('up-to').value.trim() };
}
function query(v) {
  const q = new URLSearchParams();
  for (const [k, x] of Object.entries(v)) if (x) q.set(k, x);
  return q.toString();
}

function section(id, title, build) {
  const box = $(id);
  box.textContent = '';
  const body = build();
  if (!body) return;
  box.append(el('h3', {}, title), body);
}

function show(r, v) {
  $('up-result').hidden = false;
  $('up-headline').textContent = r.headline;
  $('up-headline').className = `verdict verdict-${r.verdict}`;
  const u = r.upgrade;
  $('up-meta').textContent = `${u.name} ${u.from} to ${u.to}${u.version_found_in ? ` (version read from ${u.version_found_in})` : ''} in ${r.repository}. ${r.read.code_files} code files read${r.read.files_using_it !== null ? `, ${r.read.files_using_it} of them use ${u.name}` : ''}.${r.also ? ` ${r.also}` : ''}`;
  section('up-places', 'Places to change', () => {
    if (!r.places.length) return null;
    const ol = el('ol', { class: 'places' });
    for (const p of r.places) {
      const li = el('li');
      li.append(el('code', { class: 'where' }, `${p.file}:${p.line}`), el('div', { class: 'what' }, `${p.what}.`));
      if (p.code) li.append(el('pre', { class: 'line' }, p.code));
      li.append(el('div', { class: 'change' }, `Write instead: ${p.change}.`));
      if (safeUrl(p.source)) li.append(link(p.source, `Source (since ${p.since})`, 'The makers\' own notes for this change'));
      ol.append(li);
    }
    return ol;
  });
  section('up-byhand', 'Check by hand (code does not show these)', () => {
    if (!r.check_by_hand.length) return null;
    const ul = el('ul', { class: 'compact' });
    for (const c of r.check_by_hand) { const li = el('li', {}, `${c.what} (since ${c.since}). `); li.append(link(c.source, 'Source')); ul.append(li); }
    return ul;
  });
  section('up-cannot', 'What we could not check', () => {
    if (!r.cannot_tell.length) return null;
    const ul = el('ul', { class: 'compact' });
    for (const c of r.cannot_tell) ul.append(el('li', {}, c));
    return ul;
  });
  section('up-recipes', 'Tested recipes', () => {
    if (!r.recipes.length) return null;
    const ul = el('ul', { class: 'compact' });
    for (const x of r.recipes) { const li = el('li'); li.append(link(x.page, x.title, 'The recipe with before and after code, and its test projects'), document.createTextNode(`. ${x.proven || ''} Usually: ${x.how_long}`)); ul.append(li); }
    return ul;
  });
  section('up-estimate', 'How long', () => (r.estimate ? el('p', {}, `${r.estimate.hours}. ${r.estimate.why.join('; ')}.`) : null));
  section('up-sources', 'Sources', () => {
    if (!r.sources.length) return null;
    const ul = el('ul', { class: 'compact' });
    for (const s of r.sources) { const li = el('li'); li.append(link(s.url, s.label)); ul.append(li); }
    return ul;
  });
  const q = query(v);
  $('up-link').href = `/scan/upgrade/?${q}`;
  $('up-api').href = `/scan/api/upgrade-impact?${q}`;
}

async function run(e) {
  if (e) e.preventDefault();
  const v = values();
  const err = $('up-error');
  err.hidden = true;
  if (!v.repo) { err.textContent = 'Enter a public repository address, for example github.com/owner/repository.'; err.hidden = false; $('up-repo').focus(); return; }
  if (!parseRepoUrl(v.repo) && !parseRepoUrl(`${SCHEME}${v.repo}`)) { err.textContent = 'That is not a public repository address. Use the form github.com/owner/repository (GitLab, Bitbucket and Azure DevOps addresses work too).'; err.hidden = false; $('up-repo').focus(); return; }
  if (!v.name) { err.textContent = 'Enter the package name (or nodejs / python).'; err.hidden = false; $('up-name').focus(); return; }
  $('up-go').disabled = true;
  $('up-status').textContent = 'Reading the repository and checking every version crossed...';
  $('up-result').hidden = true;
  const r = await callApi(window, 'GET', `/scan/api/upgrade-impact?${query(v)}`);
  $('up-go').disabled = false;
  $('up-status').textContent = '';
  if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
  history.replaceState(null, '', `/scan/upgrade/?${query(v)}`);
  show(r.data, v);
  $('up-headline').focus?.();
}

$('up-kind').addEventListener('change', fillNames);
$('up-form').addEventListener('submit', run);
const start = new URLSearchParams(location.search);
for (const k of ['repo', 'kind', 'name', 'from', 'to']) if (start.get(k)) $(`up-${k}`).value = start.get(k);
fillNames();
if (start.get('repo') && start.get('name')) run();
