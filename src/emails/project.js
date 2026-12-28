// Row 5919: the emails for Scriptsold accounts. The sign-in and confirmation emails for the Projects page (same tokens
// and rules as Sunset Watch's, with links back to scriptsold.com/projects/), and the watch digest: what changed in the
// projects a person watches, at most one email a week.
import { footerBlocks, oneLine, render, url } from './common.js';
import { adviceParts, itemName, placeLines, SITE } from '../lib/where-used.js';   // row 7189

const WORDS = { ended: 'ended', scheduled: 'scheduled to end', moved: 'moved', deprecated: 'deprecated', vulnerable: 'has known vulnerabilities', behind: 'behind its latest major', ok: 'fine', unknown: 'not checked' };
const ATTN = new Set(['ended', 'scheduled', 'moved', 'deprecated', 'vulnerable']);   // row 6042: as ATTENTION in src/lib/project-check.js

export function projectsSigninEmail({ origin, footerOrigin, signinUrl, discardUrl }) {
  const blocks = [
    { h: 'Your Scriptsold sign-in link' },
    { p: ['To sign in to your projects, open ', { href: signinUrl, label: 'this link' }, ' and press the button. It works once and expires in 15 minutes.'] },
    { p: 'There is no password. If you did not ask for this email, you can ignore it.' },
    ...footerBlocks({ origin: footerOrigin, why: `You are getting this because someone asked to sign in with this address at ${new URL(origin).host}.`, notMe: ['This was not me: ', { href: discardUrl, label: 'cancel this sign-in link' }, '.'] }),
  ];
  const { text, html } = render({ title: 'Your Scriptsold sign-in link', blocks });
  return { subject: oneLine('Your Scriptsold sign-in link'), text, html };
}

export function projectsConfirmEmail({ origin, footerOrigin, confirmUrl, notMeUrl }) {
  const blocks = [
    { h: 'Confirm your email for Scriptsold' },
    { p: 'Someone, hopefully you, asked for a Scriptsold account with this address, to save projects and be told when something in them changes.' },
    { p: ['Nothing is saved or sent until you confirm. ', { href: confirmUrl, label: 'Confirm my email' }, ' (the link opens a page with one button; it works once and expires in 48 hours).'] },
    ...footerBlocks({ origin: footerOrigin, why: `You are getting this because this address was entered on a form at ${new URL(origin).host}.`, notMe: ['This was not me: ', { href: notMeUrl, label: 'do not email this address again' }, '.'] }),
  ];
  const { text, html } = render({ title: 'Confirm your email for Scriptsold', blocks });
  return { subject: oneLine('Confirm your email for Scriptsold'), text, html };
}

// Row 5930: each change carries its replacement (fix) when the check knows one.
const fixOf = (c) => (c.fix ? ` Replacement: ${c.fix}.` : '');
// Row 6042: why it matters: the status and its date; for known vulnerabilities, the count the check found ("2 known vulnerabilities").
// Row 7189: the note keeps its own full stop out (the sentence ends with ours).
const bare = (note) => String(note || '').replace(/[.\s]+$/, '');
const why = (c, date) => (c.to === 'vulnerable' && /vulnerabilit/.test(c.note || '') ? `${(c.note.match(/\d+ known vulnerabilit(y|ies)/) || [WORDS.vulnerable])[0]}${date}` : `${WORDS[c.to] || c.to}${date}${c.note ? `; ${bare(c.note)}` : ''}`);
export function changeLine(c) {
  const date = c.date && c.to !== 'deprecated' ? ` (${c.date})` : '';   // row 7189: a deprecated package's date is the day we looked
  if (c.type === 'early_warning') return `Early warning, ${c.what} (${c.domain}, used through ${String(c.via || '').replace(/^package /, 'the package ')}): public records now show ${c.to} of 5 warning signs, up from ${c.from}. These are signals, not an announcement: nothing says ${c.what} is closing.`;
  // Row 6042: a website's library: the version found, why it matters (status, date, the advisory count), the replacement.
  if (c.type === 'version') return `${c.what}: new version found, ${c.version || 'unknown'} (was ${c.from_version || 'unknown'})${ATTN.has(c.to) ? `, ${why(c, date)}` : ''}.${fixOf(c)}`;
  if (c.type === 'new') return `${c.what}: now ${why(c, date)}.${fixOf(c)}`;
  if (c.type === 'status') return `${c.what}: was ${WORDS[c.from] || c.from}, now ${WORDS[c.to] || c.to}${date}.${fixOf(c)}`;
  if (c.type === 'date') return `${c.what}: the date changed from ${c.from_date || 'none'} to ${c.date || 'none'}.${fixOf(c)}`;
  // Row 6010: a deprecation signal first seen in the project's live traffic.
  if (c.type === 'runtime') return `Seen in your live traffic: ${c.what} answered with ${c.detail}${c.date ? ` (date given: ${c.date})` : ''}. The API itself is telling you it is going away.`;
  // Row 6259: a price or plan change on a tool the project uses, read twice on the vendor's own pricing page.
  if (c.type === 'price') return `${c.what}: ${c.text}. It was so on ${c.before}, changed by ${c.after} and read the same again on ${c.confirmed}. Pricing page: ${c.url}`;
  // Row 6589: a website setting changed between two weekly checks (name servers, robots.txt).
  if (c.type === 'setting') return `${c.what} changed since the last weekly check: was ${c.from_version || 'not set'}, now ${c.version || 'not set'}. ${c.note || ''}${c.url ? ` Check it: ${c.url}` : ''}`.trim();
  if (c.type === 'gone') return `${c.what}: no longer found (was ${WORDS[c.from] || c.from}).`;
  // Row 6260: a move the team tracks reaches 60, 30 or 7 days before its end date, and this project still has it.
  if (c.type === 'move') return `${c.what}: ${c.days} day${c.days === 1 ? '' : 's'} left (ends ${c.date}). This project still has it in ${c.places} place${c.places === 1 ? '' : 's'} at its last scan${c.state === 'pr_open' ? '; a Fix-it pull request is open' : c.state === 'merged' ? '; the Fix-it pull request is merged and the next scan will confirm it' : ''}. The Moves page lists every project of the team.`;
  return c.what;
}

