// Scriptsold website report v0.3.0 (row 6596: dated prices for the other options; row 6568: keys and back ends; row 6556, the first build of the suite plan in report 6581): one report in four
// sections and a ranked to-do list, built only from what the scan, the AI-search check and their extra checks found.
// Pure: no page, no network, so the tests run it as is. Never a bare score; every line says what we saw, why it matters
// (with its source when we have one) and the fix.
//
// buildReport(scan, geo, extra) -> { sections: [{ id, title, blurb, items }], todo: [item], counts }
//   scan  = /scan/api/site result (findings, plugins, domain)
//   geo   = /scan/api/geo `geo` (free view: count, top three) or null while it loads
//   extra = /scan/api/geo `extra` ({ read, items, tools }) or null
// item  = { section, harm, cost, title, seen, why, why_url, fix, links?, todo }
//   harm: 3 broken now, 2 about to break or weakening how AI search reads the site, 1 could be better.
//   cost: 1 a line to remove or paste, 2 an update or a setting, 3 a bigger move (a new major version, rebuilding pages).
//   todo: false for lines that only offer a comparison (other options for a tool that has nothing wrong).

import { fromLinks } from './links-model.js';   // row 6597: broken links and images

export const SECTIONS = [
  { id: 'broken', title: 'Broken now', blurb: 'Things that do not work today, secret keys any visitor can read, or software past its end that gets no more fixes.' },
  { id: 'dying', title: 'About to end', blurb: 'Software, vendors and certificates with an end date, or a vendor showing warning signs.' },
  { id: 'better', title: 'Could be better or cheaper', blurb: 'Settings worth checking, versions behind the latest, and other options for the tools the page loads. An option\'s price is quoted only as its own pricing page showed it when we last read it, with that date (some pages show the monthly price of yearly billing); otherwise we link the page. Check theirs before you switch.' },
  { id: 'ai', title: 'Not ready for AI search', blurb: 'What AI search services can read and need. No check can make an assistant name a site.' },
];
const ORDER = Object.fromEntries(SECTIONS.map((s, i) => [s.id, i]));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const first = (a) => (Array.isArray(a) ? a[0] : a) || '';

function fromFinding(f) {
  const name = `${f.name || f.slug}${f.version ? ` ${f.version}` : ''}`;
  const src = (f.sources || [])[0] || [];
  const seen = first(f.evidence);
  // fixVersion is the lowest version that clears the advisories when there are any (it may itself be past its end),
  // else the latest release. A version past or near its end needs a supported one, not only that patch.
  const ending = f.status === 'ended' || f.status === 'scheduled';
  const upgrade = !f.fixVersion ? 'Move to a supported version.'
    : ending && f.vulns?.count ? `Move to a supported version. ${f.fixVersion} is the lowest that clears the published advisories; check its own end date.`
      : ending ? `Move to ${f.fixVersion} or another supported version.` : `Update to ${f.fixVersion} or later.`;
  const base = { seen, why_url: src[0] || '', todo: true };
  const kev = (f.vulns?.kev || []).length;
  switch (f.status) {
    case 'ended':
      return { ...base, section: 'broken', harm: 3, cost: 2, title: `${name} is past its end of life${f.eolDate ? ` (${f.eolDate})` : ''}`, why: f.note || 'It gets no more security fixes.', fix: upgrade };
    case 'vulnerable':
      return { ...base, section: 'broken', harm: 3, cost: f.fixVersion ? 1 : 2, title: `${name} has ${plural(f.vulns?.count || 1, 'known vulnerability', 'known vulnerabilities')}${kev ? `, ${kev} exploited by attackers` : ''}`, why: (f.vulns?.ids || []).slice(0, 3).join(', ') || 'Published security advisories for this version.', fix: upgrade };
    case 'scheduled':
      return { ...base, section: 'dying', harm: 2, cost: 2, title: `${name} reaches its end of life${f.eolDate ? ` on ${f.eolDate}` : ''}`, why: f.note || 'After that date it gets no more security fixes.', fix: upgrade };
    case 'deprecated':
      return { ...base, section: 'dying', harm: 2, cost: 2, title: `${name} is deprecated`, why: f.deprecated || f.note || 'Its maintainers marked it deprecated.', fix: 'Move to the package its maintainers name, or a maintained one.' };
    case 'behind':
      return { ...base, section: 'better', harm: 1, cost: 3, title: `${name} is behind the latest major version`, why: f.note || 'Older majors stop getting fixes first.', fix: f.fixVersion ? `Plan the move to ${f.fixVersion}.` : 'Plan the move to the current major version.' };
    default:
      return null;
  }
}

