// Row 6197: the company exit-plan report, the $19 product. One model, drawn two ways: the PDF in every company pack
// (paid packs and the free ritekit.com sample) and the sample section on scriptsold.com/exit-plan.
// Order (Saul, row 6197): cover with the company heading biggest, executive summary with a risk score and charts, then
// 1 TOP RISKS, 2 CRITICAL ITEMS, 3 TOOLS TO UPGRADE, 4 an exit plan per critical item, 5 everything else we checked,
// then the evidence appendix and the hashes. Every line comes from a finding with its source; nothing is invented, and
// a Fox product is named only where the tool switch logic in site-audit.js already chose it on evidence.
import { communityAdvice } from './site-audit.js';
import { REPORT_COLORS } from './pdf.js';
import { recipeFor, recipeSteps } from './fix-recipes.js';   // row 6226: tested fix recipes

const DAY = 86400000;
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export const ANDROID_POLICY = 'https://support.google.com/googleplay/android-developer/answer/11926878';

// What it takes to leave an end-of-life library, where we know it well enough to say so.
const LIB_PLAN = {
  jquery: { effort: 'M', owner: 'Front-end developer', note: 'jQuery 3 drops some old behaviour; the upgrade guide and the jQuery Migrate plugin list what changes.', link: 'https://jquery.com/upgrade-guide/3.0/' },
  bootstrap: { effort: 'L', owner: 'Front-end developer', note: 'Bootstrap 5 changes the grid and many class names and no longer needs jQuery: each page template is reworked.', link: 'https://getbootstrap.com/docs/5.3/migration/' },
  nginx: { effort: 'S', owner: 'Hosting or operations engineer', note: 'Install a supported nginx release from your system packages or nginx.org; the configuration usually carries over.', link: 'https://nginx.org/en/download.html', server: true },
};
// Row 6231: server software (seen in a response header, not loaded by any page) gets server steps, never "find every page".
const SERVER_SOFTWARE = /^(nginx|openresty|apache|apache http server|httpd|iis|microsoft-iis|lighttpd|litespeed|openlitespeed|caddy|tomcat|apache tomcat|jetty|gunicorn|php|openssl)$/i;
export const isServerSoftware = (name) => SERVER_SOFTWARE.test(String(name || '').trim());
export const serverSteps = (item, version, target) => [
  `Find which servers run ${item} ${version}: the evidence link names the version your site's response header shows; check each web server, load balancer and container image behind the site.`,
  `Back up the ${item} configuration on each of them (and note the exact package and version installed).`,
  `Install ${target ? `a supported ${item} release (${target} or later in a line still supported)` : `a supported ${item} release`} on a copy first: a staging server or a new image.`,
  `Test the configuration on the copy (for nginx: nginx -t), then check the site's key pages, redirects and certificates through it.`,
  'Switch traffic to the upgraded servers (or upgrade them one at a time), keeping the old one ready to switch back.',
  `Check the version header: the site's responses should no longer show ${item} ${version}. Hide the version too (for nginx: server_tokens off).`,
  'Run the Doomsday check again: the item should be gone from this report.',
];
const libPlan = (name) => LIB_PLAN[String(name || '').toLowerCase()] || { effort: 'M', owner: 'Developer who owns the site', note: 'Read the release notes between your version and the supported one before you switch.', link: '' };

const WHY = {
  library_ended: 'No security fix will ever come for this version: the next published hole in it stays open on every page that loads it.',
  library_vulnerable: 'Published vulnerabilities exist for this exact version, so the attacks are already written down.',
  library_scheduled: 'Its end of life has a date: after it, no more fixes.',
  app_gone: 'The site still sends visitors to a store page that no longer exists: lost sign-ups and a broken first impression.',
  app_android: 'Google Play stops showing apps built for old Android versions to new users on current phones, so the store link on the site leads them nowhere.',
  app_stale: 'No update in over a year: store reviewers and users read that as abandoned.',
  extension: 'No update in over a year: any browser change that breaks it will not be fixed quickly, and users see the date on the store page.',
  updates: 'A site that has not changed in years reads as a company that has stopped: buyers, partners and search engines all notice.',
  docs: 'Old docs mean old answers: developers integrating with it work from stale instructions.',
  code: 'Its public code has stopped changing: fixes and updates have slowed or stopped.',
  sdk: 'Its package has not been published in years: users of it get no fixes.',
  jobs: 'Fewer open roles than before: often a hiring freeze or cuts.',
  cert: 'When the certificate lapses, browsers block the site with a full-page warning.',
  api: 'An API that never moved past v1 while its docs went quiet is often in maintenance mode.',
  business: 'A warning sign about the company itself, from its filings, its status page or its own pages.',
  tool: 'A tool the site depends on has a problem of its own.',
  discord: 'A dead invite on the site sends every new member to an error.',
};

