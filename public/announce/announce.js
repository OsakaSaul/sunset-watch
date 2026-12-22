// Row 6225: scriptsold.com/announce. Vendors prove their domain and post notices. Every answer comes from
// /projects/api/announce/* (the Projects sign-in cookie reaches it); nothing is stored in the browser.
import { callApi } from '/scan/lib/api.js';

const $ = (id) => document.getElementById(id);
const API = '/projects/api/announce';
let state = { claims: [], notices: [], services: {}, kinds: {} };
let previewed = null;

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const call = async (method, path, body) => { const r = await callApi(window, method, `${API}/${path}`, body); return { ...r, data: r.data || {} }; };
const lines = (id) => $(id).value.split('\n').map((s) => s.trim()).filter(Boolean);

function renderClaims() {
  const box = $('claims');
  box.textContent = '';
  for (const c of state.claims) {
    const d = el('div', { class: 'claim' });
    d.append(el('h3', {}, `${c.domain}: ${c.status === 'verified' ? `proved by ${c.method === 'dns' ? 'DNS record' : 'file'}` : 'waiting for proof'}`));
    if (c.lookalike_of) d.append(el('p', { class: 'warn' }, `${c.domain} looks like ${c.lookalike_of}, which we list, so a person reads every notice from it before it goes out.`));
    if (c.status !== 'verified') {
      d.append(el('p', {}, 'Do one of these, then press Check:'));
      const ul = el('ul', { class: 'compact' });
      const a = el('li');
      a.append(el('span', {}, 'Add a DNS TXT record named '), el('code', {}, c.dns.name), el('span', {}, ' with the value '), el('code', {}, c.dns.value));
      const b = el('li');
      b.append(el('span', {}, 'Or put a file at '), el('code', {}, c.file.url), el('span', {}, ' holding '), el('code', {}, c.file.body));
      ul.append(a, b);
      d.append(ul);
      const btn = el('button', { type: 'button', class: 'btn', title: `Look for the DNS record or the file on ${c.domain} now` }, 'Check');
      const out = el('span', { 'aria-live': 'polite' });
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        out.textContent = ' Looking...';
        const r = await call('POST', 'verify', { domain: c.domain });
        btn.disabled = false;
        out.textContent = ` ${r.ok ? (r.data.verified ? 'Proved.' : r.data.message) : r.error}`;
        if (r.ok && r.data.verified) load();
      });
      d.append(btn, out);
    }
    box.append(d);
  }
}

function renderForm() {
  const verified = state.claims.filter((c) => c.status === 'verified');
  $('notice-box').hidden = !verified.length;
  if (!verified.length) return;
  const dom = $('n-domain');
  const keep = dom.value;
  dom.textContent = '';
  for (const c of verified) dom.append(el('option', { value: c.domain }, c.domain));
  if (keep) dom.value = keep;
  const kind = $('n-kind');
  if (!kind.options.length) for (const [k, v] of Object.entries(state.kinds)) kind.append(el('option', { value: k }, v));
  servicesFor(dom.value);
}
function servicesFor(domain) {
  const s = $('n-service');
  s.textContent = '';
  s.append(el('option', { value: '' }, 'No, a new one'));
  for (const x of state.services[domain] || []) s.append(el('option', { value: x.id }, `${x.name} (${x.status}${x.date ? ` ${x.date}` : ''})`));
}

function renderMine() {
  const verified = state.claims.filter((c) => c.status === 'verified');
  $('mine-box').hidden = !verified.length;
  if (!verified.length) return;
  const box = $('mine');
  box.textContent = '';
  if (!state.notices.length) box.append(el('p', {}, 'No notices yet.'));
  for (const n of state.notices) {
    const d = el('div', { class: 'claim' });
    const h = el('h3');
    h.append(el('a', { href: n.page, title: 'Open the public page of this notice' }, n.title));
    h.append(el('span', { class: 'muted' }, ` · ${n.status.replace('_', ' ')}${n.date ? ` · ${n.date}` : ''}`));
    d.append(h);
    if (n.totals) d.append(el('p', { title: n.totals.note }, `Watchers: ${n.totals.watchers}. Saved projects using it: ${n.totals.projects}. Moved since: ${n.totals.moved}.`));
    if (n.reports) d.append(el('p', { class: 'warn' }, `${n.reports} report${n.reports === 1 ? '' : 's'} from readers.`));
    if (n.status !== 'withdrawn') {
      const w = el('button', { type: 'button', class: 'btn-quiet', title: 'Take this notice down; its page will say it was withdrawn' }, 'Withdraw');
      w.addEventListener('click', async () => { w.disabled = true; const r = await call('POST', 'withdraw', { id: n.id }); if (r.ok) load(); else { w.disabled = false; w.after(el('span', {}, ` ${r.error}`)); } });
      d.append(w);
    }
    box.append(d);
  }
  const domain = verified[0].domain;
  $('badge-code').textContent = `<a href="https://scriptsold.com/notices?domain=${domain}" title="Deprecation notices posted by ${domain}"><img src="https://scriptsold.com/notices/badge/${domain}.svg" alt="Deprecation policy: verified"></a>`;
  $('widget-code').textContent = `<div data-scriptsold-notices="${domain}"></div>\n<script src="https://scriptsold.com/notices/widget.js" async></script>`;
}

