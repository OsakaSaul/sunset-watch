// Row 5919: the Projects page. Signs in with an emailed link (token in the URL fragment, used only by the button),
// lists the projects, adds one, scans again, turns Watch and the share link on and off, and links the exports.
// Row 6010: Runtime Watch: the runtime key and "Seen in your live traffic".
// Dependency files are read in this page with the Scan page's own parser; only names and versions are sent.
import { callApi, cutShort, CUT_SHORT_SAVE } from '/scan/lib/api.js';
import { countKind, forgetWatch, keepWatch, keptWatch, wishName, wishNext } from '/scan/lib/kept-watch.js';   // row 6847
import { cameFrom } from '/scan/lib/came-from.js';   // row 6617: where the visitor came from, kept with a new account
import { parseManifest } from '/scan/manifests.js';
import { renderFutures } from '/scan/futures-ui.js';   // row 6067: Prescience
import { sayResult, startCheckout, upgradeLine } from '/projects/upgrade.js';   // row 6169: plans

const $ = (id) => document.getElementById(id);
const API = '/projects/api';
const WORDS = { ended: 'Ended', scheduled: 'Ending', moved: 'Moved', deprecated: 'Deprecated', vulnerable: 'Vulnerable', behind: 'Behind', ok: 'OK', unknown: 'Not checked' };
const KIND = { repo: 'GitHub repository', site: 'Website', manifest: 'Dependency files', vendor: 'Company', game: 'Online game' };   // row 6095: game = a game watched from Aftergame   // row 6064: vendor = a company watched from the Doomsday Check
const LINK_RE = /^#(signin|confirm)=(\d+\.[A-Za-z0-9_-]{43})$/;

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const when = (iso) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : 'not yet');
const clearHash = () => history.replaceState(null, '', location.pathname + location.search);
let limits = { projects: 25, watched: 1, companies: 3, exit_pack: false, webhook: false };
let plan = 'free';
// How often a watched project is checked: a website or company weekly; the rest weekly on Free, daily on Pro and Team (src/lib/plan.js).
const everyOf = (kind) => (kind === 'site' || kind === 'vendor' || plan === 'free' ? 'week' : 'day');
const say = (node, r) => sayResult(window, node, r);

function linkStep(kind, token) {
  $('link-box').hidden = false;
  $('signin-box').hidden = true;
  $('link-h').textContent = kind === 'confirm' ? 'Confirm your email' : 'Sign in';
  $('link-text').textContent = kind === 'confirm' ? 'Press the button to confirm this address and sign in.' : 'Press the button to finish signing in on this device.';
  $('link-btn').textContent = kind === 'confirm' ? 'Confirm my email' : 'Sign in';
  watchOffer(false);
  $('link-btn').addEventListener('click', async () => {
    $('link-btn').disabled = true;
    const r = await callApi(window, 'POST', `${API}/${kind === 'confirm' ? 'confirm' : 'session'}`, { token });
    clearHash();
    if (!r.ok) { $('link-error').textContent = r.error; $('link-error').hidden = false; $('link-btn').disabled = false; return; }
    $('link-box').hidden = true;
    if (new URLSearchParams(location.search).get('open') === 'announce') { location.href = '/announce'; return; }   // row 6225
    load();
  }, { once: true });
}

// Row 5950: the upgrade estimate, with its reasons in the tooltip and in a line that opens.
function estimateNode(e) {
  const d = el('details', { class: 'estimate' });
  // Row 6041: the verdict and size first; files touched, breaking changes and the release notes they come from below.
  const files = e.files?.length ? ` Files touched: ${e.files.join(', ')}.` : '';
  const breaking = e.breaking === null ? 'unknown (no release notes on record)' : e.breaking.length ? e.breaking.join('; ') : 'none on our list';
  const why = `${e.reasons.join('; ')}.${files} Breaking changes: ${breaking}.`;
  d.append(el('summary', { title: `Why: ${why}` }, `${e.verdict || ''}${e.verdict ? ' · ' : ''}Estimated work: ${e.effort || e.band}`));
  d.append(el('p', { class: 'small' }, `${why} ${e.note}`));
  if (e.links?.length) {
    const ul = el('ul', { class: 'small estimate-links' });
    for (const u of e.links) { const a = el('a', { href: u, rel: 'noopener', target: '_blank', title: "The release notes this breaking-change list comes from, on the publisher's own site." }, `Release notes: ${u.replace(/^https:\/\//, '')}`); const li = el('li'); li.append(a); ul.append(li); }
    d.append(ul);
  }
  return d;
}

// Row 6257: a package behind its latest major, or a Node.js or Python runtime past or near its end, in a saved repository
// project links to the upgrade check for that repository.
function upgradeLink(i, p) {
  const repo = p && p.kind === 'repo' ? p.target : '';
  let u = null;
  if (i.kind === 'package' && i.status === 'behind' && ['npm', 'pypi'].includes(i.eco) && i.latest) u = { kind: i.eco, name: i.name, from: i.version, to: i.latest };
  if (i.kind === 'runtime' && ['ended', 'scheduled'].includes(i.status) && ['nodejs', 'python'].includes(i.name) && i.target) u = { kind: 'runtime', name: i.name, from: i.version, to: i.target };
  if (!u) return null;
  const q = new URLSearchParams({ ...(repo ? { repo } : {}), ...u });
  return el('a', { href: `/scan/upgrade/?${q}`, title: `See which lines of ${repo ? 'this repository' : 'your code'} the changes from ${u.from} to ${u.to} touch` }, 'What breaks if I upgrade?');
}
// Row 7189: where this project uses it (each place a link), what it does there, and one link to what to do. The server
// works them out (src/lib/where-used.js), so the page says the same as our emails.
function answerLines(i, p, hasUpgrade) {
  const a = i.answers;
  if (!a) return [];
  const out = [];
  const link = (href, text, title) => el('a', { href, target: '_blank', rel: 'noopener', title }, text);
  if (a.places.length) {
    const w = el('span', { class: 'answer muted', title: 'What the last check of this project found' }, 'Where you use it: ');
    a.places.forEach((x, n) => { if (n) w.append(document.createTextNode('; ')); w.append(x.href ? link(x.href, x.text, p.kind === 'repo' ? 'Open this place in your code, in a new tab' : 'Open it in a new tab') : document.createTextNode(x.text)); });
    w.append(document.createTextNode(`${a.more > 0 ? ` and ${a.more} more` : ''}.${a.does ? ` ${a.does}` : ''}`));
    out.push(w);
  }
  const ad = a.advice;
  if (ad) {
    const w = el('span', { class: 'answer', title: 'The next step for this one' }, `What to do: ${ad.text ? `${ad.text} ` : ''}`);
    if (ad.href && !hasUpgrade) w.append(link(ad.href, ad.label, 'Open the advice in a new tab'), document.createTextNode('.'));
    if (ad.text || (ad.href && !hasUpgrade)) out.push(w);
  }
  return out;
}
function itemLine(i, p) {
  const li = el('li');
  li.append(el('span', { class: `st st-${i.status}` }, WORDS[i.status] || i.status), document.createTextNode(` ${i.answers?.title || `${i.name}${i.version ? ` ${i.version}` : ''}`}${i.date ? ` (${i.date})` : ''}`));
  if (i.note) li.append(el('span', { class: 'muted' }, ` ${i.note}`));
  if (i.url) { li.append(document.createTextNode(' ')); li.append(el('a', { href: i.url, target: '_blank', rel: 'noopener', title: 'Open the source in a new tab' }, 'Source')); }
  const up = upgradeLink(i, p);
  li.append(...answerLines(i, p, Boolean(up)));
  if (up) { li.append(document.createTextNode(' ')); li.append(up); }
  if (i.estimate) li.append(estimateNode(i.estimate));
  return li;
}