// Row 7189: under each change, where this project uses it and one link to what to do. c.item and c.answers come from the
// project's last check (src/lib/outbox.js); a change with neither (something that went away, a price) keeps its one line.
function changeBlocks(c, project) {
  const a = c.answers;
  if (!a) return [{ p: c.url ? [changeLine(c), ' ', { href: c.url, label: c.type === 'move' ? 'Open the Moves page' : 'Source' }] : [changeLine(c)] }];
  const line = changeLine(a.advice ? { ...c, ...(c.item?.kind === 'runtime' ? { what: itemName(c.item) } : {}), fix: '' } : c);
  const out = [{ p: c.url && a.advice?.href !== c.url ? [line, ' ', { href: c.url, label: 'Source' }] : [line] }];
  if (a.places.length === 1 && a.more <= 0) out.push({ p: ['Where you use it: ', a.places[0].href ? { href: a.places[0].href, label: a.places[0].text } : a.places[0].text, `.${a.does ? ` ${a.does}` : ''}`] });
  else if (a.places.length) out.push({ p: `Where you use it:${a.does ? ` ${a.does}` : ''}` }, { ul: placeLines(a, project) });
  if (a.advice) out.push({ p: adviceParts(a.advice) });
  return out;
}

// groups: [{ project: { id, name }, changes: [...] }]
export function projectDigestEmail({ origin, footerOrigin, groups, unsubUrl }) {
  const n = groups.reduce((k, g) => k + g.changes.length, 0);
  const warned = groups.flatMap((g) => g.changes).filter((c) => c.type === 'early_warning').map((c) => c.what);
  const base = groups.length === 1 ? oneLine(`Scriptsold: ${n} change${n === 1 ? '' : 's'} in ${groups[0].project.name}`).slice(0, 150) : `Scriptsold: ${n} changes in ${groups.length} projects you watch`;
  const subject = warned.length ? oneLine(`Scriptsold early warning: ${[...new Set(warned)].slice(0, 2).join(', ')}${n > warned.length ? `, and ${n - warned.length} other change${n - warned.length === 1 ? '' : 's'}` : ''}`).slice(0, 150) : base;
  const blocks = [{ p: `Something changed in ${groups.length === 1 ? 'a project' : 'projects'} you watch on Scriptsold.` }];
  for (const g of groups) {
    blocks.push({ h: g.project.name });
    const plain = g.changes.filter((c) => c.type !== 'early_warning');
    for (const c of plain.slice(0, 30)) blocks.push(...changeBlocks(c, g.project));
    // Row 5930: an early warning lists the dated public records behind it, each with its link.
    for (const c of g.changes.filter((x) => x.type === 'early_warning')) {
      blocks.push({ p: changeLine(c) });
      const ev = (c.signals || []).filter((s) => s.text);
      if (ev.length) blocks.push({ ul: ev.map((s) => (s.url ? [s.text, ' ', { href: s.url, label: 'Record' }] : [s.text])) });
    }
    if (g.changes.length > 30) blocks.push({ small: `And ${g.changes.length - 30} more on the Projects page.` });
    // Row 6042: with several projects, each gets a link to its own place on the Projects page.
    if (groups.length > 1 && g.project.id) blocks.push({ p: [{ href: url(origin, `/projects/#p-${g.project.id}`), label: `Open ${g.project.name}` }, ' on Scriptsold.'] });
  }
  // Row 6042: one project, one link, straight to that project on the Projects page.
  const only = groups.length === 1 && groups[0].project.id ? groups[0].project.id : null;
  blocks.push({ p: only ? [{ href: url(origin, `/projects/#p-${only}`), label: 'Open this project' }, ' to see everything, scan again or turn Watch off.'] : [{ href: url(origin, '/projects/'), label: 'Open your projects' }, ' to see everything, scan again or turn Watch off.'] });
  blocks.push(...footerBlocks({ origin: footerOrigin, why: 'You are getting this because you turned on Watch for a project at scriptsold.com. At most one of these emails is sent a week.', unsubUrl }));
  const { text, html } = render({ title: subject, blocks });
  return { subject, text, html };
}

