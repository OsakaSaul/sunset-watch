// v1.1 (row 5918, 2026-12-19): the held reason for an entry without a date no longer says "moved into another product" (X and Pinterest only deprecated).
// Row 5895: the API graveyard. One sourced page per dead or dying API that passes the quality rule, a hub that also
// lists the ones held back (with the reason), one /<vendor>-alternative page per vendor with a published entry, and
// a calendar (/sunset-calendar.ics) and feed (/sunset-calendar.rss) of the published entries.
// Quality rule: a page only when the notice link answered on the last check (data/graveyard-checks.json) or has an
// archived copy, there is a real date, at least one replacement is recorded (a FoxAPIs mapping or the successor the
// notice names), and a "scheduled" date has not already passed unconfirmed. Nothing is padded: what we do not have,
// we do not show.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, link, shell, SITE_ORIGIN } from './site-pages.mjs';
import { emitJs, emitPy, emitCurl } from '../public/scan/engine/emit.js';
import { fold, longDate, rfc822 } from './calendar.mjs';
import { replacementTable } from '../src/lib/replacements.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (...p) => JSON.parse(readFileSync(join(root, ...p), 'utf8'));
export const SCAN_URL = 'https://scriptsold.com/scan/';
export const PRICING_URL = 'https://foxapis.com/pricing';

// The vendor each API belongs to, for /<vendor>-alternative. Only vendors with a published entry get a page.
export const VENDORS = {
  proxycurl: ['proxycurl', 'Proxycurl'], 'clearbit-logo': ['clearbit', 'Clearbit'], 'clearbit-enrichment': ['clearbit', 'Clearbit'],
  'bing-search': ['bing-search-api', 'Bing Search API'], 'instagram-basic-display': ['instagram-api', 'Instagram API'], 'instagram-legacy-api': ['instagram-api', 'Instagram API'],
  'reversecontact-legacy': ['reversecontact', 'ReverseContact'], 'reversecontact-activities': ['reversecontact', 'ReverseContact'],
  'dataforseo-pinterest': ['dataforseo-pinterest', 'DataForSEO Pinterest'], 'lusha-person-v2': ['lusha-api', 'Lusha API'],
  'google-custom-search': ['google-custom-search', 'Google Custom Search'], 'google-plus-api': ['google-plus-api', 'Google+ API'],
  'x-v11-search': ['twitter-api-v1', 'Twitter API v1.1'], 'x-v11-statuses-filter': ['twitter-api-v1', 'Twitter API v1.1'], 'x-v11-legacy-dm': ['twitter-api-v1', 'Twitter API v1.1'], 'x-v11-help-configuration': ['twitter-api-v1', 'Twitter API v1.1'],
  'crunchbase-v3': ['crunchbase-api', 'Crunchbase API'], 'yahoo-boss': ['yahoo-boss', 'Yahoo BOSS'], 'alexa-awis': ['alexa-web-information-service', 'Alexa Web Information Service'],
  'fullcontact-v2-company': ['fullcontact-api', 'FullContact API'], 'linkedin-open-apis': ['linkedin-api', 'LinkedIn API'], 'pinterest-v3-v4': ['pinterest-api', 'Pinterest API'],
  'circleci-graphql-unstable': ['circleci-graphql-api', 'CircleCI GraphQL API'], 'bigquery-storage-v1beta1': ['bigquery-storage-v1beta1', 'BigQuery Storage v1beta1'],
  'shopify-script-tags': ['shopify-script-tags', 'Shopify script tags'], 'sheerid-static-tokens': ['sheerid-static-tokens', 'SheerID static tokens'],
  'newrelic-rest-v2-deployments': ['newrelic-deployments-api', 'New Relic deployments API'], 'google-secops-legacy-apis': ['google-secops-legacy-apis', 'Google SecOps legacy APIs'],
};

