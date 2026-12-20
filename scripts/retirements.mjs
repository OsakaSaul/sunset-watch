// Row 5992 (2026-12-20): AI model retirements, read from each vendor's own deprecations page.
//   node scripts/retirements.mjs            fetch the pages, parse their tables, write data/retirements.json
//   node scripts/retirements.mjs --check    parse and print, write nothing
// Every row comes from a table on the vendor's official page (the URL is stored with the date it was read). A row
// without a firm date ("or later", blank, "Not sooner than") is left out: a guessed date is worse than none.
// Pages that render their tables with JavaScript (Amazon Bedrock) give no table here and are not covered.
// Gemini API (aistudio.google.com/docs/deprecations, also served as .md with tables) is left out on purpose (row 6003,
// read 2026-12-20): Google says its shutdown dates are "the earliest possible dates" a model might be retired, which is
// the "not sooner than" kind of date this file refuses. Gemini models are covered by the Vertex AI page's firm dates.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'ScriptsoldBot/1.0 (+https://scriptsold.com/bot)';

export const VENDORS = [
  { vendor: 'openai', name: 'OpenAI', url: 'https://developers.openai.com/api/docs/deprecations', call: 'body' },
  { vendor: 'anthropic', name: 'Anthropic', url: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', call: 'body' },
  { vendor: 'mistral', name: 'Mistral AI', url: 'https://docs.mistral.ai/models', call: 'body' },
  { vendor: 'cohere', name: 'Cohere', url: 'https://docs.cohere.com/docs/deprecations', call: 'body' },
  { vendor: 'vertex', name: 'Google Vertex AI', url: 'https://docs.cloud.google.com/gemini/platform/models/model-versions', call: 'path' },
];

// ---- HTML tables to plain cells ----
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };
const unent = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (ENT[e.toLowerCase()] !== undefined) return ENT[e.toLowerCase()];
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return m;
});
const text = (h) => unent(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
function cells(rowHtml) {
  return [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => ({
    t: text(m[1]),
    codes: [...m[1].matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)].map((c) => text(c[1])).filter(Boolean),
  }));
}
export function tablesOf(html) {
  const out = [];
  for (const tb of html.match(/<table[\s\S]*?<\/table>/g) || []) {
    const rows = tb.match(/<tr[\s\S]*?<\/tr>/g) || [];
    if (rows.length < 2) continue;
    out.push({ hdr: cells(rows[0]).map((c) => c.t), rows: rows.slice(1).map(cells) });
  }
  return out;
}

// ---- dates ----
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// "Jan 14, 2027", "January 14, 2027", "2027-01-14" -> "2027-01-14". Anything else (or later, TBD, blank) -> null.
export function isoDate(s) {
  const t = String(s || '').trim();
  if (/or later|not sooner|tbd|tentative|^n\/a$/i.test(t)) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
}
const MODEL_ID = /^[a-z0-9][a-z0-9.:_-]*[a-z0-9]$/i;
const ids = (cell) => [...new Set((cell.codes.length ? cell.codes : cell.t.split(/[\s,]+/)).map((s) => s.trim()).filter((s) => MODEL_ID.test(s) && /[a-z]/i.test(s) && /[-.\d]/.test(s)))];
const col = (hdr, re) => hdr.findIndex((h) => re.test(h));

// ---- per vendor: rows of { ids, date, replacement[], replacementText, noticeDate, quote } ----
export function parseVendor(vendor, html) {
  const out = [];
  for (const tb of tablesOf(html)) {
    const h = tb.hdr;
    const iDate = col(h, /^(shutdown date|retirement date|retirement|shutdown)$/i);
    const iIds = col(h, /^(affected model( or feature)?|deprecated model|api|model id|api model name)$/i);
    const iRep = col(h, /replacement|alternative|recommended upgrade/i);
    const iNotice = col(h, /^notice date$/i);
    if (iDate < 0 || iIds < 0) continue;
    for (const r of tb.rows) {
      if (!r[iDate] || !r[iIds]) continue;
      const date = isoDate(r[iDate].t);
      let list = ids(r[iIds]);
      if (vendor === 'mistral') list = list.filter((x) => !/-latest$/.test(x));   // a -latest alias moves on; it does not retire
      if (!date || !list.length) continue;
      const rep = iRep >= 0 && r[iRep] ? r[iRep] : null;
      const replacement = rep ? ids(rep).filter((x) => !list.includes(x)) : [];
      out.push({
        ids: list,
        date,
        replacement,
        replacementText: rep && rep.t && rep.t !== '-' ? rep.t : null,
        noticeDate: iNotice >= 0 && r[iNotice] ? isoDate(r[iNotice].t) : null,
        quote: h.map((name, i) => (r[i] && r[i].t ? `${name}: ${r[i].t}` : null)).filter(Boolean).join('; '),
      });
    }
  }
  return out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// rows -> data/retirements.json items. Status is fixed against the day the page was read (no clock at build time).
export function itemsOf(v, rows, readOn) {
  const seen = new Set();
  const items = [];
  for (const r of rows) {
    const id = `${v.vendor}-${slug(r.ids[0])}`;
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({
      id, vendor: v.vendor, vendorName: v.name, kind: 'model', call: v.call,
      ids: r.ids, date: r.date, status: r.date > readOn ? 'scheduled' : 'ended',
      replacement: r.replacement, replacementText: r.replacementText, noticeDate: r.noticeDate,
      source: { url: v.url, read_on: readOn, official: true }, quote: r.quote,
    });
  }
  return items;
}

async function main() {
  const check = process.argv.includes('--check');
  const readOn = new Date().toISOString().slice(0, 10);
  const all = [];
  const vendors = [];
  for (const v of VENDORS) {
    const res = await fetch(v.url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (!res.ok) { console.error(`${v.vendor}: HTTP ${res.status}; kept out`); continue; }
    const items = itemsOf(v, parseVendor(v.vendor, await res.text()), readOn);
    console.log(`${v.vendor}: ${items.length} retirements (${items.filter((i) => i.status === 'scheduled').length} upcoming)`);
    if (!items.length) { console.error(`${v.vendor}: no table rows parsed; kept out`); continue; }
    vendors.push({ vendor: v.vendor, name: v.name, url: v.url, read_on: readOn, items: items.length });
    all.push(...items);
  }
  all.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (check) { for (const i of all.filter((x) => x.status === 'scheduled')) console.log(i.date, i.id, i.ids.join(' '), '->', i.replacement.join(' ') || i.replacementText || '-'); return; }
  const data = {
    about: 'AI model retirements, one item per row of a table on the vendor\'s own deprecations page (source.url, read on source.read_on). A row without a firm date is left out. Written by scripts/retirements.mjs; do not edit by hand.',
    vendors,
    items: all,
  };
  writeFileSync(join(root, 'data', 'retirements.json'), `${JSON.stringify(data, null, 1)}\n`);
  console.log(`data/retirements.json: ${all.length} items`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e); process.exit(1); });