// Row 6010: "Seen in your live traffic": deprecation signals the runtime watchers saw in this project's API answers.
const shownKeys = new Map();
const KIND_WORDS = { sunset: 'Sunset header', deprecation: 'Deprecation header', link: 'Link to a notice', gone: '410 Gone', warning: 'Deprecation warning', vendor: 'Vendor deprecation header' };
function runtimeSection(p) {
  const sec = el('section', { class: 'runtime', 'aria-label': `Seen in the live traffic of ${p.name}` });
  sec.append(el('h4', { title: 'API answers from your running code that say the API is deprecated or going away: Sunset and Deprecation headers, links to a notice, 410 Gone' }, 'Seen in your live traffic'));
  const key = shownKeys.get(p.id);
  if (key) {
    const k = el('p', { class: 'small key-once' });
    k.append(document.createTextNode('Your runtime key (shown once, copy it now): '), el('code', { class: 'share-url', title: 'The runtime key for this project. Put it in SCRIPTSOLD_RUNTIME_KEY where your code runs.' }, key), document.createTextNode(' '), el('a', { href: '/runtime/', title: 'Copy-paste setup for Node, Python, edge functions, Vercel log drains and webhooks' }, 'Setup'));
    sec.append(k);
  }
  const sig = p.runtime.signals || [];
  if (!sig.length) {
    sec.append(el('p', { class: 'muted small' }, p.runtime.has_key ? 'Nothing yet. Signals appear here when an API your code calls answers with a Sunset or Deprecation header, a notice link or 410 Gone.' : 'Not set up. Make a runtime key, then add one of the watchers from the setup page.'));
    if (!p.runtime.has_key && !key) { const a = el('p', { class: 'small' }); a.append(el('a', { href: '/runtime/', title: 'Copy-paste setup for Node, Python, edge functions, Vercel log drains and webhooks' }, 'How Runtime Watch works')); sec.append(a); }
    return sec;
  }
  const wrap = el('div', { class: 'table-wrap' });
  const t = el('table', { class: 'deps-table runtime-table' });
  const head = el('tr');
  for (const [h, tip] of [['Endpoint', 'Host and path (ids replaced by :id)'], ['Signal', 'What the API answered'], ['Date given', 'The date the API named, if any'], ['First seen', 'When your traffic first showed it (UTC)'], ['Last seen', 'The latest time (UTC)'], ['Calls', 'How many answers carried it']]) head.append(el('th', { scope: 'col', title: tip }, h));
  t.append(el('thead'), el('tbody'));
  t.tHead.append(head);
  for (const s of sig) {
    const tr = el('tr');
    tr.append(el('td', { class: 'share-url' }, `${s.method ? `${s.method} ` : ''}${s.host}${s.path}`));
    const d = el('td');
    d.append(el('span', { title: s.detail }, KIND_WORDS[s.kind] || s.kind), el('br'), el('span', { class: 'muted small' }, s.detail));
    tr.append(d, el('td', {}, s.date || ''), el('td', {}, when(s.first_seen)), el('td', {}, when(s.last_seen)), el('td', {}, String(s.count)));
    t.tBodies[0].append(tr);
  }
  wrap.append(t);
  sec.append(wrap);
  return sec;
}

// Row 6042: the risk score (100 = nothing to fix) and the findings still open, the same numbers as the Scan page.
// Row 6047: Vendor health: one line per vendor behind the APIs and SDKs the project calls (healthy / watch / at risk),
// the dated signs with a link to each record, and the graveyard's named replacement when it has one.
const VH_CLASS = { healthy: 'ok', watch: 'behind', at_risk: 'scheduled', unknown: 'unknown' };
function vendorSection(p) {
  const sec = el('section', { class: 'vendor-health', 'aria-label': `Vendor health for ${p.name}` });
  sec.append(el('h4', { title: 'The companies behind the APIs and SDKs this project calls, checked once a week in public filings and company signals' }, 'Vendor health'));
  const ul = el('ul', { class: 'vendor-list' });
  for (const v of p.vendors) {
    const li = el('li');
    li.append(el('span', { class: `st st-${VH_CLASS[v.tier] || 'unknown'}`, title: v.tip }, v.label), document.createTextNode(' '), el('strong', {}, v.name), document.createTextNode(` (${v.domain}${v.via ? `, ${String(v.via).replace(/^package /, 'package ')}` : ''})`));
    const sig = v.signals || [];
    if (sig.length) {
      li.append(document.createTextNode(': '));
      sig.slice(0, 4).forEach((s, k) => {
        if (k) li.append(document.createTextNode('; '));
        // row 6055: a change on the vendor's own page shows the changed line on hover and links to the page
        li.append(s.kind === 'page_change' ? el('span', { title: s.snippet ? `The changed line: "${s.snippet}"${s.seen ? ` (seen ${s.seen})` : ''}` : 'A change on the vendor\'s own page' }, s.label) : document.createTextNode(`${s.label}${s.date ? ` ${s.date}` : ''}`));
        if (s.url) { li.append(document.createTextNode(' ')); li.append(el('a', { href: s.url, rel: 'noopener nofollow', target: '_blank', title: s.kind === 'page_change' ? 'Open the vendor page that changed' : 'Open the public record behind this sign' }, s.kind === 'page_change' ? 'Page' : 'Record')); }
      });
    } else if (v.tier === 'healthy') li.append(document.createTextNode(': no warning sign at the last check'));
    else if (v.tier === 'unknown') li.append(document.createTextNode(': not checked yet (vendors are checked once a week)'));
    if (v.replacement) {
      li.append(document.createTextNode('. Named replacement: '));
      li.append(v.replacement.url ? el('a', { href: v.replacement.url, rel: 'noopener nofollow', target: '_blank', title: `A replacement on record${v.replacement.for ? ` for ${v.replacement.for}` : ''}` }, v.replacement.name) : document.createTextNode(v.replacement.name));
    }
    if (v.checked_on) li.append(el('span', { class: 'muted small', title: 'When this vendor was last checked' }, ` (checked ${v.checked_on})`));
    // row 6055: how many of the vendor's own pages were read this week
    li.append(el('span', { class: 'muted small', title: `The vendor's own price, docs, changelog and status pages, read once a week for retirement, deprecation and price-change notices${v.pages_checked_on ? `. Last read ${v.pages_checked_on}` : ''}. Pages that block readers or need JavaScript are skipped.` }, ` Last checked pages: ${v.pages_checked || 0}`));
    ul.append(li);
  }
  sec.append(ul, el('p', { class: 'muted small' }, 'Signals, not an announcement: nothing here says a vendor is closing. You get one email if a vendor of a watched project moves into "at risk".'));
  return sec;
}

const riskTip = 'Risk score: 100 minus points for what this check found (an API that shut down, a runtime or library past its end of life, a vulnerable or deprecated version...). 100 means nothing to fix. The same score as the Scan page.';
const openTip = 'Findings still open: anything ended, ending, moved, deprecated or known vulnerable. Behind its latest major alone is not counted.';
const riskText = (p) => (p.risk_score == null ? 'Not scored yet' : `Risk score ${p.risk_score}/100`);
const openText = (p) => (p.open_findings == null ? '' : `${p.open_findings} open finding${p.open_findings === 1 ? '' : 's'}`);