// Row 6022: vendor hubs at /vendor/<slug>/, one per vendor with at least 3 tracked entries: what ended, what is coming
// (the vendor's own dated entries, also in the Sunset Calendar), and what is tracked but held back, with the reason.
export const VENDOR_HUBS = [
  ['microsoft', 'Microsoft', /^(azure|microsoft|outlook|skype|office-365|bing-|adal$|app-insights|log-analytics|opencensus-ext-azure|visual-studio-app-center|sharepoint|azurerm)/],
  ['aws', 'Amazon Web Services', /^aws-/],
  ['google', 'Google', /^(google-|ua-|firebase-|fcm-|bigquery-|dataplex-)/],
  ['github', 'GitHub', /^(gh-actions|github)-/],
  ['meta', 'Meta (Facebook and Instagram)', /^(facebook|instagram)-/],
  ['x', 'X (Twitter)', /^x-v11-/],
];
export const VENDOR_HUB_MIN = 3;
export const vendorHubOf = (id) => VENDOR_HUBS.find(([, , re]) => re.test(id)) || null;
const hubFile = (slug) => `vendor/${slug}/index.html`;
export const hubHref = (slug) => `/vendor/${slug}/`;

// -> { published: [entry], held: [{ api, reason }] }
export function selectEntries(full, browser, checks, todayIso) {
  const published = [];
  const held = [];
  for (const b of browser.apis) {
    const f = full.apis.find((a) => a.id === b.id);
    const c = checks.notices[b.id];
    const mapped = f.endpoints.filter((e) => e.mapping);
    const reason =
      !c || !(c.live || c.archived) ? 'the notice link did not answer and has no archived copy'
        : b.source.official !== true ? 'the source is not the vendor\'s own notice'
          : !b.date ? 'the vendor published no end date (it deprecated it or moved it, without a switch-off day)'
            : b.status === 'scheduled' && b.date < todayIso ? `the announced end date (${b.date}) has passed and the shutdown is not confirmed yet`
              : !mapped.length && !b.successor ? 'no replacement is recorded yet'
                : null;
    if (reason) held.push({ api: b, reason });
    else published.push({ api: b, full: f, check: c, mapped, vendor: VENDORS[b.id] || [b.id, b.name] });
  }
  published.sort((x, y) => y.api.date.localeCompare(x.api.date) || x.api.name.localeCompare(y.api.name));
  return { published, held };
}

const pageFile = (id) => `graveyard/${id}/index.html`;
const pageHref = (id) => `/graveyard/${id}/`;
const vendorFile = (slug) => `${slug}-alternative/index.html`;
const vendorHref = (slug) => `/${slug}-alternative/`;
const statusWords = (a) => (a.status === 'ended' ? `Ended ${longDate(a.date)}` : `Ends ${longDate(a.date)}`);
const dateTag = (a) => `<time class="d" datetime="${esc(a.date)}">${esc(a.date)}</time>`;

