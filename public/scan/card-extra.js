// Row 5896 (2b + 2d): what each result card adds.
//   the exact call we found (the line highlighted, with the lines around it), why it is dead (what breaks, the dated notice),
//   old and new code side by side, the old fields the replacement cannot fill, up to 3 replacement options (FoxAPIs, another
//   vendor or the vendor's own successor, open source) with fields and effort, and a test that proves the replacement answers:
//   in this page for pasted code (one free run, a sample input, no key), a curl command for a repository.
// Nothing from the pasted code is sent by the test: it runs the replacement on a fixed sample input.

export const DEMO_URL = 'https://api.foxapis.com/demo/call';
const SNIP_BEFORE = 2;
const SNIP_AFTER = 1;

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

// The lines around a hit (1-based line). -> { line, first, rows: [{ n, text, hit }] } or null.
export function snippet(text, line) {
  if (!text || !line) return null;
  const all = String(text).split(/\r?\n/);
  if (line < 1 || line > all.length) return null;
  const first = Math.max(1, line - SNIP_BEFORE);
  const last = Math.min(all.length, line + SNIP_AFTER);
  const rows = [];
  for (let n = first; n <= last; n++) rows.push({ n, text: all[n - 1].slice(0, 240), hit: n === line });
  return { line, first, rows };
}

// "The call we found": the first places (at most 2), each with its line highlighted.
export function foundCall(snips, linkFor) {
  if (!snips?.length) return null;
  const box = el('div', { class: 'found-call' });
  box.append(el('h4', {}, snips.length > 1 ? 'The calls we found' : 'The call we found'));
  for (const s of snips.slice(0, 2)) {
    const where = el('p', { class: 'found-where muted small' });
    const label = `${s.path ? `${s.path} ` : ''}line ${s.line}`;
    const href = linkFor ? linkFor(s) : null;
    if (href) where.append(el('a', { href, target: '_blank', rel: 'noopener', class: 'mono', title: `Open ${label} in a new tab` }, label));
    else where.append(el('span', { class: 'mono' }, label));
    const pre = el('pre', { class: 'code found-code', tabindex: '0' });
    const code = el('code');
    for (const r of s.rows) {
      const row = el(r.hit ? 'mark' : 'span', { class: r.hit ? 'hit' : 'ctx' });
      row.textContent = `${String(r.n).padStart(4, ' ')}  ${r.text}\n`;
      code.append(row);
    }
    pre.append(code);
    box.append(where, pre);
  }
  return box;
}

// Why it is dead: the dated notice and what breaks (when the registry lists it).
export function whyDead(api, statusLine) {
  const box = el('div', { class: 'why-dead' });
  box.append(el('h4', {}, 'Why it is dead'));
  const p = el('p', {});
  p.append(document.createTextNode(`${statusLine}. `));
  if (api.source?.url) {
    p.append(document.createTextNode('Source: '));
    p.append(el('a', { href: api.source.url, target: '_blank', rel: 'noopener', title: 'The vendor\'s own notice, in a new tab' }, 'the vendor\'s notice'));
    if (api.source.read_on) p.append(document.createTextNode(`, read on ${api.source.read_on}`));
    p.append(document.createTextNode('.'));
  }
  box.append(p);
  if (api.breaks?.length) {
    const ul = el('ul', { class: 'compact' });
    for (const b of api.breaks.slice(0, 3)) { const li = el('li'); b.split('`').forEach((part, i) => { if (part) li.append(i % 2 ? el('code', {}, part) : document.createTextNode(part)); }); ul.append(li); }
    box.append(ul);
  }
  return box;
}

// Old code (the lines we found) beside the new code (the replacement tabs).
export function sideBySide(oldNode, newNode) {
  const box = el('div', { class: 'side-by-side' });
  const a = el('div', { class: 'side old' });
  a.append(el('h4', {}, 'Your code now'));
  a.append(oldNode || el('p', { class: 'muted' }, 'The call is in a file you chose; the line is listed above.'));
  const b = el('div', { class: 'side new' });
  b.append(el('h4', {}, 'With the replacement'));
  b.append(newNode);
  box.append(a, b);
  return box;
}

