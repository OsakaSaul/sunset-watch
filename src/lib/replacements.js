// Row 5896: replacement options for every dead or dying API, from one table, read the same way by the Scan page
// (public/scan/replacements.json, written by the build) and the graveyard pages (scripts/graveyard.mjs).
//   FoxAPIs first, where an endpoint takes the same input (from the registry's mappings: fields that come back, fields that do not)
//   then the replacement the vendor's own notice names (registry `successor`), then data/replacements.json: other vendors and
//   open source, each checked on its own docs page on the date given. At most 3 options. Nothing is padded.
// Effort: "drop-in" (same input, the old fields come back), "small change" (same input or one extra field; some fields change
// name or are missing), "rewrite" (a different kind of answer, or almost no old field comes back).

// Row 6136 (2026-12-21): each option can carry labels: "Official successor" (the replacement the vendor's notice names),
// "Lowest cost" and "Most likely to last" (from data/replacements.json `roles`, each with `role_why`, read on the date in
// `checked`), a pricing link, a migration guide link, an S/M/L effort and a warning (for example a successor that is itself
// retiring). Prices are never written down: only a link to the vendor's pricing page.
export const MAX_OPTIONS = 3;
export const ROLE_LABELS = { lowest_cost: 'Lowest cost', lasting: 'Most likely to last' };
export const SIZE_OF_EFFORT = { 'drop-in': 'S', 'small change': 'M', rewrite: 'L' };
export const SIZE_WORDS = { S: 'small: hours', M: 'medium: days', L: 'large: weeks' };
const httpsOr = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

// Labels, size and links of one option, the same for every surface.
export function finishOption(o) {
  const labels = [];
  if (o.kind === 'successor') labels.push('Official successor');
  for (const r of o.roles || []) if (ROLE_LABELS[r] && !labels.includes(ROLE_LABELS[r])) labels.push(ROLE_LABELS[r]);
  const size = ['S', 'M', 'L'].includes(o.size) ? o.size : SIZE_OF_EFFORT[o.effort] || 'M';
  return { ...o, labels, role_why: o.role_why || '', size, pricing_url: httpsOr(o.pricing_url), migration_url: httpsOr(o.migration_url), warning: o.warning || '' };
}
export const TRIAL_URL = 'https://foxapis.com/trial';
export const RETURN_URL = 'https://scriptsold.com/scan/';

// The FoxAPIs sign-up link for one finding. from=scriptsold makes the account a Scriptsold one (partner.js keeps it through
// sign-in to /account, where the first call is counted); the utm fields tell which API the visitor was replacing.
export function trialLink(apiId) {
  const q = new URLSearchParams({ from: 'scriptsold', return: RETURN_URL, utm_source: 'scriptsold', utm_medium: 'replacement', utm_campaign: String(apiId || '') });
  return `${TRIAL_URL}?${q}`;
}

// A sample input the free run accepts, per FoxAPIs endpoint (each answered on a real run on 2026-12-19). An endpoint that is
// not here gets no "Run it" button: only the curl test.
export const SAMPLE_INPUT = {
  '/v1/find_email': { website: 'stripe.com', name: 'Patrick Collison' },
  '/v1/enrich_person': { name: 'Patrick Collison', company: 'Stripe' },
};

// Row 5914 (2026-12-19): FoxAPIs endpoints whose source is down. They answer a plain 503 (nothing charged), so they are never offered.
// Remove a path here when the FoxAPIs status page shows it working again.
export const FOXAPIS_UNAVAILABLE = new Set(['/v1/brand/similarweb/domain']);

const FOX_NAMES = { '/v1/enrich_person': 'Enrich person', '/v1/find_email': 'Find email', '/v1/get_company_snapshot': 'Company snapshot', '/v1/brand/similarweb/domain': 'Website traffic by domain' };

function effortOf(ep) {
  const m = ep.mapping;
  const rows = m.result?.fieldMap || [];
  const covered = rows.filter((r) => r.rule !== 'null').length;
  const extra = (m.body || []).filter((b) => b.required && !(b.fromOld || []).length).map((b) => b.to);
  if (m.result?.kind === 'snapshot' || m.async || (rows.length && covered === 0)) {
    return { effort: 'rewrite', why: m.result?.kind === 'snapshot' || m.async ? 'it answers with a written report (later, by polling), not the old fields' : 'none of the old fields come back' };
  }
  if (extra.length) return { effort: 'small change', why: `it also needs ${extra.join(', ')}, which the old call did not send` };
  if (rows.length && covered < rows.length) return { effort: 'small change', why: 'same input; some old fields are missing' };
  return { effort: 'drop-in', why: 'same input' };
}