// The old call, written from the recorded method, path and parameters (only literal paths).
function oldCode(api, ep) {
  if (!ep.oldPath || /[\\^$()[\]|*+?]/.test(ep.oldPath) || !api.hosts?.length) return null;
  const host = api.hosts[0];
  const url = `https://${host}${ep.oldPath}`;
  const params = (ep.oldParams || []).slice(0, 2);
  const bearer = (api.authHeaders || []).some((h) => /Bearer/i.test(h));
  const method = (ep.method || 'GET').toUpperCase();
  const qs = params.map((p) => `${p}=...`).join('&');
  const curl = `# ${api.name} ${ep.name}: the old call\ncurl ${method === 'GET' ? '-G ' : `-X ${method} `}"${url}"${method === 'GET' ? params.map((p) => ` \\\n  --data-urlencode "${p}=..."`).join('') : ` \\\n  -H "Content-Type: application/json" -d '{${params.map((p) => `"${p}": "..."`).join(', ')}}'`}${bearer ? ' \\\n  -H "Authorization: Bearer $OLD_KEY"' : ''}`;
  const js = `// ${api.name} ${ep.name}: the old call\nconst res = await fetch(${method === 'GET' ? `"${url}${qs ? `?${qs}` : ''}"` : `"${url}"`}, {\n  method: "${method}",${bearer ? '\n  headers: { Authorization: `Bearer ${process.env.OLD_KEY}` },' : ''}${method !== 'GET' ? `\n  body: JSON.stringify({ ${params.map((p) => `${p}: "..."`).join(', ')} }),` : ''}\n});\nconst data = await res.json();`;
  const py = `# ${api.name} ${ep.name}: the old call\nimport os, requests\nres = requests.${method.toLowerCase()}(\n    "${url}",${params.length ? `\n    ${method === 'GET' ? 'params' : 'json'}={${params.map((p) => `"${p}": "..."`).join(', ')}},` : ''}${bearer ? '\n    headers={"Authorization": "Bearer " + os.environ["OLD_KEY"]},' : ''}\n)\ndata = res.json()`;
  return { js, py, curl };
}
function codeBlock(title, code) {
  return `<details class="code-pair"><summary>${esc(title)}</summary>
<h4>JavaScript</h4><pre><code>${esc(code.js)}</code></pre>
<h4>Python</h4><pre><code>${esc(code.py)}</code></pre>
<h4>curl</h4><pre><code>${esc(code.curl)}</code></pre>
</details>`;
}
function fieldTable(ep) {
  const rows = ep.mapping.result.fieldMap || [];
  if (!rows.length) return '';
  const covered = rows.filter((r) => r.rule !== 'null').length;
  const missing = rows.filter((r) => r.rule === 'null');
  return `<p>${covered} of ${rows.length} old fields come back${missing.length ? `; missing: ${missing.map((r) => `<code>${esc(r.old)}</code>`).join(', ')}` : ''}.</p>
<details><summary>Every field, old to new</summary>
<div class="table-wrap"><table><thead><tr><th scope="col">Old field</th><th scope="col">New</th><th scope="col">How we know</th></tr></thead><tbody>
${rows.map((r) => `<tr><td><code>${esc(r.old)}</code></td><td>${r.rule === 'null' ? 'not returned' : `<code>${esc(r.from)}</code>${r.rule === 'derived' ? ' (derived)' : ''}`}</td><td>${esc(r.rule === 'null' ? r.reason || '' : r.basis || '')}</td></tr>`).join('\n')}
</tbody></table></div></details>`;
}
function foxapisLinkFor(ep, links) {
  const path = ep.mapping?.foxapis?.path;
  return (links.endpoints || []).find((l) => l.path === path) || null;
}

