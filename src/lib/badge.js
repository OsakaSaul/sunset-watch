// The badge image: "0 dead APIs" on a coloured block and "checked by Sunset Watch" on a dark one. Flat colours, no
// gradient, no icon, no script; the text is also the image's accessible name. Pure functions.
export const LABEL = 'checked by Sunset Watch';
export const COLORS = { ok: '#2e7d32', warn: '#8a5200', bad: '#b3261e', none: '#616161', label: '#333333' };
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const widthOf = (text) => Math.round(String(text).length * 6.9) + 18;
// The words and the colour for a scan result { dead, deprecated }.
export function describeResult({ dead, deprecated }) {
  const apis = (n) => `${n} dead API${n === 1 ? '' : 's'}`;
  if (dead === 0 && deprecated === 0) return { message: apis(0), color: COLORS.ok };
  if (dead === 0) return { message: `0 dead, ${deprecated} deprecated`, color: COLORS.warn };
  return { message: deprecated ? `${apis(dead)}, ${deprecated} deprecated` : apis(dead), color: COLORS.bad };
}
export function badgeSvg({ message, color, note }) {
  const w1 = widthOf(message);
  const w2 = widthOf(LABEL);
  const title = `${message} - ${LABEL}${note ? ` (${note})` : ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w1 + w2}" height="20" role="img" aria-label="${escXml(title)}"><title>${escXml(title)}</title><rect width="${w1}" height="20" fill="${color}"/><rect x="${w1}" width="${w2}" height="20" fill="${COLORS.label}"/><g fill="#ffffff" text-anchor="middle" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="${w1 / 2}" y="14">${escXml(message)}</text><text x="${w1 + w2 / 2}" y="14">${escXml(LABEL)}</text></g></svg>\n`;
}
export const notCheckedSvg = (note) => badgeSvg({ message: 'not checked', color: COLORS.none, note });
export const resultSvg = (result) => badgeSvg(describeResult(result));
