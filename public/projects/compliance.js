// Row 6227: the fields only the company knows, for the DORA register of information and the CRA file of one project.
// Loads the form from /projects/api/projects/<id>/compliance (every field with the ITS help text), saves it there and
// shows what is still missing or invalid. The values go to Scriptsold only to be saved with the project.
import { callApi } from '/scan/lib/api.js';

const $ = (id) => document.getElementById(id);
const API = '/projects/api';
const id = (new URLSearchParams(location.search).get('id') || '').replace(/\D/g, '');
let state = null;

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const short = (s, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);

// One input for a field. path: where the value lives in state.company, as [scope key, index or item key].
function input(f, value, path) {
  const box = el('div', { class: 'cf-field', 'data-key': f.key, 'data-path': path.join('|') });
  const inputId = `f-${path.join('-').replace(/[^A-Za-z0-9-]/g, '_')}-${f.key}`;
  const label = el('label', { for: inputId, class: 'field-label' }, f.label);
  if (f.need === 'always') label.append(el('span', { class: 'cf-who', title: 'The register needs this field' }, 'needed'));
  else if (f.need === 'critical') label.append(el('span', { class: 'cf-who', title: 'Needed when the function this service supports is critical or important' }, 'needed if critical'));
  else if (f.need === 'conditional') label.append(el('span', { class: 'cf-who', title: 'Needed in some cases, as the help says' }, 'sometimes needed'));
  box.append(label);
  let node;
  if (f.type === 'bool') {
    node = el('input', { type: 'checkbox', id: inputId });
    node.checked = value !== false;
  } else if (f.options) {
    node = el('select', { id: inputId });
    node.append(el('option', { value: '' }, '(not set)'));
    for (const [code, meaning] of f.options) {
      const o = el('option', { value: code }, `${short(meaning)} (${code.replace(/^eba_/, '')})`);
      if (code === value) o.selected = true;
      node.append(o);
    }
  } else {
    node = el('input', { type: 'text', id: inputId, value: value || '', autocomplete: 'off', spellcheck: 'false', placeholder: f.type === 'date' ? 'yyyy-mm-dd' : f.type === 'lei' ? '20 characters' : '' });
  }
  node.title = [f.its?.length ? f.its.join(', ') : '', f.note].filter(Boolean).join('. ') || f.label;
  box.append(node);
  const help = [f.its?.length ? `${f.its.join(', ')}.` : '', f.rule ? `${f.rule}.` : '', f.help, f.note].filter(Boolean).join(' ');
  if (help) box.append(el('p', { class: 'cf-help muted small' }, short(help, 600)));
  return box;
}

function readField(box) {
  const node = box.querySelector('input, select');
  if (node.type === 'checkbox') return node.checked;
  return node.value.trim();
}

function render() {
  const { fields, company, services } = state;
  const by = (scope) => fields.filter((f) => f.scope === scope && !f.key.startsWith('def_'));
  const entity = $('entity'); entity.textContent = '';
  for (const f of by('entity')) entity.append(input(f, company.entity[f.key], ['entity']));
  const defs = $('defs'); defs.textContent = '';
  for (const f of fields.filter((x) => x.key.startsWith('def_'))) defs.append(input(f, company.entity[f.key], ['entity']));
  const fns = $('functions'); fns.textContent = '';
  if (!company.functions.length) company.functions.push({});
  company.functions.forEach((fn, i) => {
    const b = el('div', { class: 'cf-block' });
    b.append(el('h3', {}, fn.fn_id ? `Function ${fn.fn_id}` : `Function ${i + 1}`));
    for (const f of by('function')) b.append(input(f, fn[f.key], ['function', String(i)]));
    const rm = el('button', { type: 'button', class: 'btn-quiet', title: 'Remove this function' }, 'Remove');
    rm.addEventListener('click', () => { collect(); company.functions.splice(i, 1); render(); });
    b.append(rm);
    fns.append(b);
  });
  const sv = $('services'); sv.textContent = '';
  if (!services.length) sv.append(el('p', { class: 'small' }, 'The check found no outside API in this project, so there is no service to put in the register from it.'));
  for (const s of services) {
    const v = company.providers[s.key] || {};
    const b = el('div', { class: 'cf-block' });
    b.append(el('h3', {}, s.name));
    b.append(el('p', { class: 'muted small' }, `Found in ${s.where || 'the code'}. Status: ${s.status}${s.date ? ` ${s.date}` : ''}.`));
    for (const f of fields.filter((x) => x.scope === 'provider' || x.scope === 'plan')) b.append(input(f, v[f.key], ['provider', s.key]));
    sv.append(b);
  }
  const pr = $('product'); pr.textContent = '';
  for (const f of by('product')) pr.append(input(f, company.product[f.key], ['product']));
}

