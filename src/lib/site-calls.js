// Row 7124: the dead and dying APIs a website's own scripts call. Read only, from the page and the same-origin scripts the
// website scan has already fetched (src/api/site-scan.js); no request of its own. Only a full address of a known endpoint
// counts: a name in the text, a link or a library name is no call. The query of the address (which can hold a key) is
// never kept.
//
// siteCalls(sources, registry, pageUrl) -> [{ id, name, status, date, seen, notice, instead, instead_url }]
import { detect } from '../../public/scan/engine/detect.js';

const MAX_CALLS = 10;
const TAGS = new Set(['ua-measurement-protocol']);   // a tag the page loads: src/lib/site-extra.js already reports it, with its own fix
const live = (a) => !TAGS.has(a.id) && (a.status === 'ended' || a.status === 'scheduled') && !a.retirement && (a.hosts || []).length && (a.endpoints || []).length;
// The page itself is read for its inline scripts only: an address in its text or links is not a call.
const inline = (html) => String(html).replace(/<script\b[^>]*>([\s\S]*?)<\/script>|[^\n]/gi, (m, code) => (code === undefined ? '' : /^<script\b[^>]*\btype\s*=\s*["']?(application\/(ld\+)?json|text\/(template|x-))/i.test(m) ? m.replace(/[^\n]/g, '') : code));

export function siteCalls(sources = [], registry = { apis: [] }, pageUrl = '') {
  const out = new Map();
  for (const s of sources) {
    if (s.kind !== 'text' || /\.css(\?|$)/i.test(s.url)) continue;
    const page = s.url === pageUrl;
    const text = page ? inline(s.text) : s.text;
    const apis = (registry.apis || []).filter((a) => live(a) && !out.has(a.id) && a.hosts.some((h) => text.includes(h)));   // few pass, so a big script costs little
    if (!apis.length) continue;
    const lines = text.split('\n');
    for (const h of detect(text, { apis })) {
      if (h.kind !== 'url' || !h.endpointId || out.has(h.apiId) || out.size >= MAX_CALLS) continue;
      if (/^\s*(\/\/|\*|\/\*)/.test(lines[h.line])) continue;   // a comment
      const a = apis.find((x) => x.id === h.apiId);
      const file = page ? 'the page itself' : new URL(s.url).pathname.split('/').pop();
      const address = String(h.urlText).split(/[?#]/)[0].slice(0, 120);
      out.set(a.id, { id: a.id, name: a.name, status: a.status, date: a.date || null, seen: `${/\s/.test(address) ? a.name : address} in ${file}${lines.length > 5 ? `, line ${h.line + 1}` : ''}`, notice: a.source?.url || '', instead: a.successor?.name || '', instead_url: a.successor?.url || a.replacement_url || '' });
    }
  }
  return [...out.values()];
}