export function unfillable(option) {
  if (!option?.missing?.length) return null;
  const box = el('div', { class: 'unfillable' });
  box.append(el('h4', {}, `${option.missing.length} old field${option.missing.length === 1 ? '' : 's'} the replacement cannot fill`));
  const ul = el('ul', { class: 'compact' });
  for (const m of option.missing.slice(0, 12)) {
    const li = el('li', {});
    li.append(el('code', {}, m.field));
    if (m.why) li.append(document.createTextNode(`: ${m.why}`));
    ul.append(li);
  }
  if (option.missing.length > 12) ul.append(el('li', { class: 'muted' }, `and ${option.missing.length - 12} more`));
  box.append(ul);
  return box;
}

const KIND = { foxapis: 'One-call replacement', successor: 'The vendor\'s own replacement', vendor: 'Another vendor', 'open-source': 'Open source' };
const EFFORT_TIP = {
  'drop-in': 'Same input; the old fields come back.',
  'small change': 'Same input or one more field; some field names change or are missing.',
  rewrite: 'A different kind of answer: plan a rewrite of this part.',
};

export function optionsList(options, apiName) {
  if (!options?.length) return null;
  const box = el('div', { class: 'options' });
  box.append(el('h4', {}, options.length === 1 ? 'Replacement option' : `${options.length} replacement options`));
  const ol = el('ol', { class: 'option-list' });
  for (const o of options) {
    const li = el('li', { class: `option option-${o.kind}` });
    const head = el('p', { class: 'option-head' });
    // Row 6136: Official successor / Lowest cost / Most likely to last, with the reason in the tooltip.
    if ((o.labels || []).length) { head.append(el('span', { class: 'badge', title: o.role_why || 'The replacement the vendor\'s own notice names' }, o.labels.join(', '))); head.append(document.createTextNode(' ')); }
    head.append(el('span', { class: 'option-kind muted small' }, KIND[o.kind] || o.kind));
    head.append(document.createTextNode(' '));
    head.append(el('a', { href: o.url, target: '_blank', rel: 'noopener', title: `${o.name}: its docs, in a new tab` }, o.name));
    head.append(document.createTextNode(' '));
    head.append(el('span', { class: `effort effort-${o.effort.replace(/\s+/g, '-')}`, title: `${EFFORT_TIP[o.effort] || ''}${o.effort_why ? ` Here: ${o.effort_why}.` : ''}` }, o.size ? `${o.effort}, effort ${o.size}` : o.effort));
    li.append(head);
    li.append(el('p', { class: 'small' }, o.covers));
    if (o.role_why) li.append(el('p', { class: 'small muted' }, o.role_why));
    if (o.warning) li.append(el('p', { class: 'small' }, `Watch out: ${o.warning}`));
    if (o.migration_url || o.pricing_url) {
      const lk = el('p', { class: 'small' });
      if (o.migration_url) lk.append(el('a', { href: o.migration_url, target: '_blank', rel: 'noopener', title: `How to move to ${o.name}, in a new tab` }, 'Migration guide'));
      if (o.migration_url && o.pricing_url) lk.append(document.createTextNode(' · '));
      if (o.pricing_url) lk.append(el('a', { href: o.pricing_url, target: '_blank', rel: 'noopener', title: `${o.name} pricing, on its own site, in a new tab` }, 'Pricing'));
      li.append(lk);
    }
    if (o.input) li.append(el('p', { class: 'small muted' }, `You send: ${o.input}.`));
    const fieldsLine = el('p', { class: 'small' });
    if (o.compared && o.fields.length) fieldsLine.textContent = `Old fields that come back: ${o.fields.slice(0, 10).join(', ')}${o.fields.length > 10 ? ` and ${o.fields.length - 10} more` : ''}.${o.missing.length ? ` Missing: ${o.missing.length}.` : ''}`;
    else if (o.missing.length) fieldsLine.textContent = `None of the ${o.missing.length} old fields come back as fields.`;
    else fieldsLine.textContent = 'Not compared field by field yet: check its docs.';
    li.append(fieldsLine);
    if (o.kind === 'foxapis' && o.trial) {
      li.append(el('a', { href: o.trial, class: 'btn trial-link', target: '_blank', rel: 'noopener', 'data-api': apiName, title: 'Create a free FoxAPIs key (no card) in a new tab. The code above already calls it: put the key in FOXAPIS_KEY.' }, 'Get a free key for this code'));
    }
    if (o.checked) li.append(el('p', { class: 'small muted' }, `Read on ${o.checked}.`));
    ol.append(li);
  }
  box.append(ol);
  return box;
}

