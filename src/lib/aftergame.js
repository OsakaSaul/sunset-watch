// Row 6095: Aftergame game watches. A project of kind 'game' is either a game we list (target = its slug in
// aftergame_games) or a game we do not list (target = "<publisher domain>~<name slug>", inputs { name, page }).
// Its daily check reads aftergame_games and the publisher page watch (vendor_pages, read weekly by src/jobs/vendor-pages.js):
//   ended      our record says the servers closed
//   scheduled  our record has an announced date, or the publisher's watched page changed and mentions shutting down
//   ok         nothing announced on record
// The check never fetches anything itself.
import { cleanVendorDomain } from './vendor-risk.js';
import { pageSignOf } from './vendor-pages.js';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nameSlug = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// The publisher page a visitor gave: a domain alone, or a page on it (its news page). -> { domain, page } or null
export function publisherPage(input) {
  let s = String(input || '').trim();
  if (!s || s.length > 200) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return null; }
  const domain = cleanVendorDomain(u.hostname);
  if (!domain) return null;
  const page = u.pathname && u.pathname !== '/' ? `https://${u.hostname.toLowerCase()}${u.pathname}`.slice(0, 200) : null;
  return { domain, page };
}

// What the Projects API is sent -> { target, name, inputs } or { error }.
// { target: '<slug>' } for a game we list; { name, site } for one we do not.
export async function readGameTarget(ctx, v) {
  const t = String(v?.target || '').trim().toLowerCase();
  if (t && SLUG_RE.test(t) && t.length <= 120) {
    const g = await ctx.db.prepare('SELECT slug, name, status FROM aftergame_games WHERE slug = ?').bind(t).first();
    if (!g) return { error: 'We do not list that game. Use "Warn me before a game\'s servers close" on scriptsold.com/aftergame instead.' };
    return { target: g.slug, name: g.name, inputs: { listed: true } };
  }
  const name = String(v?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name || !nameSlug(name)) return { error: 'Enter the name of the game.' };
  const p = publisherPage(v?.site);
  if (!p) return { error: 'Enter the publisher\'s website or news page, for example publisher.com/news.' };
  return { target: `${p.domain}~${nameSlug(name)}`, name, inputs: { name, page: p.page } };
}

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 1);
// A publisher page sign counts for this game when it is about shutting down, and names the game when the page is the
// publisher's whole site (a news page the visitor chose counts by itself).
export function signCountsFor(sign, gameName, ownPage) {
  if (!sign) return false;
  const about = /shut|sunset|end of (?:online )?service|clos|retir|discontinu|offline|terminat/i.test(`${sign.text} ${sign.snippet}`);
  if (!about) return false;
  if (ownPage) return true;
  const have = new Set(words(sign.snippet));
  const need = words(gameName).filter((w) => !['the', 'of', 'and', 'online'].includes(w));
  return need.length > 0 && need.every((w) => have.has(w));
}

// The one item of a game project's check.
export async function gameItem(ctx, project) {
  const inputs = (() => { try { return JSON.parse(project.inputs_json || '{}'); } catch { return {}; } })();
  const target = String(project.target || '');
  const base = { key: `game:${target}`, kind: 'game', name: project.name, version: '' };
  if (!target.includes('~')) {
    const g = await ctx.db.prepare('SELECT * FROM aftergame_games WHERE slug = ?').bind(target).first();
    if (!g) return { ...base, status: 'unknown', date: '', note: 'This game is no longer on our list.', url: 'https://scriptsold.com/aftergame' };
    const page = `https://scriptsold.com/aftergame/${g.slug}`;
    const url = g.has_page ? page : g.shutdown_source;
    if (g.status === 'shut_down') return { ...base, status: 'ended', date: g.shutdown_date, note: 'The servers closed.', url };
    if (g.status !== 'ok') {
      const sign = g.publisher_domain ? await pageSignOf(ctx, g.publisher_domain) : null;
      const moved = sign && signCountsFor(sign, g.name, false) && sign.date && sign.date !== g.shutdown_date ? ` The publisher's page now mentions ${sign.date}: read it.` : '';
      return { ...base, status: 'scheduled', date: g.shutdown_date, note: `Shutdown announced.${moved}`, url };
    }
  }
  const domain = target.includes('~') ? target.split('~')[0] : null;
  const sign = domain ? await pageSignOf(ctx, domain) : null;
  if (signCountsFor(sign, project.name, Boolean(inputs.page))) return { ...base, status: 'scheduled', date: sign.date || '', note: `${sign.text}. Read the publisher's page.`, url: sign.url };
  return { ...base, status: 'ok', date: '', note: 'No shutdown announced on the publisher\'s page. Read once a week.', url: inputs.page || (domain ? `https://${domain}/` : 'https://scriptsold.com/aftergame') };
}

// For the weekly page watch: the publisher sites of watched game projects, and the news pages visitors gave.
// -> [{ domain, name, page }]
export function gameSitesOf(projects) {
  const out = [];
  for (const p of projects) {
    if (p.kind !== 'game') continue;
    const t = String(p.target || '');
    if (!t.includes('~')) continue;   // a listed game's publisher site is added by its own row below
    let inputs = {};
    try { inputs = JSON.parse(p.inputs_json || '{}'); } catch {}
    out.push({ domain: t.split('~')[0], name: p.name, page: inputs.page || null });
  }
  return out;
}