function card(p) {
  const box = el('article', { class: 'project', 'data-id': String(p.id), 'data-target': p.kind === 'repo' ? p.target : '', id: `p-${p.id}`, tabindex: '-1' });
  const h = el('h3');
  // Row 6032: a GitLab project is stored as gitlab.com/<path>; row 6046: bitbucket.org/<ws>/<repo>, dev.azure.com/<org>/<project>/_git/<repo>
  if (p.kind === 'repo') {
    const first = p.target.split('/')[0];
    const host = { 'gitlab.com': ['GitLab', 'https://gitlab.com/'], 'bitbucket.org': ['Bitbucket', 'https://bitbucket.org/'], 'dev.azure.com': ['Azure DevOps', 'https://dev.azure.com/'] }[first];
    h.append(el('a', { href: host ? `${host[1]}${p.target.slice(first.length + 1)}` : `https://github.com/${p.target}`, target: '_blank', rel: 'noopener', title: `Open the repository on ${host ? host[0] : 'GitHub'} in a new tab` }, p.name));
  }
  else if (p.kind === 'site') h.append(el('a', { href: p.target, target: '_blank', rel: 'noopener', title: 'Open the website in a new tab' }, p.name));
  else if (p.kind === 'vendor') h.append(el('a', { href: `/doomsday/${encodeURIComponent(p.target)}`, title: 'Open this company\'s Doomsday Check' }, p.name));
  else if (p.kind === 'game' && !String(p.target).includes('~')) h.append(el('a', { href: `/aftergame/${encodeURIComponent(p.target)}`, title: 'Open this game on Aftergame' }, p.name));
  else h.textContent = p.name;
  box.append(h);
  box.append(el('p', { class: 'meta muted small' }, `${KIND[p.kind]}. Checked ${when(p.checked_at)}.${p.watched ? ` Watched: checked every ${everyOf(p.kind)}, and you get an email only when ${p.kind === 'vendor' ? 'the company moves into at risk' : p.kind === 'game' ? 'a shutdown is announced or its date changes' : 'something new appears (at most one a week)'}.` : ''}`));
  // Row 6177: a company shows its Doomsday verdict first, the same as its Doomsday page.
  if (p.doom) {
    const v = el('div', { class: 'doom-verdict' });
    const head = el('p', {});
    head.append(el('strong', { class: `st st-${p.doom.tier === 'at_risk' ? 'ended' : p.doom.tier === 'watch' ? 'deprecated' : p.doom.tier === 'healthy' ? 'ok' : 'unknown'}`, title: 'Healthy: no warning sign. Watch: one. At risk: two or more at once.' }, p.doom.label), document.createTextNode(p.doom.findings.length ? ' ' : (p.doom.tier === 'healthy' ? ' No warning sign at the last check.' : ' Not enough read yet to say.')));
    v.append(head);
    if (p.doom.findings.length) {
      const ul = el('ul', { class: 'items' });
      for (const f of p.doom.findings) {
        const li = el('li', {}, `${f.text}${/\.$/.test(f.text) ? '' : '.'} `);
        if (f.url) li.append(el('a', { href: f.url, target: '_blank', rel: 'noopener nofollow', title: 'The record or page behind this sign (new tab)' }, 'Source'));
        ul.append(li);
      }
      v.append(ul);
    }
    box.append(v);
  }
  if (p.checked_at && p.kind !== 'vendor') { const rs = el('p', { class: 'risk-line small' }); rs.append(el('span', { title: riskTip }, riskText(p)), document.createTextNode(' · '), el('span', { title: openTip }, openText(p))); box.append(rs); }
  if (p.check_error) box.append(el('p', { class: 'error small' }, `The last check did not finish: ${p.check_error}`));
  const c = el('p', { class: 'counts' });
  for (const k of ['ended', 'scheduled', 'vulnerable', 'deprecated', 'moved', 'behind', 'ok', 'unknown']) if (p.counts[k]) c.append(el('span', { class: `st-${k}` }, `${WORDS[k]}: ${p.counts[k]}`));
  if (!p.checked_at) c.append(el('span', { class: 'muted' }, 'Not checked yet.'));
  if (!p.doom) box.append(c);   // row 6177: a company's verdict replaces the package counts
  if (p.estimate_total) box.append(el('p', { class: 'estimate-total', title: p.estimate_rules || '' }, p.estimate_total.text));
  if (p.items.length) {
    const ul = el('ul', { class: 'items' });
    for (const i of p.items.slice(0, 12)) ul.append(itemLine(i, p));
    box.append(ul);
    if (p.items.length > 12) box.append(el('p', { class: 'muted small' }, `And ${p.items.length - 12} more in the PDF and CSV.`));
  } else if (p.checked_at && !p.check_error && !p.doom) box.append(el('p', { class: 'small' }, 'Nothing ended, ending, moved, deprecated, vulnerable or behind its latest major.'));
  for (const n of p.notes || []) box.append(el('p', { class: 'muted small' }, n));
  if (p.futures && (p.futures.lanes.sure.total || p.futures.lanes.likely.total || p.futures.lanes.safe.total)) box.append(renderFutures(p.futures));   // row 6067
  if (p.vendors && p.vendors.length && !p.doom) box.append(vendorSection(p));   // row 6177: a company shows its verdict instead
  if (p.runtime) box.append(runtimeSection(p));

  const tools = el('div', { class: 'tools' });
  const status = el('p', { class: 'small', role: 'status' });
  const act = async (path, body, busy) => {
    status.textContent = busy;
    const r = await callApi(window, 'POST', `${API}/projects/${p.id}/${path}`, body);
    if (!r.ok && !r.data?.project) { say(status, r); return; }
    box.replaceWith(card(r.data.project));
    if (r.data.error) document.querySelector(`.project[data-id="${p.id}"] .error`)?.focus();
  };
  if (p.kind === 'vendor' || p.kind === 'game') {
    // a company has nothing to scan: its warning signs are looked up weekly (row 6095: a game too, from its publisher's page)
  } else if (p.kind !== 'manifest') {
    const re = el('button', { type: 'button', class: 'btn', title: 'Check this project again now', 'aria-label': `Scan ${p.name} again now` }, 'Scan again');
    re.addEventListener('click', () => act('rescan', {}, 'Checking... this can take up to a minute.'));
    tools.append(re);
  } else {
    const re = el('button', { type: 'button', class: 'btn', title: 'Check these packages and runtimes again now', 'aria-label': `Check ${p.name} again now` }, 'Check again');
    re.addEventListener('click', () => act('rescan', {}, 'Checking...'));
    tools.append(re);
  }
  const w = el('button', { type: 'button', class: 'btn-quiet', 'aria-pressed': String(p.watched), title: p.watched ? 'Stop the emails for this project' : (p.kind === 'vendor' || p.kind === 'game') ? `Email me when something about this changes (your plan watches ${limits.companies} companies)` : `Email me when something in this project changes (your plan watches ${limits.watched} project${limits.watched === 1 ? '' : 's'})`, 'aria-label': p.watched ? `Stop watching ${p.name}` : `Watch ${p.name}` }, p.watched ? 'Stop watching' : 'Watch');
  w.addEventListener('click', () => act('watch', { on: !p.watched }, 'Saving...'));
  tools.append(w);
  for (const [f, label, tip] of [['pdf', 'PDF', 'Download a PDF report'], ['csv', 'CSV', 'Download every item as CSV'], ['cdx.json', 'SBOM', 'Download a CycloneDX 1.5 SBOM (JSON)'], ['exit-pack.zip', 'Exit-plan pack', 'Download the exit-plan evidence pack (zip): register, exit plans for critical items, SHA-256 hashes; with your saved fields also the DORA register of information, the CRA file and the supplier evidence sheet']]) {
    if (f === 'exit-pack.zip' && !limits.exit_pack) {
      // Row 6169: the pack comes with Pro and Team; on Free the button explains that in place.
      const xb = el('button', { type: 'button', class: 'btn-quiet', title: `${tip} (Pro and Team)`, 'aria-label': `${tip} for ${p.name}` }, label);
      xb.addEventListener('click', () => { status.textContent = ''; status.append(upgradeLine(window, 'The exit-plan evidence pack comes with Pro and Team.', { plan: 'pro' })); });
      tools.append(xb);
      continue;
    }
    tools.append(el('a', { class: 'btn-quiet', href: `${API}/projects/${p.id}/export.${f}`, download: '', title: tip, 'aria-label': `${tip} for ${p.name}` }, label));
  }
  // Row 6256: one list of everything the project depends on: code, website, tools added by hand, with end dates.
  if (p.kind !== 'vendor' && p.kind !== 'game') tools.append(el('a', { class: 'btn-quiet', href: `/projects/dependencies.html?id=${p.id}`, title: 'One list of what this project relies on: code, its website, and the paid tools, hosting and databases you add, with end dates and their sources', 'aria-label': `Everything ${p.name} depends on` }, 'Everything it depends on'));
  // Row 6227: the fields only the company knows, for the DORA register of information and the CRA file.
  if (p.kind !== 'vendor' && p.kind !== 'game') tools.append(el('a', { class: 'btn-quiet', href: `/projects/compliance.html?id=${p.id}`, title: 'Fill the fields only your company knows for the DORA register of information and the Cyber Resilience Act file; the exit-plan pack then carries them', 'aria-label': `Register and CRA fields for ${p.name}` }, 'Register and CRA fields'));
  // Row 5965: Fix-it pull requests, shown only while Fix-it is turned on for the site (p.fixit is absent otherwise).
  if (p.fixit) {
    const fx = el('button', { type: 'button', class: 'btn-quiet', 'data-fixit': '', 'aria-pressed': String(p.fixit.on), title: p.fixit.on ? 'Stop Fix-it pull requests for this repository (an open one stays until you close it)' : 'Let Scriptsold open a pull request that replaces a dead API call: you review it and merge it yourself. Opens GitHub in a new tab to grant write access to this repository only.', 'aria-label': p.fixit.on ? `Turn Fix-it off for ${p.name}` : `Enable Fix-it for ${p.name}` }, p.fixit.on ? 'Turn Fix-it off' : 'Enable Fix-it');
    fx.addEventListener('click', async () => {
      status.textContent = 'Saving...';
      const r = await callApi(window, 'POST', `${API}/projects/${p.id}/fixit`, { on: !p.fixit.on });
      if (!r.ok) { say(status, r); return; }
      if (r.data.install_url) window.open(r.data.install_url, '_blank', 'noopener');
      const fresh = card(r.data.project);
      box.replaceWith(fresh);
      if (r.data.install_url && fixing && sameTarget(fixing, p.target)) {   // row 6848: begun from a scan result
        callApi(window, 'POST', '/scan/api/start', { from: '/scan/', kind: 'repository', step: 'fix_on' });
        fixing = null;
        const w = el('p', { class: 'watch-note', role: 'status' });
        w.append(`Fix-it is on for ${p.name}. Last step: give it access on GitHub. If GitHub did not open, `, el('a', { href: r.data.install_url, target: '_blank', rel: 'noopener', title: 'Opens GitHub in a new tab, where you pick this repository' }, 'open it here'), '. Then it looks for the fix at your next push to the default branch.');
        fresh.querySelector('h3').after(w);
      }
    });
    tools.append(fx);
  }
  // Row 6010: Runtime Watch key. A new key is shown once; replacing it stops the old one at once.
  if (p.runtime) {
    const rk = el('button', { type: 'button', class: 'btn-quiet', title: p.runtime.has_key ? 'Make a new runtime key for this project: the old key stops working at once' : 'Make a key for the Scriptsold runtime watchers, so this project shows deprecations seen in your live API traffic (setup at scriptsold.com/runtime/)', 'aria-label': p.runtime.has_key ? `Replace the runtime key of ${p.name}` : `Make a runtime key for ${p.name}` }, p.runtime.has_key ? 'Replace runtime key' : 'Runtime key');
    rk.addEventListener('click', async () => {
      if (p.runtime.has_key && rk.dataset.sure !== '1') { rk.dataset.sure = '1'; rk.textContent = 'Press again: the old key stops'; return; }
      status.textContent = 'Making a key...';
      const r = await callApi(window, 'POST', `${API}/projects/${p.id}/runtime-key`, { on: true });
      if (!r.ok) { status.textContent = r.error; return; }
      shownKeys.set(p.id, r.data.key);
      box.replaceWith(card(r.data.project));
    });
    tools.append(rk);
  }
  const sh = el('button', { type: 'button', class: 'btn-quiet', title: p.share_url ? 'Turn the public link off: it stops working at once' : 'Make a public read-only link to this report (search engines do not index it)', 'aria-label': p.share_url ? `Stop sharing ${p.name}` : `Share ${p.name}` }, p.share_url ? 'Stop sharing' : 'Share link');
  sh.addEventListener('click', () => act('share', { on: !p.share_url }, 'Saving...'));
  tools.append(sh);
  const del = el('button', { type: 'button', class: 'btn-quiet', title: 'Delete this project and its results', 'aria-label': `Delete ${p.name}` }, 'Delete');
  del.addEventListener('click', async () => {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Press again to delete'; return; }
    const r = await callApi(window, 'DELETE', `${API}/projects/${p.id}`);
    if (r.ok) { box.remove(); load(); } else status.textContent = r.error;
  });
  tools.append(del);
  box.append(tools);
  if (p.share_url) {
    const s = el('p', { class: 'small' });
    s.append(document.createTextNode('Public link: '), el('a', { href: p.share_url, class: 'share-url', target: '_blank', rel: 'noopener', title: 'Open the shared page in a new tab' }, p.share_url));
    box.append(s);
  }
  box.append(status);
  return box;
}