// ── the model ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** -> { heading, score, word, risks, critical, tools, plans, checked, categories, timeline, sources, summary } */
export function companyReport({ domain, name, heading, checked_at, doom = null, graveyard = [], audit = null }) {
  const today = String(checked_at || new Date().toISOString()).slice(0, 10);
  const a = audit || { neglect: [], tools: [], libraries: [], unread: [], checks: [] };
  const neglect = a.neglect || [];
  const critical = [];
  const risks = [];
  const add = (r) => risks.push(r);

  // libraries past end of life, vulnerable, or ending
  for (const l of (a.libraries || []).filter((x) => x.sign)) {
    const p0 = libPlan(l.item);
    const p = isServerSoftware(l.item) && !LIB_PLAN[String(l.item).toLowerCase()] ? { ...p0, owner: 'Hosting or operations engineer', server: true } : p0;
    const ended = l.status === 'ended';
    const vuln = l.status === 'vulnerable';
    const id = `lib:${l.item}`;
    const rec = recipeFor({ library: l.item, version: l.version });
    critical.push({
      id, kind: 'library', title: `${l.item} ${l.version}`, what: l.text,
      deadline: ended ? `Passed${l.date ? ` (${l.date})` : ''}` : vuln ? 'Now' : `${l.date}`, date: l.date || '',
      fix: `Move to a supported ${l.item} release${vuln && l.fix ? ` (fixed in ${l.fix})` : ''}. ${p.note}${rec ? ` Tested recipe: ${rec.title}.` : ''}`,
      effort: p.effort, owner: p.owner, links: [l.url, p.link, ...(rec ? rec.links : [])].filter((x, i, all) => x && all.indexOf(x) === i), recipe: rec ? rec.id : '',
      steps: rec ? [
        p.server || isServerSoftware(l.item) ? serverSteps(l.item, l.version, l.fix)[0] : `Find every page and template that loads ${l.item} ${l.version} (start from the home page; the evidence link names the version).`,
        ...recipeSteps(rec),
        'Run the Doomsday check again: the item should be gone from this report.',
      ] : p.server || isServerSoftware(l.item) ? serverSteps(l.item, l.version, l.fix) : [
        `Find every page and template that loads ${l.item} ${l.version} (start from the home page; the evidence link names the version).`,
        `Pick the target release: a line that endoflife.date or the maintainer still supports (linked below).${vuln && l.fix ? ` The published fix is in ${l.fix}.` : ''}`,
        p.note,
        'Upgrade on a copy of the site, click through the key pages and forms, then release.',
        'Run the Doomsday check again: the item should be gone from this report.',
      ],
    });
    add({ w: ended ? 88 : vuln ? 92 : 80, text: l.text, why: ended ? WHY.library_ended : vuln ? WHY.library_vulnerable : WHY.library_scheduled, url: l.url, date: l.date || today, cat: 'code' });
  }
  // the company's own APIs ending (our records)
  for (const g of (graveyard || []).filter((x) => x.status === 'ended' || x.status === 'scheduled')) {
    const rec = recipeFor({ api: g.id || '' });
    critical.push({
      id: `api:${g.id || g.name}`, kind: 'api', title: g.name, what: `${g.name} ${g.status === 'ended' ? 'ended' : 'ends'}${g.date ? ` ${g.date}` : ''}.`,
      deadline: g.status === 'ended' ? `Passed${g.date ? ` (${g.date})` : ''}` : g.date || 'Announced', date: g.date || '',
      fix: (g.options || []).length ? `Move to ${(g.options || []).map((o) => o.name).slice(0, 3).join(', ')}.` : 'Move to the replacement named in the notice.',
      effort: 'M', owner: 'Developer who owns the integration', links: [g.url || g.source?.url, ...(rec ? rec.links : [])].filter((x, i, all) => x && all.indexOf(x) === i), recipe: rec ? rec.id : '',
      steps: rec ? ['List every call to it in your code and jobs.', ...recipeSteps(rec)] : ['List every call to it in your code and jobs.', 'Pick the replacement and map each call to it.', 'Switch behind a flag, compare results, then remove the old calls before the end date.'],
    });
    add({ w: g.status === 'ended' ? 100 : 90, text: `${g.name} ${g.status === 'ended' ? 'ended' : 'ends'}${g.date ? ` ${g.date}` : ''}.`, why: 'The API stops answering: the feature built on it stops with it.', url: g.url || g.source?.url || '', date: g.date || today, cat: 'tools' });
  }
  // dead integrations: tools whose API ended, Universal Analytics, apps gone from the stores, stale Android apps, a dead invite
  for (const t of a.tools || []) {
    for (const f of t.flags || []) {
      const dead = /stopped|ended|no longer/i.test(f.text);
      if (dead) {
        const rec = recipeFor({ tool: t.id, evidence: t.evidence });
        critical.push({
          id: `tool:${t.id}:${f.text}`, kind: 'tool', title: t.name, what: f.text, deadline: f.date ? `Passed (${f.date})` : 'Passed', date: f.date || '',
          fix: (t.alternatives || []).length ? `Replace with ${(t.alternatives || []).map((x) => x.name).join(' or ')}.` : 'Remove it from the site.',
          effort: t.effort || 'S', owner: 'Developer who owns the site', links: [f.url, ...(t.alternatives || []).map((x) => x.url), ...(rec ? rec.links : [])].filter((x, i, all) => x && all.indexOf(x) === i), recipe: rec ? rec.id : '',
          steps: rec ? [`Find where ${t.name} is loaded (${t.evidence || 'in the page'}).`, ...recipeSteps(rec)] : [`Find where ${t.name} is loaded (${t.evidence || 'in the page'}).`, (t.alternatives || []).length ? `Set up ${(t.alternatives || [])[0].name} and check it records what you need.` : 'Decide whether you still need what it did.', `Remove ${t.name} from the page.`],
        });
      }
      add({ w: dead ? 85 : 62, text: `${t.name}: ${f.text}`, why: WHY.tool, url: f.url || '', date: f.date || today, cat: 'tools' });
    }
  }
  for (const n of neglect) {
    if (!n.sign) continue;
    if (n.kind === 'library') continue;   // above
    const gone = n.kind === 'apps' && /no longer lists/.test(n.text);
    const android = n.kind === 'apps' && /Android app/.test(n.text) && isDate(n.date) && daysBetween(n.date, today) > 730;
    if (gone || android) {
      critical.push({
        id: `app:${n.url}`, kind: 'app', title: n.text.replace(/^Its (site links an? )?/, '').replace(/ (that|was) .*$/, ''), what: n.text,
        deadline: 'Passed', date: n.date || '',
        fix: gone ? 'Take the store link off the site, or publish the app again.' : 'Release an update that targets the Android version Google Play now asks for, or take the app and its link down.',
        effort: gone ? 'S' : 'M', owner: gone ? 'Whoever edits the site' : 'Mobile developer', links: [n.url, ...(android ? [ANDROID_POLICY] : [])],
        steps: gone
          ? ['Find the store badge or link on the site (the evidence link is the address it points to).', 'Remove it, or point it at the web app instead.', 'If the app should come back, republish it under the same listing.']
          : ['Decide: keep the app or retire it.', 'To keep it: raise its target to the Android version in Google Play\'s policy (linked), fix what breaks, and release.', 'To retire it: unpublish it and take its link off the site.'],
      });
    }
    const why = gone ? WHY.app_gone : android ? WHY.app_android : n.kind === 'apps' ? WHY.app_stale : WHY[n.kind] || WHY.updates;
    add({ w: gone ? 78 : android ? 76 : n.kind === 'cert' ? 95 : n.kind === 'jobs' ? 60 : n.kind === 'extension' ? 55 : 50, text: n.text, why, url: n.url || '', url2: n.url2 || '', date: n.date || today, cat: n.kind === 'apps' || n.kind === 'extension' ? 'apps' : n.kind === 'jobs' ? 'hiring' : n.kind === 'cert' ? 'security' : 'upkeep', extra: android ? ANDROID_POLICY : '' });
    if (n.kind === 'cert') {
      critical.push({ id: 'cert', kind: 'cert', title: 'Security certificate', what: n.text, deadline: n.date || 'Soon', date: n.date || '', fix: 'Renew the certificate and turn on automatic renewal.', effort: 'S', owner: 'Hosting or operations engineer', links: [n.url].filter(Boolean), steps: ['Renew it with your certificate provider or host.', 'Turn on automatic renewal (most hosts and Let\'s Encrypt clients do this).', 'Check the new expiry date in the browser.'] });
    }
  }
  const c = a.community;
  if (c && c.dead) {
    critical.push({ id: 'discord', kind: 'discord', title: 'Discord invite', what: `The Discord invite on the site (${c.invite}) is no longer valid.`, deadline: 'Passed', date: '', fix: 'Make a permanent invite and put it on the site.', effort: 'S', owner: 'Community manager', links: [c.invite], steps: ['In Discord: Invite People, edit the link, set it to never expire.', 'Replace the old link everywhere on the site.'] });
    add({ w: 70, text: `The Discord invite on the site (${c.invite}) is no longer valid.`, why: WHY.discord, url: c.invite, date: today, cat: 'tools' });
  }
  // business warning signs from the dossier
  for (const f of doom?.findings || []) add({ w: 74, text: f.text, why: WHY.business, url: f.url || f.source || '', date: f.date || today, cat: 'business' });

  risks.sort((x, y) => y.w - x.w || String(x.date).localeCompare(String(y.date)));
  const topRisks = risks.slice(0, 5);

  // tools to upgrade: every tool seen, what to switch to and why
  const senders = (a.tools || []).filter((t) => t.cat === 'sending');
  const tools = (a.tools || []).map((t) => {
    const rec = (t.alternatives || []).find((x) => x.recommended || x.why);
    const flags = t.flags || [];
    let why = rec?.why || '';
    if (!why && flags.length) why = `${flags.map((f) => f.text).join(' ')} Replace it.`;
    if (!why && t.cat === 'sending' && senders.length > 1) why = `Its SPF record names ${senders.length} senders (${senders.map((s) => s.name).join(', ')}). If one is no longer used, remove it from SPF: every include counts towards SPF's limit of 10 DNS lookups, and an unused sender is an open door for mail sent in your name.`;
    if (!why) why = CAT_WHY[t.cat] || 'No problem found with it. Listed so you have a shortlist ready when the contract renews.';
    return { kind: t.category, tool: t.name, seen: t.evidence || '', flags, verdict: flags.length ? 'Replace' : rec ? 'Upgrade' : 'Review', switchTo: (t.alternatives || []).map((x) => ({ ...x, recommended: Boolean(x.recommended || x.why) })), why, effort: t.effort, links: [...flags.map((f) => f.url), ...(senders.length > 1 && t.cat === 'sending' ? ['https://www.rfc-editor.org/rfc/rfc7208#section-4.6.4'] : [])].filter(Boolean) };
  });
  if (c && c.read && (!c.claimed || !c.listed)) {
    const adv = communityAdvice(c);
    if (adv.advice) tools.push({ kind: 'Community (Discord)', tool: `${c.name} on Discord`, seen: c.invite, flags: [], verdict: 'Upgrade', switchTo: [{ name: 'GroupFinds', url: adv.url, recommended: true }], why: adv.advice, effort: 'S', links: [c.invite] });
  }

  // everything checked, found or not
  const checked = [
    ...(doom?.checked || []).map((x) => ({ what: x.what, result: x.result, found: Boolean(x.found), group: 'Company' })),
    ...(a.checks || []).map((x) => ({ what: x.what, result: x.result, found: Boolean(x.found), group: 'Site and code' })),
  ];

  // charts
  const sig = (k) => neglect.filter((n) => n.sign && k(n)).length;
  const categories = [
    { label: 'Code on the site', value: sig((n) => n.kind === 'library'), color: REPORT_COLORS.red },
    { label: 'Security', value: sig((n) => n.kind === 'cert') + (a.libraries || []).filter((l) => l.status === 'vulnerable').length, color: REPORT_COLORS.red },
    { label: 'Apps and extensions', value: sig((n) => n.kind === 'apps' || n.kind === 'extension'), color: REPORT_COLORS.amber },
    { label: 'Upkeep (site, docs, code)', value: sig((n) => ['updates', 'docs', 'code', 'sdk', 'api'].includes(n.kind)), color: REPORT_COLORS.amber },
    { label: 'Hiring', value: sig((n) => n.kind === 'jobs'), color: REPORT_COLORS.head },
    { label: 'Tools with a flag', value: (a.tools || []).filter((t) => (t.flags || []).length).length, color: REPORT_COLORS.head },
    { label: 'The company (business signs)', value: doom?.n || 0, color: REPORT_COLORS.head },
  ];
  const timeline = [];
  for (const l of a.libraries || []) if (l.sign && isDate(l.date)) timeline.push({ date: l.date, label: `${l.item} ${l.version} end of life`, kind: 'end' });
  for (const g of graveyard || []) if (isDate(g.date) && (g.status === 'ended' || g.status === 'scheduled')) timeline.push({ date: g.date, label: `${g.name} ${g.status === 'ended' ? 'ended' : 'ends'}`, kind: g.date <= today ? 'end' : 'future' });
  for (const n of neglect) {
    if (!isDate(n.date)) continue;
    if (n.kind === 'cert') timeline.push({ date: n.date, label: 'security certificate expires', kind: 'future' });
    else if (n.sign && n.kind !== 'library') timeline.push({ date: n.date, label: `last sign of life: ${shortOf(n)}`, kind: 'last' });
  }
  // sources: every link in the report, numbered
  const sources = [];
  const seen = new Set();
  const src = (url, label) => { if (url && /^https?:\/\//.test(url) && !seen.has(url)) { seen.add(url); sources.push({ url, label }); } };
  for (const r of topRisks) { src(r.url, r.text); src(r.url2, `Archived copy: ${r.text}`); src(r.extra, 'Google Play target API level policy'); }
  for (const x of critical) for (const u of x.links) src(u, x.title);
  for (const n of neglect) src(n.url, n.text);
  for (const t of tools) { for (const u of t.links) src(u, t.tool); for (const s of t.switchTo) src(s.url, `${s.name} (for ${t.tool})`); }

  const score = riskScore({ doom, critical, neglect, tools: a.tools || [] });
  const word = score >= 75 ? 'Severe' : score >= 50 ? 'High' : score >= 25 ? 'Moderate' : 'Low';
  const signs = neglect.filter((n) => n.sign).length;
  const summary = `${name || domain} was checked on ${today} in ${checked.length} places: its filings and status page, its own pages and code, its apps, extensions and job board, and the tools and email services it runs on. `
    + `The business itself shows ${doom?.n ? `${doom.n} warning sign${doom.n === 1 ? '' : 's'} (${doom.label})` : `no warning sign (${doom?.label || 'not rated'})`}. `
    + `Its site and products show ${signs} neglect sign${signs === 1 ? '' : 's'}, ${critical.length} of them critical: things that have already broken or will. `
    + (critical.length ? `Fix first: ${critical.slice(0, 3).map((x) => x.title).join(', ')}. ` : '')
    + `${tools.length} tool${tools.length === 1 ? '' : 's'} were found, each with what to switch to and why.`;
  return { domain, name: name || domain, heading, today, score, word, risks: topRisks, allRisks: risks, critical, tools, checked, categories, timeline, sources, summary, signs };
}
const shortOf = (n) => n.text.replace(/^Its |^The /, '').replace(/,? \d+ (years?|months?) ago\.?$/, '').replace(/\.$/, '').slice(0, 70);
const CAT_WHY = {
  tags: 'No problem found. Keep it if your marketing team uses it; the alternatives give server-side tagging and tighter control over what is sent.',
  email: 'Mailboxes are rarely the risk. Switch only for admin, security or cost reasons when the contract renews.',
  sending: 'No problem found. Sending is easy to move; keep one sender per purpose.',
  hosting: 'No problem found. Listed so you have a shortlist if you move.',
  analytics: 'No problem found. Listed so you have a shortlist when the contract renews.',
};
/** 0-100, explained in the report: the business tier, then what is broken, then the rest. */
export function riskScore({ doom, critical, neglect, tools }) {
  let s = doom?.tier === 'at_risk' || doom?.tier === 'atrisk' || doom?.tier === 'risk' ? 35 : doom?.tier === 'watch' ? 15 : 0;
  s += Math.min(50, critical.length * 9);
  s += Math.min(20, neglect.filter((n) => n.sign && n.kind !== 'library').length * 2);
  s += Math.min(10, tools.filter((t) => (t.flags || []).length).length * 4);
  return Math.min(100, s);
}
export const SCORE_NOTE = 'How the score is made: up to 35 for warning signs about the business (Watch 15, At risk 35), 9 for each critical item (up to 50), 2 for each other neglect sign (up to 20) and 4 for each tool with a flag (up to 10).';

// ── the PDF ───────────────────────────────────────────────────────────────────────────────────────────────────────
export function reportBlocks(m, { hashes = {}, disclaimer = '', register = [] } = {}) {
  const B = [];
  B.push({ type: 'darkcover', kicker: 'SCRIPTSOLD EXIT-PLAN REPORT', heading: m.heading,
    lines: [m.name && m.name !== m.domain ? `${m.name} (${m.domain})` : m.domain, `Checked ${m.today}. Top risks, critical items, tools to upgrade and an exit plan for each critical item, with the evidence for every line.`],
    score: { value: m.score, word: m.word, label: 'Risk score' },
    stats: [{ value: m.risks.length, label: 'top risks' }, { value: m.critical.length, label: 'critical items', color: m.critical.length ? '#ff6b6b' : undefined }, { value: m.tools.length, label: 'tools to review' }, { value: m.checked.length, label: 'places checked' }],
    foot: [disclaimer] });
  B.push({ type: 'h1', text: 'Executive summary' });
  B.push({ text: m.summary, size: 10.5, gap: 10 });
  B.push({ type: 'meter', value: m.score, word: m.word, note: SCORE_NOTE });
  B.push({ type: 'bars', title: 'Signs by category', items: m.categories });
  if (m.timeline.length) B.push({ type: 'timeline', title: 'Timeline: end dates and last signs of life', items: m.timeline, today: m.today, legend: 'Red: end of life. Amber: a date still ahead. Grey: the last date anything changed.' });

  B.push({ type: 'pagebreak' });
  B.push({ type: 'h1', text: '1. Top risks', note: 'Ranked, most serious first. Each with why it matters, the date and the evidence.' });
  if (!m.risks.length) B.push({ text: 'No risk found at this check.', size: 10 });
  B.push({ type: 'table', cols: [{ title: '#', w: 0.05 }, { title: 'Risk', w: 0.36 }, { title: 'Why it matters', w: 0.39 }, { title: 'Evidence', w: 0.2 }],
    rows: m.risks.map((r, i) => [{ text: String(i + 1), bold: true }, { text: r.text, bold: true }, r.why, { text: `${r.date}  ${host(r.url)}`, link: r.url }]) });

  B.push({ type: 'h1', text: '2. Critical items', note: 'Things that have already broken or will: each with its deadline and the fix.' });
  if (!m.critical.length) B.push({ text: 'Nothing has broken or is about to at this check.', size: 10 });
  else B.push({ type: 'table', cols: [{ title: 'Item', w: 0.2 }, { title: 'What happened', w: 0.32 }, { title: 'Deadline', w: 0.14 }, { title: 'Fix', w: 0.34 }],
    rows: m.critical.map((x) => [{ text: x.title, bold: true }, x.what, { text: x.deadline, bold: true, color: /^Passed|^Now/.test(x.deadline) ? REPORT_COLORS.red : null }, x.fix]) });

  B.push({ type: 'h1', text: '3. Tools to upgrade', note: 'Every tool its site and email records show, what to switch to and why. Alternatives link to each vendor\'s own page; we quote no prices.' });
  if (!m.tools.length) B.push({ text: 'No outside tool shows on its pages or in its email records.', size: 10 });
  else B.push({ type: 'table', cols: [{ title: 'Tool', w: 0.2 }, { title: 'Verdict', w: 0.1 }, { title: 'Switch to', w: 0.2 }, { title: 'Why', w: 0.5 }],
    rows: m.tools.map((t) => [{ text: `${t.tool}\n${t.kind}`, bold: true }, { text: t.verdict, bold: true, color: t.verdict === 'Replace' ? REPORT_COLORS.red : t.verdict === 'Upgrade' ? REPORT_COLORS.head : null }, { text: t.switchTo.map((s) => `${s.recommended ? '> ' : ''}${s.name}`).join('\n') || '-', link: t.switchTo[0]?.url }, t.why]) });

  B.push({ type: 'pagebreak' });
  B.push({ type: 'h1', text: '4. Exit plan for each critical item', note: 'Steps, effort (S hours, M days, L weeks), the role that usually owns it, and links. Fill in the owner and dates, then sign off.' });
  if (!m.critical.length) B.push({ text: 'No critical item, so no exit plan is needed at this check. The register below still lists the company itself.', size: 10 });
  m.critical.forEach((x, i) => {
    B.push({ type: 'h2', text: `EXIT-${String(i + 1).padStart(3, '0')}  ${x.title}` });
    B.push({ text: `Deadline: ${x.deadline}.   Effort: ${x.effort}.   Owner role: ${x.owner}.`, size: 9.5, bold: true, gap: 3 });
    B.push({ text: x.what, size: 9.5, gap: 3 });
    x.steps.forEach((s, k) => B.push({ text: `${k + 1}. ${s}`, size: 9.5, gap: 1, indent: 10 }));
    for (const u of x.links) B.push({ text: u, size: 8.5, color: REPORT_COLORS.head, link: u, gap: 1, indent: 10 });
    B.push({ text: 'Owner: ______________   Done by: ____________   Tested: ____________   Signed off: ____________', size: 9, gap: 8, color: REPORT_COLORS.grey });
  });

  B.push({ type: 'h1', text: '5. Also checked', note: 'Every place we read, including those where we found nothing. A clear result is evidence too.' });
  B.push({ type: 'table', cols: [{ title: 'Area', w: 0.15 }, { title: 'Check', w: 0.31 }, { title: 'Result', w: 0.43 }, { title: 'Status', w: 0.11 }],
    rows: m.checked.map((x) => [x.group, { text: x.what, bold: true }, x.result, { text: x.found ? 'Found' : 'Clear', bold: true, color: x.found ? REPORT_COLORS.red : REPORT_COLORS.green }]) });

  if (register.length) {
    B.push({ type: 'h1', text: 'Register line', note: 'For your third-party register (DORA Art. 28(3), SOC 2 CC9.2, ISO/IEC 27001 A.5.19-5.23). Criticality is a suggestion your team confirms.' });
    B.push({ type: 'table', cols: [{ title: 'Provider', w: 0.22 }, { title: 'Type', w: 0.16 }, { title: 'Status', w: 0.2 }, { title: 'Suggested criticality', w: 0.42 }],
      rows: register.map((r) => [{ text: r.item, bold: true }, r.type, r.status, `${r.suggested_criticality}: ${r.criticality_reason}`]) });
  }
  B.push({ type: 'pagebreak' });
  B.push({ type: 'h1', text: 'Appendix A: evidence and sources', note: 'Every link behind a line in this report. In the PDF each one is clickable.' });
  m.sources.forEach((s, i) => { B.push({ text: `${i + 1}. ${s.label.length > 200 ? `${s.label.slice(0, 197)}...` : s.label}`, size: 8.5, bold: true, gap: 0 }); B.push({ text: s.url, size: 8, color: REPORT_COLORS.head, link: s.url, gap: 3, indent: 12 }); });
  B.push({ type: 'h1', text: 'Appendix B: integrity', note: 'SHA-256 of the other files in this pack. This PDF\'s own hash and the pack hash are in manifest.json; README.txt says how to check them.' });
  for (const [f, h] of Object.entries(hashes)) B.push({ text: `${f}  ${h}`, size: 7.5, gap: 1 });
  B.push({ text: ' ', size: 6 });
  if (disclaimer) B.push({ text: disclaimer, size: 8, color: REPORT_COLORS.grey, gap: 2 });
  B.push({ text: 'Sources: endoflife.date, OSV.dev, package registries, the App Store and Google Play, the Chrome Web Store and Firefox add-ons, job boards, the Internet Archive, public certificate logs, DNS, Discord and the company\'s own pages, as linked. Scriptsold, hello@scriptsold.com.', size: 8, color: REPORT_COLORS.grey });
  return B;
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// ── the web page section (scriptsold.com/exit-plan#company-sample) ─────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const a = (url, text, tip) => (url ? `<a href="${esc(url)}" rel="noopener nofollow" target="_blank" title="${esc(tip)}">${text}</a>` : text);
export function reportHtml(m, { zip, dir }) {
  const risks = m.risks.map((r, i) => `<tr><td class="n" data-l="#">${i + 1}</td><td data-l="Risk"><b>${esc(r.text)}</b></td><td data-l="Why it matters">${esc(r.why)}</td><td data-l="Evidence">${esc(r.date)}<br>${a(r.url, esc(host(r.url) || 'source'), 'Open the evidence for this risk')}</td></tr>`).join('');
  const crit = m.critical.map((x) => `<tr><td data-l="Item"><b>${esc(x.title)}</b></td><td data-l="What happened">${esc(x.what)}</td><td data-l="Deadline" class="${/^Passed|^Now/.test(x.deadline) ? 'bad' : ''}"><b>${esc(x.deadline)}</b></td><td data-l="Fix">${esc(x.fix)}<br><span class="meta">Effort ${esc(x.effort)}, ${esc(x.owner)}</span></td></tr>`).join('');
  const tools = m.tools.map((t) => `<tr><td data-l="Tool"><b>${esc(t.tool)}</b><br><span class="meta">${esc(t.kind)}</span></td><td data-l="Verdict" class="${t.verdict === 'Replace' ? 'bad' : t.verdict === 'Upgrade' ? 'up' : ''}"><b>${esc(t.verdict)}</b></td><td data-l="Switch to">${t.switchTo.map((s) => a(s.url, s.recommended ? `<b>${esc(s.name)}</b>` : esc(s.name), `${s.name}: opens its own page in a new tab`)).join('<br>') || '-'}</td><td data-l="Why">${esc(t.why)}</td></tr>`).join('');
  const found = m.checked.filter((x) => x.found).length;
  const top = Math.max(1, ...m.categories.map((x) => x.value));
  const bars = m.categories.map((c) => `<div class="bar"><span>${esc(c.label)}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="10" rx="3" fill="#1c3138"/><rect width="${Math.round((100 * c.value) / top)}" height="10" rx="3" fill="${c.color}"/></svg><b>${c.value}</b></div>`).join('');
  return `<section id="company-sample" class="report">
<p class="kicker">The $19 exit-plan report, as a buyer gets it</p>
<h2 class="company">${esc(m.heading)}</h2>
<p class="sub">${esc(m.name)}, checked ${esc(m.today)} in ${m.checked.length} places. ${esc(m.summary.split('. ').slice(1, 3).join('. '))}.</p>
<div class="score"><svg class="meter" viewBox="0 0 100 14" preserveAspectRatio="none" role="img" aria-label="Risk score ${m.score} out of 100"><title>${esc(SCORE_NOTE)}</title><rect x="0" y="3" width="25" height="8" fill="#2e7d32"/><rect x="25" y="3" width="25" height="8" fill="#9ccc65"/><rect x="50" y="3" width="25" height="8" fill="#d97706"/><rect x="75" y="3" width="25" height="8" fill="#c62828"/><rect x="${Math.max(0, Math.min(99, m.score - 0.5))}" y="0" width="1" height="14" fill="#ffffff"/></svg><p><b>Risk score ${m.score} / 100: ${esc(m.word)}</b></p></div>
<div class="stats"><div><b>${m.risks.length}</b>top risks</div><div class="hot"><b>${m.critical.length}</b>critical items</div><div><b>${m.tools.length}</b>tools to review</div><div><b>${m.checked.length}</b>places checked</div></div>
<div class="bars" aria-label="Signs by category">${bars}</div>
<h3>1. Top risks</h3>
<div class="scroll"><table class="rt"><thead><tr><th scope="col">#</th><th scope="col">Risk</th><th scope="col">Why it matters</th><th scope="col">Evidence</th></tr></thead><tbody>${risks}</tbody></table></div>
<h3>2. Critical items</h3>
${m.critical.length ? `<div class="scroll"><table class="rt"><thead><tr><th scope="col">Item</th><th scope="col">What happened</th><th scope="col">Deadline</th><th scope="col">Fix</th></tr></thead><tbody>${crit}</tbody></table></div>` : '<p>Nothing has broken or is about to.</p>'}
<h3>3. Tools to upgrade</h3>
<div class="scroll"><table class="rt"><thead><tr><th scope="col">Tool</th><th scope="col">Verdict</th><th scope="col">Switch to</th><th scope="col">Why</th></tr></thead><tbody>${tools}</tbody></table></div>
<p class="more">Then in the PDF: an exit plan for each of the ${m.critical.length} critical items (steps, effort, owner role, links), all ${m.checked.length} checks with their results (${found} found something, ${m.checked.length - found} clear), a timeline of end dates, the ${m.sources.length} sources, and the SHA-256 hashes.</p>
<p class="dl"><a class="buy" href="/${esc(zip)}" download title="Download the free ${esc(m.domain)} sample: the report PDF, neglect signs and tool stack as CSV, the register and the hashes (zip)">Download the ${esc(m.domain)} sample report</a> <a href="/${esc(dir)}/exit-plan.pdf" title="Open the sample report PDF in your browser">Open the PDF</a> · <a href="/${esc(dir)}/neglect-signs.csv" title="The neglect signs as a spreadsheet (CSV)">neglect-signs.csv</a> · <a href="/${esc(dir)}/tool-stack.csv" title="The tools and the switch plan as a spreadsheet (CSV)">tool-stack.csv</a> · <a href="/${esc(dir)}/manifest.json" title="The SHA-256 hashes of every file">manifest.json</a></p>
<p class="meta">Get the same report for any company on its <a href="/doomsday" title="Check any company your stack depends on, then buy its report">Doomsday page</a>.</p>
</section>`;
}
export const REPORT_CSS = `.exitplan .report{background:#0b1418;color:#e6edf0;border-radius:16px;padding:28px 24px;margin:2rem -0.5rem;box-shadow:0 0 0 1px #12323a}
.exitplan .report a{color:#7ff3ff}.exitplan .report .kicker{color:#00e5ff;font-weight:800;letter-spacing:.06em;text-transform:uppercase;font-size:.85rem;margin:0}
.exitplan .report h2.company{color:#00e5ff;font-size:clamp(2.1rem,6vw,3.2rem);line-height:1.08;margin:.3rem 0 .6rem;font-weight:900}
.exitplan .report h3{color:#fff;font-size:1.35rem;margin:1.8rem 0 .6rem;border-left:6px solid #00e5ff;padding-left:10px}
.exitplan .report p,.exitplan .report td{color:#e6edf0}.exitplan .report .sub{font-size:1.08rem;line-height:1.5}
.exitplan .report .meter{display:block;width:100%;height:22px;margin:14px 0 6px}
.exitplan .report .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:14px 0}
.exitplan .report .stats div{background:#13252b;border-left:3px solid #00e5ff;padding:10px 12px;border-radius:8px;color:#c7d4d8}.exitplan .report .stats b{display:block;font-size:1.9rem;color:#00e5ff}
.exitplan .report .stats .hot b{color:#ff6b6b}.exitplan .report .stats .hot{border-color:#ff6b6b}
.exitplan .report .bars{margin:10px 0}.exitplan .report .bar{display:grid;grid-template-columns:minmax(130px,220px) 1fr 2rem;gap:8px;align-items:center;font-size:.9rem;margin:4px 0}
.exitplan .report .bar svg{display:block;width:100%;height:10px}
.exitplan .report .scroll{overflow-x:auto}.exitplan .report table.rt{border-collapse:collapse;width:100%;font-size:.9rem;min-width:560px}
.exitplan .report table.rt th{background:#00e5ff;color:#04161b;text-align:left;padding:7px 8px}.exitplan .report table.rt td{border-bottom:1px solid #1f3a42;padding:8px;vertical-align:top;line-height:1.45}
.exitplan .report td.n{font-weight:900;color:#00e5ff}.exitplan .report td.bad{color:#ff6b6b}.exitplan .report td.up{color:#00e5ff}.exitplan .report .meta{color:#9fb3b9;font-size:.85rem}
.exitplan .report .more{color:#c7d4d8;margin-top:1.2rem}
@media(max-width:640px){.exitplan .report{padding:22px 14px;margin:1.5rem -0.25rem}.exitplan .report table.rt{min-width:0}.exitplan .report table.rt thead{display:none}.exitplan .report table.rt tr{display:block;border-bottom:2px solid #1f3a42;padding:6px 0}.exitplan .report table.rt td{display:block;border:0;padding:4px 2px}.exitplan .report table.rt td::before{content:attr(data-l);display:block;color:#00e5ff;font-weight:800;font-size:.78rem;text-transform:uppercase;letter-spacing:.04em}.exitplan .report .bar{grid-template-columns:minmax(0,1.3fr) 1fr 1.6rem}}
.exitplan .report a.buy{display:inline-block;background:#00e5ff;color:#04161b;font-weight:900;padding:.75rem 1.2rem;border-radius:12px;text-decoration:none;margin-right:.6rem;box-shadow:0 0 22px rgba(0,229,255,.45)}
.exitplan .report a.buy:hover,.exitplan .report a.buy:focus-visible{background:#5cf0ff;outline:3px solid #fff;outline-offset:2px}
`;
