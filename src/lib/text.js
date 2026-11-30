// Turns a fetched page into the text a person would read, so a hash of it changes when the words change and not when
// the markup does. No parser: scripts, styles and comments are cut out, tags become spaces, a few entities are decoded.
import { sha256Hex } from './crypto.js';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
  });
}
export function readableText(html) {
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  s = s.replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/\s+/g, ' ').trim();
}
// The same smoothing for the text and for a quote, so a curly quote or a double space never hides a match.
export function normaliseForSearch(s) {
  return String(s)
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
export function containsQuote(text, quote) {
  const q = normaliseForSearch(quote);
  return q.length > 0 && normaliseForSearch(text).includes(q);
}
export const textHash = (text) => sha256Hex(normaliseForSearch(text));
// A page that is a bot challenge and not the notice: counted as blocked, never as changed.
export function looksLikeChallenge(html, headers) {
  if (headers && typeof headers.get === 'function' && String(headers.get('cf-mitigated') || '').toLowerCase() === 'challenge') return true;
  return /<title>\s*(just a moment|attention required|access denied|verify you are human)/i.test(String(html).slice(0, 4000));
}