function render(data) {
  limits = data.limits;
  plan = data.plan || 'free';
  $('account').hidden = false;
  $('signin-box').hidden = true;
  $('whoami').textContent = `Signed in as ${data.email}.`;
  const watched = data.projects.filter((p) => p.watched).length;
  const companies = data.projects.filter((p) => p.watched && (p.kind === 'vendor' || p.kind === 'game')).length;
  $('limits').textContent = `${data.projects.length} of ${limits.projects} projects. Watching ${watched - companies} of ${limits.watched} projects and ${companies} of ${limits.companies} companies on ${data.plan_name || 'Free'}.`;
  planLine(data);
  teamBoard(data.team_projects);
  overview(data.projects);
  const list = $('list');
  list.replaceChildren();
  if (!data.projects.length) list.append(el('p', { class: 'muted' }, 'No projects yet. Add one above, or press "Watch this" under a result on the Scan page.'));
  for (const p of data.projects) list.append(card(p));
}

// Row 6042: repositories, websites and dependency files together, one row each: last check, risk score, open findings.
// A name jumps to its card on this page; nothing navigates away.
function overview(projects) {
  const box = $('overview');
  box.replaceChildren();
  if (!projects.length) return;
  const t = el('table', { class: 'overview' });
  const head = el('tr');
  for (const [h, tip] of [['Project', 'Jump to the project below'], ['Type', 'Repository, website or dependency files'], ['Last check', 'When it was last checked'], ['Risk score', riskTip], ['Open findings', openTip], ['Watched', 'Checked again on a schedule, with an email only when something new appears']]) head.append(el('th', { scope: 'col', title: tip }, h));
  const th = el('thead'); th.append(head);
  t.append(el('caption', { class: 'vh' }, 'Your projects'), th);
  const body = el('tbody');
  for (const p of projects) {
    const tr = el('tr');
    const a = el('a', { href: `#p-${p.id}`, title: `Jump to ${p.name} on this page` }, p.name);
    a.addEventListener('click', (ev) => { ev.preventDefault(); const c = document.getElementById(`p-${p.id}`); if (c) { c.scrollIntoView({ block: 'start' }); c.focus({ preventScroll: true }); } });
    const td = el('td'); td.append(a);
    tr.append(td, el('td', {}, KIND[p.kind]), el('td', {}, p.checked_at ? when(p.checked_at) : 'Not yet'), el('td', { title: riskTip }, p.risk_score == null ? '-' : `${p.risk_score}/100`), el('td', { title: openTip }, p.open_findings == null ? '-' : String(p.open_findings)), el('td', {}, p.watched ? `Yes, every ${everyOf(p.kind)}` : 'No'));
    body.append(tr);
  }
  t.append(body);
  box.append(t);
}