function collect() {
  const c = { entity: {}, functions: state.company.functions.map(() => ({})), providers: {}, product: {} };
  for (const box of document.querySelectorAll('.cf-field')) {
    const [scope, k] = box.dataset.path.split('|');
    const v = readField(box);
    if (v === '' && scope !== 'provider') continue;
    if (scope === 'entity') c.entity[box.dataset.key] = v;
    else if (scope === 'product') c.product[box.dataset.key] = v;
    else if (scope === 'function') c.functions[Number(k)][box.dataset.key] = v;
    else if (scope === 'provider') { c.providers[k] = c.providers[k] || {}; if (v !== '') c.providers[k][box.dataset.key] = v; }
  }
  state.company = c;
  return c;
}

function showCheck(check) {
  $('check-box').hidden = false;
  $('check-text').textContent = check.text;
  const list = $('check-list'); list.textContent = '';
  for (const n of document.querySelectorAll('.cf-miss')) n.classList.remove('cf-miss');
  for (const p of check.problems.slice(0, 60)) {
    const li = el('li', { class: 'small' }, `${p.level === 'missing' ? 'Missing' : 'Invalid'}: ${p.label} (${p.its}) for ${p.where}: ${p.message}${p.rule ? ` [EBA rule ${p.rule}]` : ''}`);
    list.append(li);
    if (p.field) for (const box of document.querySelectorAll(`.cf-field[data-key="${CSS.escape(p.field)}"]`)) box.classList.add('cf-miss');
  }
  if (check.problems.length > 60) list.append(el('li', { class: 'small muted' }, `And ${check.problems.length - 60} more in the "Still missing" sheet of the workbook.`));
  const d = $('downloads'); d.textContent = '';
  for (const [f, label, tip] of [['dora.xlsx', 'Register (Excel)', 'The register of information in its templates, with help and the still-missing list (Pro and Team)'], ['dora.zip', 'Register (EBA csv package)', 'The plain-csv report package supervisors take, DORA010100 (Pro and Team)'], ['exit-pack.zip', 'Full pack', 'The exit-plan pack with the register, the CRA file, the supplier evidence and the quarter\'s hash chain (Pro and Team)'], ['spdx.json', 'SPDX SBOM', 'The components as an SPDX 2.3 SBOM']]) {
    d.append(el('a', { class: 'btn-quiet', href: `${API}/projects/${id}/export.${f}`, download: '', title: tip }, label), document.createTextNode(' '));
  }
}

async function load() {
  if (!id) { $('status').textContent = 'Open this page from a project on the Projects page.'; return; }
  $('status').textContent = 'Loading...';
  const r = await callApi(window, 'GET', `${API}/projects/${id}/compliance`);
  if (!r.ok) { $('status').textContent = r.status === 401 ? 'Sign in on the Projects page first.' : r.error; return; }
  state = r.data;
  $('title').textContent = `Register and CRA fields: ${state.project.name}`;
  $('status').textContent = state.reused ? 'Filled from the fields you saved for another project. Check them, then save.' : state.saved ? `Saved ${state.saved.updated_at.slice(0, 16).replace('T', ' ')} UTC.` : '';
  $('form').hidden = false;
  render();
  showCheck(state.check);
}

$('add-fn').addEventListener('click', () => { collect(); state.company.functions.push({}); render(); });
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('status').textContent = 'Saving...';
  const r = await callApi(window, 'POST', `${API}/projects/${id}/compliance`, { company: collect() });
  if (!r.ok) { $('status').textContent = r.error; return; }
  state.company = r.data.company;
  state.saved = r.data.saved;
  state.reused = false;
  $('status').textContent = `Saved ${r.data.saved.updated_at.slice(0, 16).replace('T', ' ')} UTC. ${r.data.check.text}`;
  render();
  showCheck(r.data.check);
});
load();