function fromPlugin(p) {
  const name = `WordPress plugin ${p.name || p.slug}${p.version ? ` ${p.version}` : ''}`;
  const src = (p.sources || [])[0] || [];
  const base = { seen: first(p.evidence), why_url: src[0] || p.url || '', todo: true };
  if (p.status === 'deprecated') return { ...base, section: 'dying', harm: 2, cost: 2, title: `${name} is closed or abandoned`, why: p.note || 'Closed or not updated on WordPress.org.', fix: 'Replace it with a maintained plugin, then remove it.' };
  if (p.status === 'vulnerable') return { ...base, section: 'broken', harm: 3, cost: 1, title: `${name} has known vulnerabilities`, why: p.note || 'Published security advisories for this version.', fix: p.fixVersion ? `Update to ${p.fixVersion} or later.` : 'Update or replace it.' };
  if (p.status === 'behind') return { ...base, section: 'better', harm: 1, cost: 2, title: `${name} is behind the latest version`, why: p.note || '', fix: 'Update it from the WordPress dashboard.' };
  return null;
}

function fromExtra(x) {
  const base = { seen: x.version ? `${x.name} ${x.version}` : x.name, why: x.note || '', why_url: x.url || '', todo: true };
  // Row 6609: security headers, HTTPS, mixed content and email DNS carry their own title, section and weight.
  if (x.kind === 'security' && x.title && ['broken', 'dying', 'better'].includes(x.section)) return { ...base, seen: x.seen || base.seen, section: x.section, harm: x.harm || 1, cost: x.cost || 1, title: x.title, fix: x.fix || '' };
  const cheap = /remove|renew/i.test(x.fix || '');
  if (x.status === 'ended') return { ...base, section: 'broken', harm: 3, cost: cheap ? 1 : 2, title: `${x.name}${x.date ? ` stopped working on ${x.date}` : ' leads nowhere'}`, fix: x.fix ? `${x.fix[0].toUpperCase()}${x.fix.slice(1)}.` : '' };
  if (x.status === 'scheduled') return { ...base, section: 'dying', harm: 2, cost: cheap ? 1 : 2, title: `${x.name} ends${x.date ? ` on ${x.date}` : ' soon'}`, fix: x.fix ? `${x.fix[0].toUpperCase()}${x.fix.slice(1)}.` : '' };
  if (x.status === 'deprecated') return { ...base, section: 'dying', harm: 2, cost: 2, title: `${x.name} is abandoned`, fix: x.fix || 'Move to a maintained one.' };
  if (x.status === 'behind') return { ...base, section: 'better', harm: 1, cost: 2, title: `${x.name} is behind the latest version`, fix: x.fix || 'Update it.' };
  return null;
}

// Row 6596: a quoted price reads "free plan; paid from $15 a month, as its pricing page showed it on 2026-12-22".
export const priceNote = (p) => (p && p.text ? `${p.text}, as its pricing page showed it on ${p.read_on}` : '');
function fromTool(t) {
  const links = (t.alternatives || []).map((a) => ({ text: a.name, url: a.url, ...(a.price ? { note: priceNote(a.price) } : {}) }));
  const priced = links.some((l) => l.note);
  const others = !links.length ? '' : priced ? 'Other options, with the price their own pricing page shows where we have read it:' : 'Other options, each with its own pricing page:';   // the view links each name after it
  const own = t.price ? ` Its own pricing page: ${priceNote(t.price)}.` : '';
  const free = (t.alternatives || []).filter((a) => a.price?.free).map((a) => a.name);
  const out = (t.flags || []).map((fl) => ({ section: 'dying', harm: 2, cost: 2, title: `${t.name}: ${fl.text.replace(/\.$/, '')}`, seen: t.evidence || t.dom || '', why: `The page loads ${t.name}${t.cat ? ` (${t.cat})` : ''}.${own}`, why_url: fl.url || '', fix: others || 'Plan a replacement before the date.', links, todo: true }));
  if (!out.length && links.length) {
    out.push({
      section: 'better', harm: 1, cost: 2,
      title: `${t.name}${t.cat ? ` (${t.cat})` : ''}: ${free.length ? `${free.join(' and ')} ${free.length === 1 ? 'has' : 'have'} a free plan` : priced ? 'other options, with their prices' : 'other options to compare'}`,
      seen: t.evidence || t.dom || '',
      why: `Nothing is wrong with it; this is a comparison if you are paying for it.${own}`,
      why_url: '', fix: others, links, todo: false,
    });
  }
  return out;
}