// Row 6042: a link from the watch email (#p-<id>) opens the page at that project.
function focusFromHash() {
  const m2 = /^#p-(\d+)$/.exec(location.hash || '');
  const c = m2 && document.getElementById(`p-${m2[1]}`);
  if (c) { c.scrollIntoView({ block: 'start' }); c.focus({ preventScroll: true }); }
}

// Row 6064: "Watch this company" on the Doomsday Check links here with ?watch_company=<domain>. The address keeps the
// wish, and the sign-in email carries it too (next "company:<domain>"), so it survives the emailed link.
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
function companyWish() {
  const d = (new URLSearchParams(location.search).get('watch_company') || '').toLowerCase();
  return DOMAIN_RE.test(d) && d.length <= 120 ? d : null;
}
function forgetCompany() {
  const q = new URLSearchParams(location.search);
  q.delete('watch_company');
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
}
// Row 6095: "Warn me before the servers close" on Aftergame links here with ?watch_game=<slug> (a game we list) or
// ?watch_game_name=<name>&watch_game_site=<publisher page> (one we do not). Like the company wish, the sign-in email keeps it.
const GAME_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function gameWish() {
  const q = new URLSearchParams(location.search);
  const slug = (q.get('watch_game') || '').toLowerCase();
  if (GAME_SLUG_RE.test(slug) && slug.length <= 120) return { slug, label: slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') };
  const name = (q.get('watch_game_name') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const site = (q.get('watch_game_site') || '').trim().replace(/^https?:\/\//i, '').slice(0, 200);
  if (name && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[A-Za-z0-9._~\/-]*)?$/i.test(site)) return { name, site, label: name };
  return null;
}
function gameNext(w) {
  if (w.slug) return `game:${w.slug}`;
  const ns = w.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return ns ? `game:${ns}@${w.site.toLowerCase().replace(/\/+$/, '')}` : undefined;
}
function forgetGame() {
  const q = new URLSearchParams(location.search);
  for (const k of ['watch_game', 'watch_game_name', 'watch_game_site']) q.delete(k);
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
}
function gameOffer(signedIn) {
  const w = gameWish();
  $('game-offer')?.remove();
  if (!w) return;
  const box = el('section', { class: 'panel', id: 'game-offer', 'aria-labelledby': 'game-h' });
  box.append(el('h2', { id: 'game-h' }, `Warn me before ${w.label}'s servers close`));
  if (!signedIn) {
    box.append(el('p', {}, `Sign in below with your email, and we will save this watch on your account: one email when a shutdown of ${w.label} is announced or its date changes.`));
    $('signin-box').before(box);
    return;
  }
  box.append(el('p', {}, w.slug ? `One email when the closing date of ${w.label} is near or changes.` : `We read ${w.site} once a week and email you if it announces the end of ${w.label}'s online service.`));
  const yes = el('button', { type: 'button', class: 'btn', title: `Save a watch on ${w.label}`, 'aria-label': `Watch ${w.label}` }, 'Save this watch');
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Do not save this watch', 'aria-label': 'No thanks' }, 'No thanks');
  const st = el('p', { role: 'status', class: 'small' });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    st.textContent = 'Saving...';
    const body = w.slug ? { kind: 'game', target: w.slug, watch: true } : { kind: 'game', name: w.name, site: w.site, watch: true };
    const r = await callApi(window, 'POST', `${API}/projects`, body);
    if (!r.ok && r.status !== 409) { say(st, r); yes.disabled = false; return; }
    forgetGame();
    st.textContent = r.status === 409 ? `You already watch ${w.label}.` : `Saved.${r.data.watch_note ? ` ${r.data.watch_note}` : ` Watching ${w.label}.`}`;
    noteUpgrade(st, r);
    load();
  });
  no.addEventListener('click', () => { forgetGame(); box.remove(); });
  box.append(el('p', { class: 'actions' }), st);
  box.querySelector('.actions').append(yes, document.createTextNode(' '), no);
  $('account').prepend(box);
}
// Row 6119: Prescience's "Watch it every week" links here with ?watch_repo=<project target>. Like the company and game
// wishes, the sign-in email keeps it (next "repo:<target>"); the projects API checks the address again when it is saved.
function repoWish() {
  const r = (new URLSearchParams(location.search).get('watch_repo') || '').trim();
  return /^[A-Za-z0-9._~\/%-]+$/.test(r) && r.includes('/') && r.length <= 250 ? r : null;
}
function forgetRepo() {
  const q = new URLSearchParams(location.search);
  q.delete('watch_repo');
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
}
function repoOffer(signedIn) {
  const r = repoWish();
  if (!r) return;   // row 6177: a saved answer stays on screen after the reload
  $('repo-offer')?.remove();
  const box = el('section', { class: 'panel', id: 'repo-offer', 'aria-labelledby': 'repo-h' });
  box.append(el('h2', { id: 'repo-h' }, `Watch ${r}`));
  if (!signedIn) {
    box.append(el('p', {}, `Sign in below with your email, and we will save ${r} as a watched project: checked every week, one email when something it depends on changes.`));
    $('signin-box').before(box);
    return;
  }
  box.append(el('p', {}, `Save ${r} as a project, checked every week: one email when something it depends on announces an end or changes its date.`));
  const yes = el('button', { type: 'button', class: 'btn', title: `Save ${r} as a project and watch it`, 'aria-label': `Watch ${r}` }, 'Save and watch');
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Do not save this repository', 'aria-label': 'No thanks' }, 'No thanks');
  const st = el('p', { role: 'status', class: 'small' });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    st.textContent = 'Saving and checking... this can take up to a minute.';
    const res = await callApi(window, 'POST', `${API}/projects`, { kind: 'repo', target: r, watch: true });
    if (cutShort(res)) { forgetRepo(); box.querySelector('.actions')?.remove(); st.textContent = CUT_SHORT_SAVE; load(); return; }   // row 6436
    if (!res.ok && res.status !== 409) { say(st, res); yes.disabled = false; return; }
    forgetRepo();
    box.querySelector('.actions')?.remove();
    st.textContent = res.status === 409 ? `${r} is already one of your projects.` : `Saved ${res.data.project.name}.${res.data.watch_note ? ` ${res.data.watch_note}` : ' Watching it.'}`;
    noteUpgrade(st, res);
    load();
  });
  no.addEventListener('click', () => { forgetRepo(); box.remove(); });
  box.append(el('p', { class: 'actions' }), st);
  box.querySelector('.actions').append(yes, document.createTextNode(' '), no);
  $('account').prepend(box);
  yes.click();   // row 6177: saved on arrival, as asked before sign-in
}
function companyOffer(signedIn) {
  const d = companyWish();
  if (!d) return;   // row 6177: a saved answer stays on screen after the reload
  $('company-offer')?.remove();
  const box = el('section', { class: 'panel', id: 'company-offer', 'aria-labelledby': 'company-h' });
  box.append(el('h2', { id: 'company-h' }, `Watch ${d}`));
  if (!signedIn) {
    box.append(el('p', {}, `Sign in below with your email, and we will add ${d} to your projects as a watched company: one email if it moves into "at risk".`));
    $('signin-box').before(box);
    return;
  }
  box.append(el('p', {}, `Get one email if ${d} moves into "at risk" (two or more warning signs at once in public filings and company signals). Signals, not an announcement.`));
  const yes = el('button', { type: 'button', class: 'btn', title: `Add ${d} to your projects and watch it`, 'aria-label': `Watch ${d}` }, `Watch ${d}`);
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Do not add this company', 'aria-label': 'No thanks' }, 'No thanks');
  const st = el('p', { role: 'status', class: 'small' });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    st.textContent = 'Adding...';
    const r = await callApi(window, 'POST', `${API}/projects`, { kind: 'vendor', target: d, watch: true });
    if (!r.ok && r.status !== 409) { say(st, r); yes.disabled = false; return; }
    forgetCompany();
    box.querySelector('.actions')?.remove();
    if (r.status === 409) {
      // Row 6177: saved before (say at the free limit) but not watched: turn Watch on now, or show the upgrade.
      const me = await callApi(window, 'GET', `${API}/me`);
      const p = me.ok && (me.data.projects || []).find((x) => x.kind === 'vendor' && x.target === d);
      const w = p && !p.watched ? await callApi(window, 'POST', `${API}/projects/${p.id}/watch`, { on: true }) : null;
      if (w && !w.ok) say(st, w);
      else st.textContent = w ? `Watching ${d}.` : p && p.watched ? `You already watch ${d}.` : `${d} is already one of your projects.`;
    } else {
      st.textContent = `Added ${d}.${r.data.watch_note ? ` ${r.data.watch_note}` : ' Watching it.'}`;
      noteUpgrade(st, r);
    }
    load();
  });
  no.addEventListener('click', () => { forgetCompany(); box.remove(); });
  box.append(el('p', { class: 'actions' }), st);
  box.querySelector('.actions').append(yes, document.createTextNode(' '), no);
  $('account').prepend(box);
  // Row 6177: they pressed Watch before signing in, so save it on arrival: the company is on the page, with its findings.
  yes.click();
}

