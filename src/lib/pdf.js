// A small text-only PDF writer (row 5919, project reports). A4 pages, the two standard Helvetica fonts (every PDF reader
// has them, so nothing is embedded), lines wrapped to the page width. Text outside Latin-1 is replaced, never dropped
// silently: common punctuation becomes its ASCII form and anything else becomes "?".
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 50;
const ASCII = { '\u2013': '-', '\u2014': '-', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2026': '...', '\u2022': '-', '\u00a0': ' ', '\u2192': '->', '\u2264': '<=', '\u2265': '>=' };

export function latin1(s) {
  return String(s).replace(/[\u0100-\uffff]/g, (c) => ASCII[c] ?? '?').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}
const escapePdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[\r\n\t]/g, ' ');

// Helvetica widths are close to half the font size on average for mixed text; a little narrower keeps lines inside.
function wrap(text, size, width = PAGE_W - 2 * MARGIN) {
  const max = Math.max(10, Math.floor(width / (size * 0.52)));
  const out = [];
  for (const para of latin1(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      let w = word;
      while (w.length > max) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, max)); w = w.slice(max); }
      if (!line) line = w; else if (line.length + 1 + w.length <= max) line += ` ${w}`; else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

// blocks: [{ text, size = 10, bold = false, gap = 4 }] -> Uint8Array (application/pdf)
export function textPdf({ title = 'Report', blocks }) {
  const pages = [];
  let ops = [];
  let y = PAGE_H - MARGIN;
  const newPage = () => { if (ops.length) pages.push(ops.join('\n')); ops = []; y = PAGE_H - MARGIN; };
  for (const b of blocks) {
    const size = b.size || 10;
    const lead = Math.round(size * 1.35);
    for (const line of wrap(b.text ?? '', size)) {
      if (y - lead < MARGIN) newPage();
      y -= lead;
      ops.push(`BT /${b.bold ? 'F2' : 'F1'} ${size} Tf ${MARGIN} ${y} Td (${escapePdf(line)}) Tj ET`);
    }
    y -= b.gap ?? 4;
  }
  newPage();
  if (!pages.length) pages.push('');
  const total = pages.length;
  // Page numbers at the foot of every page.
  const bodies = pages.map((p, i) => `${p}\nBT /F1 8 Tf ${MARGIN} 28 Td (${escapePdf(latin1(`${title} - page ${i + 1} of ${total}`))}) Tj ET`);
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] = `<< /Title (${escapePdf(latin1(title))}) /Producer (Scriptsold) >>`;
  const kids = [];
  bodies.forEach((content, i) => {
    const pageId = 6 + i * 2;
    const contId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contId} 0 R >>`;
    objs[contId] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${total} >>`;
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i += 1) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