// Row 6568: keys and back-end settings read from the page's own scripts (src/lib/exposure.js). Read only: nothing was
// tried against the site's database, so a back end is a setting to check, never a claim that data is open.
const SUPA_RLS = 'https://supabase.com/docs/guides/database/postgres/row-level-security';
const SUPA_ADVISOR = 'https://supabase.com/docs/guides/database/database-advisors';
const FIREBASE_RULES = 'https://firebase.google.com/docs/rules';
const list = (a, n = 8) => `${a.slice(0, n).join(', ')}${a.length > n ? ` and ${a.length - n} more` : ''}`;
export function fromExposure(x) {
  if (!x) return [];
  const out = [];
  for (const s of x.secrets || []) {
    out.push({
      section: 'broken', harm: 3, cost: 1, todo: true,
      title: `${/^[AEIOU]/.test(s.name) ? 'An' : 'A'} ${s.name} is in the page's JavaScript`,
      seen: `${s.masked} in ${s.file}`,
      why: 'Every visitor\'s browser downloads this file, so anyone can copy the key and use it as you: spend on your account, read or change your data, or send as you. We show only its first and last characters.',
      why_url: s.url,
      fix: `Revoke it and make a new one in ${s.where} now, then move the call that needs it to your server or a server function, so the new key never reaches the browser.`,
    });
  }
  const sb = x.supabase;
  if (sb) {
    const reads = (sb.tables || []).length ? ` The code reads these tables from the browser: ${list(sb.tables)}.` : '';
    const calls = (sb.rpcs || []).length ? ` It calls these database functions: ${list(sb.rpcs, 5)}.` : '';
    out.push({
      section: 'better', harm: 2, cost: 2, todo: true,
      title: `The page talks to Supabase${sb.project ? ` (project ${sb.project})` : ''} from the browser: check row level security on every table`,
      seen: `${sb.project ? `${sb.project}.supabase.co` : 'a Supabase key'}${sb.anon_key ? ' and its public key' : ''} in the page's scripts.${reads}${calls}`,
      why: 'The public key is meant to be in the browser, so the only thing between a visitor and your data is row level security. A table without it can be read, and often changed, by anyone. We did not try: we only read the code.',
      why_url: SUPA_RLS,
      fix: 'In Supabase, open Advisors, Security Advisor, and fix every "RLS disabled" or "policy" warning. Give each table a policy that lets a user reach only their own rows.',
      links: [{ text: 'Security Advisor', url: SUPA_ADVISOR }],
    });
  }
  const fb = x.firebase;
  if (fb) {
    const parts = [fb.firestore && 'Firestore', fb.rtdb && 'Realtime Database', fb.storage && 'Storage'].filter(Boolean);
    out.push({
      section: 'better', harm: 2, cost: 2, todo: true,
      title: `The page uses Firebase (project ${fb.project}) from the browser: check its security rules`,
      seen: `A Firebase web config for ${fb.project}${parts.length ? `, using ${parts.join(', ')}` : ''}, in the page's scripts.`,
      why: 'The Firebase web key is public by design; the security rules decide who can read and write. Rules left in test mode, or "allow read, write: if true", let anyone in. We did not try: we only read the code.',
      why_url: FIREBASE_RULES,
      fix: 'In the Firebase console, open the Rules tab of each service the app uses and allow reads and writes only to signed-in users, for their own data. Check the Rules Playground before you publish.',
    });
  }
  return out;
}