// Row 5896: the other options from the same table as the Scan page (data/replacements.json via src/lib/replacements.js):
// another vendor or open source, and the vendor's successor when the notice entry above does not already name it.
const EFFORT_WORDS = { 'drop-in': 'drop-in', 'small change': 'small change', rewrite: 'rewrite' };
// Row 6136: labels (Official successor, Lowest cost, Most likely to last), effort S/M/L, a warning, pricing and migration links.
const SIZE_WORDS6136 = { S: 'S, hours', M: 'M, days', L: 'L, weeks' };
function optionExtras(o) {
  const links = [o.migration_url ? link(o.migration_url, 'Migration guide', `How to move to ${o.name}`, 'rel="noopener"') : '', o.pricing_url ? link(o.pricing_url, 'Pricing', `${o.name} pricing, on its own site`, 'rel="noopener"') : ''].filter(Boolean).join(' · ');
  return `${o.role_why ? ` <span class="muted">${esc(o.role_why)}</span>` : ''}${o.warning ? `<br><strong>Watch out:</strong> ${esc(o.warning)}` : ''}${links ? `<br>${links}` : ''}`;
}
const labelBadge = (o) => ((o.labels || []).length ? `<span class="badge" title="${esc(o.role_why || 'The replacement the vendor\'s own notice names')}">${esc(o.labels.join(', '))}</span> ` : '');
function otherOptions(e) {
  const shown = e.api.successor?.url;
  const opts = (e.options || []).filter((o) => o.kind !== 'foxapis' && o.url !== shown);
  if (!opts.length) return '';
  const kind = { successor: 'The vendor\'s own replacement', vendor: 'Another vendor', 'open-source': 'Open source' };
  const items = opts.map((o) => `<li>${labelBadge(o)}<strong>${link(o.url, o.name, `${o.name}: its docs`, 'rel="noopener"')}</strong> <span class="muted">(${esc(kind[o.kind] || o.kind)}, ${esc(EFFORT_WORDS[o.effort] || o.effort)}${o.size ? `, effort ${esc(SIZE_WORDS6136[o.size] || o.size)}` : ''})</span><br>${esc(o.covers)}${o.input ? ` You send: ${esc(o.input)}.` : ''}${o.fields.length ? ` Fields its docs list: ${o.fields.slice(0, 8).map((f) => `<code>${esc(f)}</code>`).join(', ')}.` : ''}${o.missing.length ? ` Not returned: ${o.missing.map((m) => `<code>${esc(m.field)}</code>`).join(', ')}.` : ''}${o.checked ? ` <span class="muted">Read on ${esc(o.checked)}.</span>` : ''}${optionExtras(o)}</li>`).join('\n');
  return `<h3>Other options</h3>\n<ul>\n${items}\n</ul>`;
}

function replacementSection(e, links, guides, brief = false) {
  const parts = [];
  const guide = guides.find((g) => g.id === e.api.id);
  if (e.api.successor) {
    const s = e.api.successor;
    const so = (e.options || []).find((o) => o.kind === 'successor' && o.url === s.url) || {};
    parts.push(`<h3>Official successor, named in the notice: ${esc(s.name)}</h3>\n<p>${s.note ? `${esc(s.note)} ` : ''}${link(s.url, `${s.name}`, `The replacement ${e.api.name}'s own notice names`, 'rel="noopener"')}${so.size ? ` <span class="muted">Effort ${esc(SIZE_WORDS6136[so.size] || so.size)}.</span>` : ''}${optionExtras(so)}</p>${guide ? `\n<p>${link(`/migrate/${guide.slug}/`, `Migration guide: ${e.api.name} to ${guide.to}`, 'Code before and after, checked against the replacement\'s own documentation')}</p>` : ''}`);
  }
  if (e.mapped.length) {
    const eps = e.mapped.map((ep) => {
      const l = foxapisLinkFor(ep, links);
      const t = ep.mapping.foxapis;
      const rows = ep.mapping.result.fieldMap || [];
      const counts = rows.length ? ` <span class="muted">(${rows.filter((r) => r.rule !== 'null').length} of ${rows.length} old fields come back)</span>` : '';
      if (brief) return `<li>${esc(ep.name)} → <code>${esc(t.method)} ${esc(t.path)}</code>${counts}</li>`;
      return `<h4>${esc(ep.name)} → <code>${esc(t.method)} ${esc(t.path)}</code></h4>
${l ? `<p>${link(l.url, l.label, 'What comes back and what does not')}</p>` : ''}${fieldTable(ep)}`;
    }).join('\n');
    if (brief) {
      parts.push(`<h3>One-call replacement on FoxAPIs</h3>\n<ul class="compact">${eps}</ul>\n<p>${link(vendorHref(e.vendor[0]), `Every field, old to new: ${e.vendor[1]} alternative`, `Replacement options for ${e.vendor[1]} in detail`)}</p>`);
      return parts.join('\n');
    }
    parts.push(`<h3>One-call replacement on FoxAPIs</h3>
<p>For ${e.mapped.length === 1 ? 'this call' : `these ${e.mapped.length} calls`}, FoxAPIs has an endpoint that takes the same input. The tables say which old fields come back. ${link(PRICING_URL, 'FoxAPIs plans', 'What each FoxAPIs plan includes', 'rel="noopener"')}.</p>
${eps}`);
  }
  const other = otherOptions(e);
  if (other) parts.push(other);
  return parts.join('\n');
}