// Row 6169: the plan line (plan, renewal, Manage billing), Team seats and the shared board.
function noteUpgrade(node, r) {
  if (r && r.ok && r.data && r.data.upgrade) node.append(' ', upgradeLine(window, '', r.data.upgrade));
}
function planLine(data) {
  const line = $('plan-line');
  line.replaceChildren();
  api('GET', '/billing').then((b) => {
    if (!b.ok) return;
    const d = b.data;
    line.append(`Plan: ${d.name}${d.own && d.cycle ? `, billed ${d.cycle === 'annual' ? 'yearly' : 'monthly'}` : ''}${d.own && d.until ? `, renews or ends ${d.until.slice(0, 10)}` : ''}${!d.own && d.plan === 'team' ? ' (a seat on a team)' : ''}${d.fix_until ? `, included with your whole fix until ${d.fix_until.slice(0, 10)}` : ''}. `);
    if (d.manage) {
      const mb = el('button', { type: 'button', class: 'btn-quiet', title: 'Change the card, switch plans or cancel on the Stripe billing page (new tab)' }, 'Manage billing');
      mb.addEventListener('click', async () => {
        const tab = window.open('', '_blank');
        const r = await callApi(window, 'POST', `${API}/billing/portal`, {});
        if (r.ok && r.data.url) { tab.opener = null; tab.location.href = r.data.url; } else { tab?.close(); line.append(` ${r.error}`); }
      });
      line.append(mb);
    } else if (d.plan === 'free') line.append(el('a', { href: '/pricing', target: '_blank', rel: 'noopener', title: 'What Free, Pro and Team include (opens in a new tab)' }, 'Compare plans'));
    // Row 7315: a paid whole fix opens again from here, also for somebody who closed the window right after paying.
    for (const f of d.fixes || []) {
      const what = `${{ 'google-custom-search': 'Google search', 'openai-tts-whisper': 'OpenAI speech', 'openai-gpt-image-2': 'OpenAI images', 'gpt-4o': 'OpenAI models', 'firebase-dynamic-links': 'Firebase links', 'gemini-flash-vertex': 'Gemini on Google Cloud' }[f.api_id] || 'code'}, ${f.target || `bought ${f.paid_at.slice(0, 10)}`}`;
      const go = el('button', { type: 'button', class: 'btn-quiet', title: 'Opens the page with the whole change you paid for (new tab)', 'aria-label': `Open your whole fix, ${what}` }, `Open your whole fix (${what})`);
      go.addEventListener('click', async () => {
        const tab = window.open('', '_blank');
        const r = await callApi(window, 'POST', `${API}/billing/fix`, { id: f.id });
        if (r.ok && r.data.url) { if (tab) { tab.opener = null; tab.location.href = r.data.url; } else window.location.href = r.data.url; } else { tab?.close(); line.append(` ${r.error}`); }
      });
      line.append(' ', go);
    }
    $('team-box').hidden = !(d.own && d.plan === 'team');
    if (d.own && d.plan === 'team') teamList(d.members);
  });
}
const api = (method, path, body) => callApi(window, method, `${API}${path}`, body);
function teamList(members) {
  const ul = $('team-list');
  ul.replaceChildren();
  for (const m of members) {
    const li = el('li', {}, `${m} `);
    const rm = el('button', { type: 'button', class: 'btn-quiet', title: `Remove ${m} from the team`, 'aria-label': `Remove ${m}` }, 'Remove');
    rm.addEventListener('click', async () => { const r = await api('POST', '/billing/team', { email: m, remove: true }); if (r.ok) teamList(r.data.members); else say($('team-result'), r); });
    li.append(rm);
    ul.append(li);
  }
}
$('team-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const r = await api('POST', '/billing/team', { email: $('team-email').value.trim() });
  if (r.ok) { $('team-email').value = ''; $('team-result').textContent = 'Added. They sign in on this page with that address.'; teamList(r.data.members); } else say($('team-result'), r);
});
function teamBoard(projects) {
  const box = $('team-board');
  box.hidden = !(projects && projects.length);
  if (box.hidden) return;
  const list = $('board-list');
  list.replaceChildren();
  const t = el('table', { class: 'overview' });
  const head = el('tr');
  for (const h of ['Project', 'Owner', 'Last check', 'Watched']) head.append(el('th', { scope: 'col' }, h));
  t.append(head);
  for (const p of projects) {
    const tr = el('tr');
    tr.append(el('td', {}, p.name), el('td', {}, p.owner), el('td', {}, when(p.checked_at)), el('td', {}, p.watched ? 'Yes' : 'No'));
    t.append(tr);
  }
  list.append(t);
}