function curlTest(ep) {
  const body = JSON.stringify(ep.sample || {});
  return `# Test that the replacement answers (needs a FoxAPIs key in FOXAPIS_KEY)\ncurl -sS -X ${ep.method || 'POST'} "https://api.foxapis.com${ep.path}" \\\n  -H "Authorization: Bearer $FOXAPIS_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${body.replace(/'/g, "'\\''")}'`;
}

// One id for this page view only (kept in memory, never stored): the free-run counter also counts by network.
let pageSession = null;
function sessionId(win) {
  if (!pageSession) { try { pageSession = `sw-${win.crypto.randomUUID()}`; } catch { pageSession = `sw-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`; } }
  return pageSession;
}

// The top of an answer, for the page: the first 8 fields with a value.
export function answerPreview(data) {
  const root = data?.profile || data?.result || data;
  if (!root || typeof root !== 'object') return [];
  const out = [];
  for (const [k, v] of Object.entries(root)) {
    if (['success', 'credits_used', 'free_runs_left', 'limit'].includes(k)) continue;
    if (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length)) continue;
    out.push([k, typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v).slice(0, 80)]);
    if (out.length >= 8) break;
  }
  return out;
}

// A test that the replacement answers. Pasted code: a "Run it once" button (the free run, sample input, no key, nothing from
// the code sent). A repository: the curl command. An endpoint with no sample or an answer that comes later: the curl command.
export function runTest(option, { repo = false, win = window } = {}) {
  const ep = option?.endpoint;
  if (!ep) return null;
  const box = el('div', { class: 'run-test' });
  box.append(el('h4', {}, 'Prove it answers'));
  const canRun = !repo && ep.sample && !ep.async;
  if (canRun) {
    box.append(el('p', { class: 'small' }, `Runs ${ep.method} ${ep.path} once on a sample input (${Object.values(ep.sample).join(', ')}). It is one of the free runs: no key, no sign-up, and nothing from your code is sent.`));
    const btn = el('button', { type: 'button', class: 'btn-quiet run-btn', title: 'Call the replacement once on the sample input and show the real answer', 'aria-label': `Run it once: call ${ep.path} on a sample input` }, 'Run it once');
    const out = el('div', { class: 'run-out', role: 'status' });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      out.replaceChildren(el('p', { class: 'small' }, 'Calling the replacement...'));
      const t0 = Date.now();
      let res;
      let data = null;
      try {
        res = await win.fetch(DEMO_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: sessionId(win), endpoint: ep.path, payload: ep.sample }) });
        data = await res.json().catch(() => null);
      } catch { res = null; }
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      out.replaceChildren();
      if (res?.ok && data) {
        out.append(el('p', { class: 'small run-ok' }, `It answered in ${secs} s. A real answer, not a stored sample:`));
        const dl = el('dl', { class: 'run-fields' });
        for (const [k, v] of answerPreview(data)) { dl.append(el('dt', {}, k)); dl.append(el('dd', {}, v)); }
        out.append(dl);
        if (Number.isFinite(data.free_runs_left)) out.append(el('p', { class: 'small muted' }, `${data.free_runs_left} free run${data.free_runs_left === 1 ? '' : 's'} left today. With a free key, it runs on your own input.`));
      } else if (res && res.status === 429) {
        out.append(el('p', { class: 'small' }, 'This network has used its free run of this replacement. With a free key, the curl test below runs it on your own input.'));
      } else if (res && res.status === 401) {
        out.append(el('p', { class: 'small' }, 'The free runs from this network are used up. With a free key, the curl test below runs it.'));
      } else {
        out.append(el('p', { class: 'small' }, `It did not answer this time (${res ? `HTTP ${res.status}` : 'no connection'}). The curl test below runs it with a key.`));
      }
      btn.disabled = false;
    });
    box.append(btn, out);
  } else if (ep.async) {
    box.append(el('p', { class: 'small' }, 'This replacement answers later (start, then poll), so it is not run here. The curl command starts it.'));
  }
  if (!ep.sample) {
    box.append(el('p', { class: 'small' }, 'Fill in the TODO values in the curl tab above, put a free key in FOXAPIS_KEY, and run it: the answer shows the replacement works.'));
    return box;
  }
  const pre = el('pre', { class: 'code curl-test', tabindex: '0' });
  pre.append(el('code', {}, curlTest(ep)));
  box.append(pre);
  return box;
}