function codeSection(e) {
  const blocks = [];
  for (const ep of e.mapped) {
    const old = oldCode(e.full, ep);
    let now = null;
    try { now = { js: emitJs(e.full, ep), py: emitPy(e.full, ep), curl: emitCurl(e.full, ep) }; } catch { now = null; }
    if (!old && !now) continue;
    blocks.push(`<h3>${esc(ep.name)}</h3>${old ? codeBlock('Before: the old call', old) : ''}${now ? codeBlock('After: the replacement call', now) : ''}`);
  }
  return blocks.length ? `<h2>Old and new code</h2>\n${blocks.join('\n')}` : '';
}

function breaksSection(e) {
  const eps = e.full.endpoints.filter((ep) => ep.oldPath || ep.name);
  const pk = e.full.packages || {};
  const sdks = [...(pk.npm || []).map((n) => `npm <code>${esc(n)}</code>`), ...(pk.pypi || []).map((n) => `PyPI <code>${esc(n)}</code>`)];
  return `<h2>What stops working</h2>
${eps.length ? `<ul class="compact">${eps.slice(0, 20).map((ep) => `<li>${esc(ep.name)}${ep.oldPath && !/[\\^$()[\]|*+?]/.test(ep.oldPath) ? ` <code>${esc(ep.method || 'GET')} ${esc(ep.oldPath)}</code>` : ''}</li>`).join('')}</ul>${eps.length > 20 ? `<p class="muted">And ${eps.length - 20} more.</p>` : ''}` : ''}
${sdks.length ? `<p>Libraries: ${sdks.join(', ')}.</p>` : ''}
${e.api.breaks ? `<p>${esc(e.api.breaks)}</p>` : ''}`;
}