// Row 6169: "Upgrade" on /pricing for someone not signed in links here with ?plan=pro_monthly (or team_annual ...).
// The address and the sign-in email keep the wish; once signed in, a box offers the payment page (in a new tab).
const PLAN_RE = /^(pro|team)_(monthly|annual)$/;
function planWish() {
  const v = new URLSearchParams(location.search).get('plan') || '';
  return PLAN_RE.test(v) ? v : null;
}
function forgetPlan() {
  const q = new URLSearchParams(location.search);
  q.delete('plan');
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
}
function planOffer(signedIn) {
  const w = planWish();
  $('plan-offer')?.remove();
  if (!w) return;
  const [p, cycle] = w.split('_');
  const name = p === 'team' ? 'Team' : 'Pro';
  const box = el('section', { class: 'panel', id: 'plan-offer', 'aria-labelledby': 'plan-h' });
  box.append(el('h2', { id: 'plan-h' }, `Upgrade to ${name}`));
  if (!signedIn) {
    box.append(el('p', {}, `Sign in below with your email. Then you can pay for ${name} (${cycle === 'annual' ? 'yearly' : 'monthly'}) on this page.`));
    $('signin-box').before(box);
    return;
  }
  if (plan === p || (plan === 'team' && p === 'pro')) { forgetPlan(); return; }
  box.append(el('p', {}, `Pay for ${name}, billed ${cycle === 'annual' ? 'yearly' : 'monthly'}. The Stripe payment page opens in a new tab; your plan changes here as soon as it is paid.`));
  const yes = el('button', { type: 'button', class: 'btn', title: `Open the ${name} payment page in a new tab (Stripe)` }, `Continue to payment`);
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Stay on the current plan' }, 'Not now');
  const st = el('p', { role: 'status', class: 'small' });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    st.textContent = 'Opening the payment page...';
    const r = await startCheckout(window, p, cycle);
    yes.disabled = false;
    if (r.ok) { st.textContent = 'The payment page is open in a new tab. Reload this page after paying.'; forgetPlan(); } else say(st, r);
  });
  no.addEventListener('click', () => { forgetPlan(); box.remove(); });
  box.append(el('p', { class: 'actions' }), st);
  box.querySelector('.actions').append(yes, document.createTextNode(' '), no);
  $('account').prepend(box);
}
if (new URLSearchParams(location.search).get('billing') === 'done') {
  const q = new URLSearchParams(location.search);
  q.delete('billing');
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
  setTimeout(() => { const n = $('plan-line'); if (n) n.prepend('Thank you: your payment went through. The new plan shows here within a minute. '); }, 1500);
}

// Row 6847: "Watch this, free" under a scan result, pressed signed out. The scan's address or package list was kept in this
// browser (/scan/lib/kept-watch.js); ?watch_site is the same wish from the sign-in email opened in another browser (a repository
// has ?watch_repo, above). Signed in, it is saved and watched on arrival, once, and the words go on the project itself.
function siteWish() {
  const t = (new URLSearchParams(location.search).get('watch_site') || '').trim();
  return /^https?:\/\/[A-Za-z0-9._~\/%-]+$/.test(t) && t.length <= 255 ? t : null;
}
function dropParams(...names) {
  const q = new URLSearchParams(location.search);
  for (const n of names) q.delete(n);
  history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
}
function watchWish() {
  const kept = keptWatch(window);
  if (kept) return kept;
  const t = siteWish();
  return t ? { at: Date.now(), page: '/scan/', body: { kind: 'site', target: t }, name: wishName({ kind: 'site', target: t }) } : null;
}
// Row 6848: "Make the fix for me" (/github/?repo=...) leads here with ?fix_repo=<owner>/<repository>; the sign-in email keeps it (next
// "fix:<owner>/<repository>"). Signed in, the repository is saved once, without Watch, and the project shows the Fix-it button.
let fixing = null;   // the repository whose Fix-it button is pressed next counts as begun from a scan
function fixWish() {
  const t = (new URLSearchParams(location.search).get('fix_repo') || '').trim();
  return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(t) ? t : null;
}
function fixOffer(signedIn) {
  const t = fixWish();
  if (!t) return false;
  $('watch-offer')?.remove();
  if (signedIn) { saveFix(t); return true; }
  const box = el('section', { class: 'panel', id: 'watch-offer', 'aria-labelledby': 'watch-h' });
  box.append(el('h2', { id: 'watch-h' }, `Sign in to get the fix for ${t}. You do not have to scan it again.`));
  box.append(el('p', {}, 'It is saved to your projects. There you press Enable Fix-it, and GitHub asks you for access to that repository.'));
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Forget this repository; nothing is saved' }, 'Not now');
  no.addEventListener('click', () => { dropParams('fix_repo'); box.remove(); });
  const act = el('p', { class: 'actions' });
  act.append(no);
  box.append(act);
  $('link-box').before(box);
  return true;
}
async function saveFix(t) {
  dropParams('fix_repo');
  const box = el('section', { class: 'panel', id: 'watch-offer', 'aria-labelledby': 'watch-h' });
  const st = el('p', { role: 'status' }, 'Saving it and checking it... this can take up to a minute.');
  box.append(el('h2', { id: 'watch-h' }, `The fix for ${t}`), st);
  $('account').prepend(box);
  const r = await callApi(window, 'POST', `${API}/projects`, { kind: 'repo', target: t, watch: false });
  if (cutShort(r)) { st.textContent = CUT_SHORT_SAVE; return; }
  if (!r.ok && r.status !== 409) { st.textContent = ''; say(st, r); return; }
  box.remove();
  fixing = t;
  await load();
  const c = [...document.querySelectorAll('[data-target]')].find((x) => sameTarget(x.dataset.target, t));
  const b = c && c.querySelector('[data-fixit]');
  const words = el('p', { class: 'watch-note', role: 'status' });
  if (!c) { words.textContent = `${t} is saved.`; $('list').before(words); return; }
  if (!b || b.getAttribute('aria-pressed') === 'true') words.textContent = b ? `Fix-it is already on for ${t}. It looks for the fix at your next push to the default branch.` : 'Fix-it cannot be turned on for this project just now.';
  else {
    const go = el('button', { type: 'button', class: 'btn', title: b.title }, 'Enable Fix-it');
    go.addEventListener('click', () => { go.disabled = true; b.click(); });
    words.append(`${t} is saved. Press Enable Fix-it: GitHub opens, where you give access to this repository only. At your next push to the default branch, Fix-it looks for the fix and opens a pull request for you to read and merge. `, go);
  }
  c.querySelector('h3').after(words);
  c.scrollIntoView({ block: 'start' });
  c.focus({ preventScroll: true });
}
function forgetWish() { forgetWatch(window); dropParams('watch_site', 'watch_repo'); }
const countWatch = (w, step) => callApi(window, 'POST', '/scan/api/start', { from: w.page, kind: countKind(w.body), step });
function watchOffer(signedIn) {
  $('watch-offer')?.remove();
  const w = watchWish();
  if (!w) return false;
  if (signedIn) { saveWish(w); return true; }
  const box = el('section', { class: 'panel', id: 'watch-offer', 'aria-labelledby': 'watch-h' });
  box.append(el('h2', { id: 'watch-h' }, `Sign in to watch ${w.name}. Your scan is kept.`));
  box.append(el('p', {}, w.body.kind === 'manifest' ? 'Open the emailed link in this browser: the list of packages is kept here for 24 hours and nowhere else.' : 'You do not have to scan it again.'));
  const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Forget this scan; nothing is saved' }, 'Not now');
  no.addEventListener('click', () => { forgetWish(); box.remove(); });
  const act = el('p', { class: 'actions' });
  act.append(no);
  box.append(act);
  $('link-box').before(box);
  return true;
}
const sameTarget = (a, b) => { const n = (v) => String(v).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase(); return n(a) === n(b); };
async function saveWish(w) {
  forgetWish();   // once: a reload or a second tab does not save it again
  countWatch(w, 'watch_back');
  const box = el('section', { class: 'panel', id: 'watch-offer', 'aria-labelledby': 'watch-h' });
  const st = el('p', { role: 'status' }, 'Saving your scan and checking it... this can take up to a minute.');
  box.append(el('h2', { id: 'watch-h' }, `Watch ${w.name}`), st);
  $('account').prepend(box);
  const r = await callApi(window, 'POST', `${API}/projects`, { ...w.body, watch: true });
  let id = r.ok ? r.data.project.id : null;
  let failed = r.ok || cutShort(r) ? null : r;
  if (r.status === 409) {   // already one of the projects: turn Watch on
    const mine = await callApi(window, 'GET', `${API}/me`);
    const p = mine.ok && mine.data.projects.find((x) => x.kind === w.body.kind && sameTarget(x.target, w.body.target));
    const on = p && !p.watched ? await callApi(window, 'POST', `${API}/projects/${p.id}/watch`, { on: true }) : null;
    if (p) id = p.id;
    failed = on && !on.ok ? on : null;
  }
  if (failed && id === null) {
    st.textContent = '';
    say(st, failed);
    const again = el('button', { type: 'button', class: 'btn', title: `Save ${w.name} now` }, 'Try again');
    const no = el('button', { type: 'button', class: 'btn-quiet', title: 'Forget this scan; nothing is saved' }, 'Not now');
    again.addEventListener('click', () => { box.remove(); saveWish(w); });
    no.addEventListener('click', () => { forgetWish(); box.remove(); });
    const act = el('p', { class: 'actions' });
    act.append(again, ' ', no);
    box.append(act);
    if (w.body.kind !== 'manifest' || failed.status !== 400) keepWatch(window, w.body, w.page, w.at);
    return;
  }
  if (r.ok) countWatch(w, 'watch_saved');
  box.remove();
  await load();
  const c = id !== null ? $(`p-${id}`) : null;
  const words = el('p', { class: 'watch-note', role: 'status' });
  if (failed) say(words, failed);
  else if (cutShort(r)) words.textContent = CUT_SHORT_SAVE;
  else if (r.data.watch_note) { words.textContent = r.data.watch_note; noteUpgrade(words, r); }
  else words.textContent = `Watching ${w.name}. We check it every ${everyOf(w.body.kind)} and email you only when something in it changes: for example it gets an end date or that date moves. At most one email a week.`;
  if (c) { c.querySelector('h3').after(words); c.scrollIntoView({ block: 'start' }); c.focus({ preventScroll: true }); } else $('list').before(words);
}