// Row 7124: a dead or dying API that the page's own scripts call (src/lib/site-calls.js). day: the day of the scan. One that
// ends within 30 days comes before everything else: it is the only line with a deadline this close.
export function fromCall(c, day) {
  const name = /\bAPIs?$/i.test(c.name) ? c.name : `${c.name} API`;
  const left = c.date ? Math.round((Date.parse(c.date) - Date.parse(day)) / 86400000) : null;
  const over = c.status === 'ended' || (left !== null && left < 0);
  const base = {
    seen: c.seen, why_url: c.notice || '', cost: 2, todo: true,
    fix: c.instead ? `Move this call to another service. The vendor names ${c.instead} as the replacement:` : 'Move this call to another service. The vendor\'s notice says what it recommends.',
    links: c.instead && c.instead_url ? [{ text: c.instead, url: c.instead_url, tip: `${c.instead}, on the vendor's own page, in a new tab` }] : [],
  };
  if (over) return { ...base, section: 'broken', harm: 3, title: `Your site calls ${name}, which ended${c.date ? ` on ${c.date}` : ''}`, why: 'The part of the site that uses it gets no answer any more.' };
  const soon = left !== null && left <= 30;
  return { ...base, section: 'dying', harm: soon ? 4 : 2, title: `Your site calls ${name}, which ends${c.date ? ` on ${c.date}` : ' soon'}${soon ? ` (${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`})` : ''}`, why: 'After that date the part of the site that uses it stops working.' };
}

function fromGeo(f) {
  const harm = f.effect_word === 'High' ? 2 : 1;
  return { section: 'ai', harm, cost: 2, title: f.title, seen: f.page || '', why: `${f.effect_word || 'Some'} effect on what AI search services can read.`, why_url: f.why_url || '', fix: 'The page, the line seen and the fix ready to paste are in the exit-plan pack.', todo: true };
}

// Row 6685: the word shown beside an item. "Soon" is only for things with an end (the "About to end" section): a missing
// header weighs 2 in the ranking but nothing ends, and a dead link in "Broken now" is broken already. The grade on the
// report card counts sections, never this word.
export function harmWord(i) {
  if (i.section === 'dying') return 'Soon';
  return i.harm >= 3 || i.section === 'broken' ? 'Broken' : 'Could be better';
}

export function rank(items) {
  return [...items].sort((a, b) => b.harm - a.harm || a.cost - b.cost || ORDER[a.section] - ORDER[b.section] || a.title.localeCompare(b.title));
}

export function buildReport(scan, geo = null, extra = null, links = null) {   // links: row 6597, /scan/api/links `links`
  const items = [];
  for (const f of scan?.findings || []) { const i = fromFinding(f); if (i) items.push(i); }
  for (const c of scan?.calls || []) items.push(fromCall(c, String(scan.scanned_at || '').slice(0, 10)));   // row 7124
  for (const p of scan?.plugins || []) { const i = fromPlugin(p); if (i) items.push(i); }
  for (const x of extra?.items || []) { const i = fromExtra(x); if (i) items.push(i); }
  for (const t of extra?.tools || []) items.push(...fromTool(t));
  items.push(...fromExposure(scan?.exposure));
  items.push(...fromLinks(links));   // row 6597
  for (const f of geo?.top || []) items.push(fromGeo(f));
  const sections = SECTIONS.map((s) => ({ ...s, items: rank(items.filter((i) => i.section === s.id)) }));
  const ai = sections.find((s) => s.id === 'ai');
  ai.more = geo ? Math.max(0, (geo.count || 0) - (geo.top || []).length) : 0;
  const todo = rank(items.filter((i) => i.todo));
  return {
    sections,
    todo,
    counts: { todo: todo.length, broken: sections[0].items.length, ai_total: geo ? geo.count || 0 : null },
    pending: { geo: !geo, extra: !extra },
    extra_read: Boolean(extra && extra.read),
    keys_checked: scan?.exposure ? { scripts: scan.exposure.scripts_read, found: (scan.exposure.secrets || []).length } : null,
  };
}