function entryPage(e, links, guides) {
  const a = e.api;
  const c = e.check;
  const notice = c.live
    ? `${link(a.source.url, 'Read the official notice', `${a.name}'s own notice`, 'rel="noopener"')} <span class="muted">(the link answered on ${esc(c.checked_on)})</span>`
    : `${link(c.archived, 'Read the archived notice', `An archived copy of ${a.name}'s notice`, 'rel="noopener"')} <span class="muted">(the original link no longer answers)</span>`;
  const body = `<p class="status-line"><span class="st ${esc(a.status)}">${esc(statusWords(a))}</span> · ${dateTag(a)}</p>
<h2>What happened</h2>
<p>${esc(a.summary)}</p>
${a.quote ? `<blockquote>${esc(a.quote)}</blockquote>\n` : ''}<p>${notice}</p>
${breaksSection(e)}
<h2>Replacement options</h2>
${replacementSection(e, links, guides, Boolean(e.vendorPage))}
${codeSection(e)}
<p class="actions">${link(SCAN_URL, `Scan your code for ${a.name}`, `Paste code or a dependency file and find calls to ${a.name}`, 'class="btn"')} ${link(`/#watch=${a.id}`, 'Watch', `Get an email when ${a.name}'s notice or date changes`, 'class="btn-quiet"')}</p>
<p class="muted">${link('/graveyard/', 'All dead and dying APIs', 'The graveyard hub')}${e.hub ? ` · ${link(hubHref(e.hub[0]), `Every retired ${e.hub[1]} API`, `${e.hub[1]}: retired and retiring APIs`)}` : ''}${e.vendorPage ? ` · ${link(vendorHref(e.vendor[0]), `${e.vendor[1]} alternative`, `Replacement options for ${e.vendor[1]}`)}` : ''}</p>`;
  return shell({ title: `${a.name}: ${a.status === 'ended' ? 'shut down' : 'shutting down'} ${a.date}, and what replaces it | Graveyard`, description: `${a.name} ${a.status === 'ended' ? 'shut down on' : 'shuts down on'} ${longDate(a.date)}. The official notice, what stops working, and replacement options with code.`, heading: `${a.name}`, body });
}

function hubPage(sel, checkedOn, hubs = []) {
  const { published, held } = sel;
  const rows = published.map((e) => `<tr><td>${link(pageHref(e.api.id), e.api.name, `${e.api.name}: notice, what breaks, replacement`)}</td><td><span class="st ${esc(e.api.status)}">${e.api.status === 'ended' ? 'ended' : 'ends'}</span></td><td>${dateTag(e.api)}</td><td>${[e.api.successor ? esc(e.api.successor.name) : '', e.mapped.length ? 'FoxAPIs' : ''].filter(Boolean).join(', ')}</td></tr>`).join('\n');
  // the old LinkedIn APIs are tracked but not named on these pages (copy rule: no data-source names)
  const heldRows = held.filter((h) => !/linkedin/i.test(h.api.id)).map((h) => `<li>${link(`/service/${h.api.id}/`, h.api.name, `${h.api.name}: status and source`)}: ${esc(h.reason)}.</li>`).join('\n');
  const ld = { '@context': 'https://schema.org', '@type': 'Dataset', name: 'API graveyard: dead and dying APIs with dates and official notices', description: 'Third-party APIs that shut down or announced an end date, each with the date, the official notice and recorded replacements.', url: `${SITE_ORIGIN}/graveyard/`, dateModified: checkedOn, creator: { '@type': 'Organization', name: 'Scriptsold', url: 'https://scriptsold.com/' }, variableMeasured: ['status', 'end date', 'official notice', 'replacement'] };
  const body = `<p class="sub">${published.length} APIs with a checked official notice, a date and a recorded replacement. Notice links last checked ${dateTag({ date: checkedOn })}. ${link('/sunset-calendar.ics', 'Add the dates to your calendar', 'Subscribe to the end dates in any calendar app')} · ${link('/sunset-calendar.rss', 'Feed', 'An RSS feed of these pages')}</p>
<div class="table-wrap"><table><caption class="vh">Dead and dying APIs</caption><thead><tr><th scope="col">API</th><th scope="col">Status</th><th scope="col">Date</th><th scope="col">Replacement</th></tr></thead><tbody>
${rows}
</tbody></table></div>
${hubs.length ? `<h2>By vendor</h2>
<ul class="compact">${hubs.map((h) => `<li>${link(hubHref(h.slug), `${h.name}`, `Every retired and retiring ${h.name} API tracked here`)}: ${h.published} with a page${h.held ? `, ${h.held} more recorded` : ''}</li>`).join('')}</ul>` : ''}
<h2>Also recorded, no page yet</h2>
<p>These are tracked but do not meet the bar for their own page yet.</p>
<ul class="compact">
${heldRows}
</ul>
<p class="actions">${link(SCAN_URL, 'Scan your code for any of these', 'Paste code or a dependency file', 'class="btn"')}</p>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
  return shell({ title: 'API graveyard: dead and dying APIs, dates and replacements', description: `${published.length} third-party APIs that shut down or will, each with its official notice, date and replacement options.`, heading: 'API graveyard', body });
}

