// Row 6597: broken links and images (src/lib/link-check.js) as report items. Pure: no page, no network.
// fromLinks(links) -> [item] in the shape public/scan/report-model.js ranks (section, harm, cost, title, seen, why, fix).
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const where = (b) => `${b.url} (${b.status}${b.on?.length ? `, on ${b.on.join(', ')}` : ''})`;
const list = (a, n = 5) => `${a.slice(0, n).map(where).join('; ')}${a.length > n ? `; and ${a.length - n} more` : ''}`;

export function fromLinks(links) {
  if (!links || !links.read) return [];
  const b = links.broken || [];
  const img = b.filter((x) => x.kind === 'image');
  const own = b.filter((x) => x.kind !== 'image' && x.own);
  const away = b.filter((x) => x.kind !== 'image' && !x.own);
  const why = 'The address answers "not found" (404 or 410). Visitors see a missing page or a blank image, and search engines see it too.';
  const out = [];
  if (img.length) out.push({ section: 'broken', harm: 3, cost: 1, title: `${plural(img.length, 'image')} ${img.length === 1 ? 'does' : 'do'} not load`, seen: list(img), why, why_url: '', fix: 'Put the file back at that address, or change or remove the image on the pages listed.', todo: true });
  if (own.length) out.push({ section: 'broken', harm: 3, cost: 1, title: `${plural(own.length, 'link')} to your own pages ${own.length === 1 ? 'leads' : 'lead'} to a missing page`, seen: list(own), why, why_url: '', fix: 'Point each link at the page that replaced it, or add a redirect from the old address.', todo: true });
  if (away.length) out.push({ section: 'broken', harm: 2, cost: 1, title: `${plural(away.length, 'link')} to other sites ${away.length === 1 ? 'leads' : 'lead'} to a missing page`, seen: list(away), why, why_url: '', fix: 'Link to the page that replaced it, or remove the link.', todo: true });
  return out;
}

// The one line under the report: what was read and checked, and what was not judged.
export function linksLine(links) {
  if (!links) return '';
  if (!links.read) return 'Links and images: the page could not be read a second time, so they were not checked.';
  const pages = links.pages?.length || 0;
  const parts = [`Links and images: ${plural(links.checked, 'address', 'addresses')} checked on ${plural(pages, 'page')} (this one and up to 3 of its own pages one level down), ${links.broken.length} not found.`];
  const not = (links.refused || 0) + (links.no_answer || 0);
  if (not) parts.push(`${not} refused the check or did not answer, so they were not judged.`);
  if (links.more) parts.push(`${links.more} more were not checked (40 a scan). The free W3C Link Checker reads every page.`);
  return parts.join(' ');
}