// Row 6047: one email when a vendor that a watched project uses MOVES into "at risk": the dated records with their links,
// the graveyard's named replacement when it has one, and one link to the project (each project, when several use it).
// Never says the vendor is closing: these are signals, not an announcement.
export function vendorAtRiskEmail({ origin, footerOrigin, vendor, projects, signals, replacement, unsubUrl }) {
  const subject = oneLine(`Scriptsold: ${vendor.name} now shows several warning signs`).slice(0, 150);
  const names = projects.map((p) => p.name);
  const blocks = [
    { h: `Vendor health: ${vendor.name} is now at risk` },
    { p: `${vendor.name} (${vendor.domain}), which ${names.length === 1 ? `your project ${names[0]} uses` : `${names.length} of your projects use`}, now shows two or more warning signs at once in public filings, company signals and its own pages.` },
    { p: 'These are signals, not an announcement: nothing here says the vendor is closing, and healthy companies sometimes show them too. They are a reason to know where your exit is.' },
  ];
  const ev = (signals || []).filter((s) => s.label);
  // row 6055: a change on the vendor's own page links to that page, with the changed line quoted
  if (ev.length) blocks.push({ ul: ev.slice(0, 6).map((s) => { const t = `${s.label}${s.date ? ` ${s.date}` : ''}${s.kind === 'page_change' && s.snippet ? `: "${s.snippet}"` : ''}`; return s.url ? [t, ' ', { href: s.url, label: s.kind === 'page_change' ? 'Page' : 'Record' }] : [t]; }) });
  // Row 7189: where each project uses it, then what to do. p.used comes from the project's last check (src/lib/outbox.js).
  for (const p of projects.slice(0, 20)) if (p.used?.places.length) blocks.push({ p: ['Where you use it: ', { href: url(origin, `/projects/#p-${p.id}`), label: p.name }, `.${p.used.does ? ` ${p.used.does}` : ''}`] }, { ul: placeLines(p.used, p) });
  const signs = { href: `${SITE}/doomsday/${vendor.domain}`, label: `See every sign for ${vendor.name}` };
  if (replacement && replacement.name) blocks.push({ p: ['What to do: nothing has to change today. Named replacement on record: ', replacement.url ? { href: replacement.url, label: replacement.name } : replacement.name, replacement.for ? ` (for ${replacement.for}). ` : '. ', signs, '.'] });
  else blocks.push({ p: ['What to do: nothing has to change today. No replacement is recorded yet. ', signs, '.'] });
  if (projects.length === 1) blocks.push({ p: [{ href: url(origin, `/projects/#p-${projects[0].id}`), label: `Open ${projects[0].name}` }, ' to see its vendor health and where the vendor is used.'] });
  else blocks.push({ ul: projects.slice(0, 20).map((p) => [{ href: url(origin, `/projects/#p-${p.id}`), label: `Open ${p.name}` }, p.via ? ` (uses it through ${String(p.via).replace(/^package /, 'the package ')})` : '']) });
  blocks.push(...footerBlocks({ origin: footerOrigin, why: 'You are getting this because you turned on Watch for a project at scriptsold.com. This email is sent only when a vendor moves into "at risk", not again while it stays there.', unsubUrl }));
  const { text, html } = render({ title: subject, blocks });
  return { subject, text, html };
}