// One FoxAPIs option per API: the endpoint mapping with the most old fields that come back.
function foxapisOption(api, links) {
  const eps = (api.endpoints || []).filter((e) => e.mapping?.foxapis?.path && !FOXAPIS_UNAVAILABLE.has(e.mapping.foxapis.path));
  if (!eps.length) return null;
  const score = (e) => (e.mapping.result?.fieldMap || []).filter((r) => r.rule !== 'null').length;
  const ep = [...eps].sort((a, b) => score(b) - score(a))[0];
  const rows = ep.mapping.result?.fieldMap || [];
  const path = ep.mapping.foxapis.path;
  const link = (links?.endpoints || []).find((l) => l.path === path);
  const { effort, why } = effortOf(ep);
  return {
    kind: 'foxapis',
    // The public name of the call, not its path (a path can carry the name of where the data comes from).
    name: `FoxAPIs: ${FOX_NAMES[path] || 'one-call replacement'}`,
    url: link?.url || 'https://foxapis.com/docs/',
    covers: eps.length > 1 ? `${eps.length} of the old calls have a FoxAPIs endpoint that takes the same input.` : `${ep.name}: a FoxAPIs endpoint that takes the same input.`,
    input: (ep.mapping.body || []).map((b) => b.to + (b.required ? '' : ' (optional)')).join(', '),
    fields: rows.filter((r) => r.rule !== 'null').map((r) => r.old),
    missing: rows.filter((r) => r.rule === 'null').map((r) => ({ field: r.old, why: r.reason || r.note || '' })),
    compared: rows.length > 0,
    effort,
    effort_why: why,
    endpoint: { id: ep.id, name: ep.name, method: ep.mapping.foxapis.method, path, async: Boolean(ep.mapping.async || ep.mapping.result?.kind === 'snapshot'), sample: SAMPLE_INPUT[path] || null },
    trial: trialLink(api.id),
    checked: null,
  };
}

function successorOption(api) {
  const s = api.successor;
  if (!s?.url) return null;
  return { kind: 'successor', name: s.name, url: s.url, covers: s.note || 'The replacement the vendor\'s own notice names.', input: '', fields: [], missing: [], compared: false, effort: s.effort || 'small change', effort_why: s.effort_why || 'the vendor\'s own next version; its guide maps the old calls', checked: s.checked || null,
    roles: s.roles || [], role_why: s.role_why || '', size: s.size, pricing_url: s.pricing_url, migration_url: s.migration_url, warning: s.warning || '' };
}

const clean = (o) => ({
  kind: o.kind, name: o.name, url: o.url, covers: o.covers, input: o.input || '', fields: o.fields || [],
  missing: (o.missing || []).map((m) => (typeof m === 'string' ? { field: m, why: '' } : m)), compared: (o.fields || []).length > 0,
  effort: o.effort, effort_why: o.effort_why || '', checked: o.checked || null,
  roles: o.roles || [], role_why: o.role_why || '', size: o.size, pricing_url: o.pricing_url, migration_url: o.migration_url, warning: o.warning || '',
});