async function load() {
  const r = await call('GET', 'mine');
  if (r.status === 401) { $('signed-out').hidden = false; $('claim-box').hidden = true; return; }
  if (!r.ok) { $('claim-result').textContent = r.error; return; }
  state = r.data;
  $('signed-out').hidden = true;
  $('claim-box').hidden = false;
  renderClaims();
  renderForm();
  renderMine();
}

function noticeBody() {
  return {
    domain: $('n-domain').value,
    notice: {
      service_id: $('n-service').value || null,
      title: $('n-title').value,
      kind: $('n-kind').value,
      date: $('n-date').value || null,
      what: $('n-what').value,
      endpoints: lines('n-endpoints'),
      sdks: lines('n-sdks'),
      replacement_name: $('n-rep-name').value || null,
      replacement_url: $('n-rep-url').value || null,
      migration_guide: $('n-guide').value || null,
      official_url: $('n-official').value,
    },
  };
}

// The preview, built from the checked notice the server sent back (text only, no HTML).
function renderPreview(n, hash) {
  const box = $('preview-body');
  box.textContent = '';
  const mark = el('p');
  mark.append(el('span', { class: 'posted', title: `You proved control of ${n.domain}` }, 'Posted by the vendor'), el('span', { class: 'muted' }, ` ${n.domain}, domain verified`));
  box.append(mark, el('h3', {}, n.title));
  const words = { scheduled: 'Ending', ended: 'Ended', moved: 'Moved' };
  box.append(el('p', {}, `${words[n.status] || n.status}${n.date ? ` on ${n.date}` : ''} · ${state.kinds[n.kind] || n.kind}`), el('p', {}, n.what));
  const list = (title, items) => { if (!items.length) return; box.append(el('h4', {}, title)); const ul = el('ul', { class: 'compact' }); for (const x of items) { const li = el('li'); li.append(el('code', {}, x)); ul.append(li); } box.append(ul); };
  list('Endpoints', n.endpoints);
  list('SDKs and packages', n.sdks);
  if (n.replacement) box.append(el('p', {}, `Replacement: ${[n.replacement.name, n.replacement.url].filter(Boolean).join(', ')}`));
  if (n.migration_guide) box.append(el('p', {}, `Migration guide: ${n.migration_guide}`));
  box.append(el('p', {}, `Official notice: ${n.official_url}`));
  const f = el('p', { class: 'small muted' }, 'Fingerprint (SHA-256): ');
  f.append(el('code', { class: 'hash' }, hash));
  box.append(f);
}

$('claim-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const r = await call('POST', 'claim', { domain: $('claim-domain').value.trim() });
  $('claim-result').textContent = r.ok ? '' : r.error;
  if (r.ok) load();
});
$('n-domain').addEventListener('change', () => servicesFor($('n-domain').value));
$('notice-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const body = noticeBody();
  const r = await call('POST', 'preview', body);
  if (!r.ok) { $('notice-result').textContent = (r.data.problems || [r.error]).join(' '); $('preview').hidden = true; return; }
  $('notice-result').textContent = '';
  previewed = { ...body, hash: r.data.hash };
  renderPreview(r.data.notice, r.data.hash);
  $('preview').hidden = false;
  $('preview').scrollIntoView({ behavior: 'smooth' });
});
$('edit-btn').addEventListener('click', () => { $('preview').hidden = true; previewed = null; });
$('publish-btn').addEventListener('click', async () => {
  if (!previewed) return;
  $('publish-btn').disabled = true;
  const r = await call('POST', 'publish', previewed);
  $('publish-btn').disabled = false;
  $('notice-result').textContent = r.ok ? (r.data.message || 'Published.') : r.error;
  if (r.ok) { $('preview').hidden = true; previewed = null; $('notice-form').reset(); load(); }
});
load();