function vendorPage(slug, vendorName, entries, links, guides) {
  const items = entries.map((e) => `<h2>${link(pageHref(e.api.id), e.api.name, `${e.api.name}: the full page`)}</h2>
<p class="status-line"><span class="st ${esc(e.api.status)}">${esc(statusWords(e.api))}</span> · ${link(e.api.source.url, 'official notice', `${e.api.name}'s own notice`, 'rel="noopener"')}</p>
${replacementSection(e, links, guides)}`).join('\n');
  const body = `<p class="sub">What replaces ${esc(vendorName)}: the replacement the official notice names, and calls that take the same input elsewhere, with the fields that come back.</p>
${items}
<p class="actions">${link(SCAN_URL, `Scan your code for ${vendorName}`, 'Paste code or a dependency file', 'class="btn"')}</p>`;
  return shell({ title: `${vendorName} alternative: what replaces it`, description: `Replacement options for ${vendorName}, from its official notice, with the fields each one returns.`, heading: `${vendorName} alternative`, body });
}

function vendorHubPage(slug, name, published, held, checkedOn) {
  const ended = published.filter((e) => e.api.status === 'ended');
  const coming = published.filter((e) => e.api.status !== 'ended').sort((x, y) => x.api.date.localeCompare(y.api.date));
  const row = (e) => `<tr><td>${link(pageHref(e.api.id), e.api.name, `${e.api.name}: notice, what breaks, replacement`)}</td><td>${dateTag(e.api)}</td><td>${e.api.successor ? esc(e.api.successor.name) : e.mapped.length ? 'FoxAPIs' : ''}</td></tr>`;
  const table = (cap, list) => `<div class="table-wrap"><table><caption class="vh">${esc(cap)}</caption><thead><tr><th scope="col">API</th><th scope="col">Date</th><th scope="col">Replacement</th></tr></thead><tbody>
${list.map(row).join('\n')}
</tbody></table></div>`;
  const heldRows = held.map((h) => `<li>${link(`/service/${h.api.id}/`, h.api.name, `${h.api.name}: status and source`)}${h.api.date ? ` (${h.api.status === 'ended' ? 'ended' : 'date'} ${dateTag(h.api)})` : ''}: ${esc(h.reason)}.</li>`).join('\n');
  const total = published.length + held.length;
  const body = `<p class="sub">${total} ${esc(name)} APIs, SDKs and services tracked here: ${ended.length} ended, ${coming.length} with an end date still ahead${held.length ? `, ${held.length} recorded without a page yet` : ''}. Each comes from ${esc(name)}'s own notice; notice links last checked ${dateTag({ date: checkedOn })}.</p>
${coming.length ? `<h2>Coming up</h2>
<p>These dates are also in the ${link('/sunset-calendar.ics', 'Sunset Calendar', 'Subscribe to the end dates in any calendar app')} (${link('/sunset-calendar.rss', 'feed', 'An RSS feed of the graveyard pages')}).</p>
${table(`${name}: end dates ahead`, coming)}` : ''}
${ended.length ? `<h2>Ended</h2>
${table(`${name}: ended`, ended)}` : ''}
${held.length ? `<h2>Recorded, no page yet</h2>
<p>Tracked and detected in scans, but without the date, the confirmation or the named replacement a page needs.</p>
<ul class="compact">
${heldRows}
</ul>` : ''}
<p class="actions">${link(SCAN_URL, `Scan your code for retired ${name} APIs`, 'Paste code or a dependency file', 'class="btn"')}</p>
<p class="muted">${link('/graveyard/', 'All dead and dying APIs', 'The graveyard hub')}</p>`;
  return shell({ title: `${name}: retired and retiring APIs, dates and replacements`, description: `${total} ${name} APIs and services that ended or have an end date, each with the official notice, the date and the replacement ${name} names.`, heading: `${name}: retired and retiring APIs`, body });
}

function vevent(e, stamp) {
  const a = e.api;
  const d = a.date.replace(/-/g, '');
  const next = new Date(`${a.date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const lines = ['BEGIN:VEVENT', `UID:graveyard-${a.id}@watch.scriptsold.com`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`,
    `SUMMARY:${a.name}: ${a.status === 'ended' ? 'shut down' : 'shutdown date'}`.replace(/[,;]/g, (m) => `\\${m}`),
    `DESCRIPTION:Official notice: ${a.source.url}\\nDetails: ${SITE_ORIGIN}${pageHref(a.id)}`.replace(/[,;]/g, (m) => `\\${m}`),
    `URL:${SITE_ORIGIN}${pageHref(a.id)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT'];
  return lines.map(fold).join('\r\n');
}
export function sunsetIcs(published, checkedOn) {
  const stamp = `${checkedOn.replace(/-/g, '')}T000000Z`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scriptsold//API Sunset Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:API sunsets (Scriptsold graveyard)', ...published.map((e) => vevent(e, stamp)), 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
export function sunsetRss(published, checkedOn) {
  const items = published.map((e) => `<item><title>${esc(`${e.api.name}: ${statusWords(e.api)}`)}</title><link>${SITE_ORIGIN}${pageHref(e.api.id)}</link><guid isPermaLink="true">${SITE_ORIGIN}${pageHref(e.api.id)}</guid><pubDate>${rfc822(e.api.date)}</pubDate><description>${esc(e.api.summary)}</description></item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>API graveyard: dead and dying APIs</title><link>${SITE_ORIGIN}/graveyard/</link><description>Third-party APIs that shut down or will, with dates and official notices.</description><lastBuildDate>${rfc822(checkedOn)}</lastBuildDate>
${items}
</channel></rss>
`;
}

// The files, and the list of pages meant to be found.
export function graveyardAssets(browser) {
  const full = readJson('data', 'registry.json');
  const checks = readJson('data', 'graveyard-checks.json');
  const links = readJson('data', 'foxapis-links.json');
  const guides = readJson('data', 'migrations.json').guides || [];
  const sel = selectEntries(full, browser, checks, checks.checked_on);
  const options = replacementTable(full, readJson('data', 'replacements.json'), links).apis;
  for (const e of sel.published) { e.check = { ...e.check, checked_on: checks.checked_on }; e.options = options[e.api.id] || []; }
  const byVendor = new Map();
  for (const e of sel.published) { const k = e.vendor[0]; byVendor.set(k, [...(byVendor.get(k) || []), e]); }
  // A vendor page only where it adds something: field-by-field replacement detail (a FoxAPIs mapping).
  const withDetail = new Set([...byVendor].filter(([, es]) => es.some((x) => x.mapped.length)).map(([k]) => k));
  for (const e of sel.published) e.vendorPage = withDetail.has(e.vendor[0]);
  const files = { 'sunset-calendar.ics': sunsetIcs(sel.published, checks.checked_on), 'sunset-calendar.rss': sunsetRss(sel.published, checks.checked_on) };
  for (const [slug, entries] of byVendor) if (withDetail.has(slug)) files[vendorFile(slug)] = vendorPage(slug, entries[0].vendor[1], entries, links, guides);
  const hubs = [];
  for (const [slug, name] of VENDOR_HUBS) {
    const pub = sel.published.filter((e) => vendorHubOf(e.api.id)?.[0] === slug);
    const hld = sel.held.filter((h) => vendorHubOf(h.api.id)?.[0] === slug);
    if (pub.length + hld.length < VENDOR_HUB_MIN || !pub.length) continue;
    files[hubFile(slug)] = vendorHubPage(slug, name, pub, hld, checks.checked_on);
    hubs.push({ slug, name, published: pub.length, held: hld.length });
  }
  for (const e of sel.published) { const h = vendorHubOf(e.api.id); e.hub = h && hubs.some((x) => x.slug === h[0]) ? h : null; }
  files['graveyard/index.html'] = hubPage(sel, checks.checked_on, hubs);
  for (const e of sel.published) files[pageFile(e.api.id)] = entryPage(e, links, guides);
  const pages = Object.keys(files).filter((f) => f.endsWith('.html'));
  return { files, pages, hubs, published: sel.published.map((e) => e.api.id), held: sel.held.map((h) => ({ id: h.api.id, reason: h.reason })) };
}