async function load() {
  const r = await callApi(window, 'GET', `${API}/me`);
  if (r.status === 401) { $('account').hidden = true; $('signin-box').hidden = false; companyOffer(false); gameOffer(false); if (!fixOffer(false) && !watchOffer(false)) repoOffer(false); planOffer(false); return; }
  if (!r.ok) { $('list').textContent = r.error; $('account').hidden = false; return; }
  render(r.data);
  companyOffer(true);
  gameOffer(true);
  if (!fixOffer(true) && !watchOffer(true)) repoOffer(true);   // row 6847: the kept scan first; it is the same repository as ?watch_repo
  planOffer(true);
  focusFromHash();
}

function kindChanged() {
  const k = document.querySelector('input[name="kind"]:checked').value;
  $('files-row').hidden = k !== 'manifest';
  $('target-row').hidden = k === 'manifest';
  $('target-label').textContent = k === 'site' ? 'Website address' : 'GitHub, GitLab, Bitbucket or Azure DevOps repository address';
  $('target').placeholder = k === 'site' ? 'example.com' : 'https://github.com/owner/repository or bitbucket.org/workspace/repository';
  $('watch-new-text').textContent = k === 'site' ? 'Watch this website' : k === 'repo' ? 'Watch this repository' : 'Watch these files';
}

async function manifestBody() {
  const files = [];
  const packages = [];
  const runtimes = [];
  for (const f of $('files').files || []) {
    if (f.size > 5 * 1024 * 1024) continue;
    let m = null;
    try { m = parseManifest(f.name, await f.text()); } catch { m = null; }
    if (!m) continue;
    files.push(f.name);
    packages.push(...m.packages);
    runtimes.push(...m.runtimes.map((r) => ({ product: r.product, version: r.version })));
  }
  return { kind: 'manifest', files, packages: packages.slice(0, 400), runtimes: runtimes.slice(0, 50) };
}

$('signin-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const email = $('signin-email').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('signin-result').textContent = 'Enter a valid email address, for example name@example.com.'; return; }
  $('signin-result').textContent = 'Sending...';
  // Row 6043: "Start free" on /for-agencies: the link in the email opens the Fleet report after sign-up.
  const open = new URLSearchParams(location.search).get('open');
  const next = open === 'fleet' || open === 'announce' ? open : companyWish() ? `company:${companyWish()}` : gameWish() ? gameNext(gameWish()) : fixWish() ? `fix:${fixWish()}` : watchWish() ? wishNext(watchWish().body) : repoWish() ? `repo:${repoWish()}` : planWish() ? `plan:${planWish()}` : undefined;
  const source = cameFrom(window);   // row 6617
  const r = await callApi(window, 'POST', `${API}/signin`, { email, ...(next ? { next } : {}), ...(Object.keys(source).length ? { source } : {}) });
  $('signin-result').textContent = r.ok ? r.data.message : r.error;
});
for (const r of document.querySelectorAll('input[name="kind"]')) r.addEventListener('change', kindChanged);
$('add-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const k = document.querySelector('input[name="kind"]:checked').value;
  const body = k === 'manifest' ? await manifestBody() : { kind: k, target: $('target').value.trim() };
  body.watch = $('watch-new').checked;
  if (k === 'manifest' && !body.files.length) { $('add-result').textContent = 'Choose at least one dependency file the Scan page reads (package.json, requirements.txt, go.mod and the others).'; return; }
  $('add-btn').disabled = true;
  $('add-result').textContent = 'Saving and checking... this can take up to a minute.';
  const r = await callApi(window, 'POST', `${API}/projects`, body);
  $('add-btn').disabled = false;
  if (cutShort(r)) { $('add-result').textContent = CUT_SHORT_SAVE; $('target').value = ''; load(); return; }   // row 6436
  if (!r.ok) say($('add-result'), r);
  else { $('add-result').textContent = `Saved ${r.data.project.name}.${r.data.watch_note ? ` ${r.data.watch_note}` : r.data.project.watched ? ' Watching it: an email only when something new appears.' : ''}`; noteUpgrade($('add-result'), r); }
  if (r.ok) { $('target').value = ''; $('files').value = ''; load(); }
});
$('signout-btn').addEventListener('click', async () => { await callApi(window, 'POST', `${API}/logout`, {}); location.reload(); });

const m = LINK_RE.exec(location.hash || '');
if (m) linkStep(m[1], m[2]); else load();
