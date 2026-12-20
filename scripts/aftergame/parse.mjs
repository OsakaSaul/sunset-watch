import { readFileSync, writeFileSync } from 'node:fs';
const pages = JSON.parse(readFileSync('pages.json', 'utf8'));
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const clean = (s) => String(s || '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '')
  .replace(/\{\{(?:ubl|unbulleted list|plainlist|flatlist|hlist)\s*\|([\s\S]*?)\}\}/gi, (_, x) => x.split('|').map((y) => y.trim()).filter(Boolean).join(', '))
  .replace(/\{\{[^{}]*\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]+>/g, '')
  .replace(/'''?/g, '').replace(/\*\s*/g, ', ').replace(/\s*,\s*(,\s*)+/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '').replace(/\s+/g, ' ').trim();
function infobox(text, key) {
  const m = text.match(new RegExp('\\n\\s*\\|\\s*' + key + '\\s*=\\s*([\\s\\S]*?)(?=\\n\\s*\\|\\s*[a-z_ ]+\\s*=|\\n\\}\\})', 'i'));
  return m ? m[1] : '';
}
function website(text) {
  const raw = infobox(text, 'website') + ' ' + ((text.match(/\{\{\s*official (?:website|site)\s*\|\s*(?:url\s*=\s*)?([^|}\s]+)/i) || [])[1] || '');
  const m = raw.match(/https?:\/\/[^\s|}\]<]+/) || raw.match(/\{\{\s*url\s*\|\s*([^|}\s]+)/i);
  if (!m) return null;
  let u = m[1] && !m[0].startsWith('http') ? m[1] : m[0];
  if (!/^https?:/.test(u)) u = 'http://' + u;
  return u.replace(/[.,]+$/, '');
}
// named refs: <ref name="x">...</ref> anywhere
function refIndex(text) {
  const idx = new Map();
  for (const m of text.matchAll(/<ref\s+name\s*=\s*"?([^">\/]+?)"?\s*>([\s\S]*?)<\/ref>/gi)) idx.set(m[1].trim(), m[2]);
  return idx;
}
function urlOf(refBody) {
  const m = String(refBody || '').match(/\|\s*url\s*=\s*(https?:\/\/[^\s|}]+)/i) || String(refBody || '').match(/\[?(https?:\/\/[^\s\]|}<]+)/);
  return m ? m[1].replace(/[.,]+$/, '') : null;
}
function archiveOf(refBody) {
  const m = String(refBody || '').match(/\|\s*archive-?url\s*=\s*(https?:\/\/[^\s|}]+)/i);
  return m ? m[1] : null;
}
function sentencesWithRefs(text, idx) {
  const body = text.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\{[Ii]nfobox[\s\S]*?\n\}\}/, '');
  const out = [];
  // split on sentence end followed by space+capital, keeping refs attached to the sentence they follow
  const parts = body.split(/(?<=[.!?](?:\s*<ref[^>]*\/>|\s*<ref[\s\S]*?<\/ref>|\s*\{\{[^{}]*\}\})*)\s+(?=[A-Z\[\{'"])/);
  for (const p of parts) {
    const refs = [];
    for (const m of p.matchAll(/<ref(?:\s+name\s*=\s*"?([^">\/]+?)"?)?\s*(\/>|>([\s\S]*?)<\/ref>)/gi)) {
      const b = m[3] != null ? m[3] : idx.get((m[1] || '').trim());
      const u = urlOf(b); if (u) refs.push({ url: u, archive: archiveOf(b) });
    }
    out.push({ text: clean(p), refs });
  }
  return out;
}
const SHUT = /\b(shut ?down|shut (?:its|the|their) servers|servers? (?:were|was|went|will be|would be) (?:shut|closed|taken|turned)|closed (?:down|its|on)|ceased (?:operation|service)|end(?:ed)? (?:of )?service|sunset|went offline|taken offline|discontinued|terminated|closure|closing)\b/i;
const DATE = new RegExp(String.raw`\b(?:(\d{1,2}) (${MONTHS.join('|')}),? (\d{4})|(${MONTHS.join('|')}) (\d{1,2}),? (\d{4})|(${MONTHS.join('|')}),? (\d{4}))\b`, 'i');
function allDates(s) {
  const re = new RegExp(DATE.source, 'gi'); const out = [];
  for (const m of s.matchAll(re)) { const d = parseDate(m[0]); if (d) out.push({ ...d, at: m.index }); }
  return out;
}
// The date that belongs to the shutdown: the first date after the shutdown words; with no date after them, the last one before.
// "On August 31, 2012, NCSoft announced it would shut down City of Heroes on November 30, 2012" -> November 30.
const NOT_GAME = /\b(studio|developer (?:was|has been)|laid off|layoffs|private server|fan[- ]|rewritten|closed its doors|company (?:was|closed)|bankrupt|support for|forums?|website (?:was|closed)|store|delist|purchase|sold|in[- ]game store|microtransaction)\b/i;
const STRICT = new RegExp(SHUT.source + String.raw`[^.;]{0,40}?\b(?:on|in|as of|until|by|effective)?\s*` + '(' + DATE.source.replace(/^\\b|\\b$/g, '') + ')', 'gi');
function shutDate(s) {
  if (NOT_GAME.test(s)) return null;
  for (const m of s.matchAll(new RegExp(STRICT.source, 'gi'))) {
    const between = m[0].slice(m[0].search(SHUT));
    if (/\bannounc|\breveal|\bconfirm/i.test(between)) continue;
    const d = parseDate(m[0].slice(m[0].length - m[0].split('').reverse().join('').length)); // whole match; parseDate takes the first date in it
    const dd = parseDate(m[0]);
    if (dd) {
      const ann = /\bannounc/i.test(s) ? (allDates(s).find((x) => x.iso !== dd.iso) || null) : null;
      return { ...dd, announced: ann ? ann.iso : null };
    }
  }
  return null;
}
function parseDate(s) {
  const m = s.match(DATE); if (!m) return null;
  let d, mo, y;
  if (m[1]) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = m[3]; }
  else if (m[4]) { mo = MONTHS.indexOf(m[4].toLowerCase()) + 1; d = +m[5]; y = m[6]; }
  else { mo = MONTHS.indexOf(m[7].toLowerCase()) + 1; y = m[8]; d = null; }
  const iso = `${y}-${String(mo).padStart(2, '0')}` + (d ? `-${String(d).padStart(2, '0')}` : '');
  return { iso, year: y, precision: d ? 'day' : 'month' };
}
const FAN = /\b(private servers?|fan[- ]run|fan[- ]made servers?|fan[- ]operated|community[- ]run|emulat(?:or|ed|ion) server|server emulator|revival project|revived by (?:fans|players)|reverse[- ]engineer|fan servers?|unofficial servers?)\b/i;
const PRESERVE = /\b(preserv(?:ed|ation)|archived by|museum of|national videogame|strong museum|internet archive)\b/i;
const slug = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const games = [];
for (const p of Object.values(pages)) {
  const t = p.text; if (!t || /^#redirect/i.test(t)) continue;
  if (/\{\{\s*(?:cancelled|canceled) video game/i.test(t)) continue;
  const name = p.title.replace(/\s*\((?:\d{4} )?(?:video game|game|online game|MMORPG|virtual world|software)\)$/i, '');
  const idx = refIndex(t);
  const sents = sentencesWithRefs(t, idx);
  let shut = null;
  for (const s of sents) {
    if (!SHUT.test(s.text)) continue;
    const d = shutDate(s.text); if (!d) continue;
    if (p.cat_year && d.year !== p.cat_year) continue;
    if (/\b(release|launch|beta|announc(?:ed|ement) of the game)\b/i.test(s.text) && !/\b(shut|closed|ceased|sunset|offline|end of service)\b/i.test(s.text)) continue;
    shut = { ...d, ref: s.refs[0] || null };
    if (s.refs[0]) break;
  }
  let fan = null, preserved = null;
  for (const s of sents) {
    if (!fan && FAN.test(s.text) && s.refs.length && !/\b(banned|lawsuit|sued|illegal|shut down (?:a|the) private)\b/i.test(s.text)) fan = { ref: s.refs[0] };
    if (!preserved && PRESERVE.test(s.text) && s.refs.length && /\b(game|server|client|files?)\b/i.test(s.text)) preserved = { ref: s.refs[0] };
  }
  const year = shut?.year || p.cat_year || null;
  if (!year) continue;
  games.push({
    slug: slug(name), name, article: p.url, revid: p.revid, category: p.cat || null,
    publisher: clean(infobox(t, 'publisher')).slice(0, 120) || null,
    developer: clean(infobox(t, 'developer')).slice(0, 120) || null,
    website: website(t),
    shutdown: shut ? { date: shut.iso, precision: shut.precision, announced: shut.announced || null, source: shut.ref?.url || p.url, archive: shut.ref?.archive || null } : { date: year, precision: 'year', source: p.url, archive: null },
    fan_servers: fan ? { source: fan.ref.url } : null,
    preservation: preserved ? { source: preserved.ref.url } : null,
  });
}
// de-duplicate slugs
const seen = new Map();
for (const g of games) { const n = (seen.get(g.slug) || 0) + 1; seen.set(g.slug, n); if (n > 1) g.slug += '-' + g.shutdown.date.slice(0, 4); }
writeFileSync('games.json', JSON.stringify(games, null, 1));
const c = (f) => games.filter(f).length;
console.log('games', games.length, 'exact date', c((g) => g.shutdown.precision !== 'year'), 'date w/ own source', c((g) => g.shutdown.source !== g.article), 'publisher', c((g) => g.publisher), 'site', c((g) => g.website), 'fan', c((g) => g.fan_servers), 'preserved', c((g) => g.preservation), 'future', c((g) => g.shutdown.date > '2026-12-21'));
for (const g of games.filter((g) => /City of Heroes|Sims Online|Star Wars Galaxies|Club Penguin|Toontown|Habbo|Marvel Heroes|WildStar|Anthem|Hyenas|Concord|The Crew$|Knockout City|Spellbreak|Rumbleverse|Babylon/.test(g.name) || g.shutdown.date > '2026-12-21')) console.log(g.name, '|', g.shutdown.date, '|', (g.publisher || '').slice(0, 30), '|', g.shutdown.source.slice(0, 70));