// -> { checked_on, apis: { <id>: [option] } } for every API in the registry (an API with nothing gets []).
export function replacementTable(registry, extras, links) {
  const apis = {};
  for (const a of registry.apis) {
    const out = [];
    const fox = foxapisOption(a, links);
    if (fox) out.push(fox);
    const listed = (extras?.apis?.[a.id] || []).map(clean);
    const succ = successorOption(a);
    if (succ && !listed.some((o) => o.kind === 'successor')) out.push(succ);
    const rest = [];
    for (const o of listed) if (!out.some((x) => x.url === o.url)) rest.push(o);
    // One of each kind first (FoxAPIs, a vendor or the named successor, open source), then whatever is left.
    const oss = rest.find((o) => o.kind === 'open-source');
    if (!out.some((o) => o.kind === 'successor')) { const v = rest.find((o) => o.kind !== 'open-source'); if (v) out.push(v); }
    if (oss && out.length < MAX_OPTIONS) out.push(oss);
    for (const o of rest) if (out.length < MAX_OPTIONS && !out.includes(o)) out.push(o);
    // Row 6136: an option labelled Lowest cost or Most likely to last is never pushed out by an unlabelled one.
    for (const o of rest) {
      if (out.includes(o) || !(o.roles || []).length) continue;
      const drop = out.findIndex((x) => x.kind !== 'successor' && x.kind !== 'foxapis' && !(x.roles || []).length);
      if (out.length < MAX_OPTIONS) out.push(o); else if (drop >= 0) out[drop] = o;
    }
    apis[a.id] = out.slice(0, MAX_OPTIONS).map(finishOption);
  }
  return { about: 'Generated by scripts/build-site.mjs from data/registry.json and data/replacements.json. Do not edit.', checked_on: extras?.checked_on || null, samples: SAMPLE_INPUT, apis };
}

// Row 6136: one "Replace with" section for pages, Doomsday and emails, from the options above (labels, effort, links).
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const aHtml = (href, text, tip) => `<a href="${escHtml(href)}" rel="noopener" title="${escHtml(tip)}" aria-label="${escHtml(`${text}: ${tip}`)}">${escHtml(text)}</a>`;
export const effortLine = (o) => `Effort ${o.size} (${SIZE_WORDS[o.size] || ''})`;

// -> HTML (a heading and a list), or a plain sentence when nothing is recorded.
// id (row 7189): the anchor our emails link to (ADVICE_ANCHOR in src/lib/where-used.js).
export function replaceWithHtml(options, apiName, { heading = 'Replace it with', level = 2, id = '' } = {}) {
  const h = `<h${level}${id ? ` id="${escHtml(id)}"` : ''}>${escHtml(heading)}</h${level}>`;
  if (!options?.length) return `${h}\n<p>No good replacement is recorded for ${escHtml(apiName)} yet.</p>`;
  const items = options.map((raw) => {
    const o = raw.labels ? raw : finishOption(raw);
    const labels = o.labels.length ? `<span class="badge" title="${escHtml(o.role_why || 'The replacement the vendor\'s own notice names')}">${escHtml(o.labels.join(', '))}</span> ` : '';
    const links = [
      o.migration_url ? aHtml(o.migration_url, 'Migration guide', `How to move to ${o.name}`) : null,
      o.pricing_url ? aHtml(o.pricing_url, 'Pricing', `${o.name} pricing, on its own site`) : null,
    ].filter(Boolean).join(' · ');
    return `<li>${labels}<strong>${aHtml(o.url, o.name, `${o.name}: its docs`)}</strong> <span class="muted" title="${escHtml(o.effort_why || '')}">${escHtml(effortLine(o))}</span><br>${escHtml(o.covers || '')}${o.role_why ? ` <span class="muted">${escHtml(o.role_why)}</span>` : ''}${o.warning ? `<br><strong>Watch out:</strong> ${escHtml(o.warning)}` : ''}${links ? `<br>${links}` : ''}</li>`;
  }).join('\n');
  return `${h}\n<ul class="replace-with">\n${items}\n</ul>`;
}

// -> email blocks (see src/emails/common.js render): a heading and one list item per option.
export function replaceWithBlocks(options, apiName) {
  if (!options?.length) return [{ p: `Replace with: no good replacement is recorded for ${apiName} yet.` }];
  return [
    { p: 'Replace with:' },
    {
      ul: options.map((raw) => {
        const o = raw.labels ? raw : finishOption(raw);
        const parts = [];
        if (o.labels.length) parts.push(`${o.labels.join(', ')}: `);
        parts.push({ href: o.url, label: o.name }, `. ${effortLine(o)}.`);
        if (o.role_why) parts.push(` ${o.role_why}`);
        if (o.warning) parts.push(` Watch out: ${o.warning}`);
        if (o.migration_url) parts.push(' ', { href: o.migration_url, label: 'Migration guide' });
        if (o.pricing_url) parts.push(' ', { href: o.pricing_url, label: 'Pricing' });
        return parts;
      }),
    },
  ];
}
