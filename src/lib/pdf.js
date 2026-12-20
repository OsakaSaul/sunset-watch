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

// Row 6043: white-label reports. brand: { company, accent: '#rrggbb', logo: { bytes (JPEG), w, h, components } }.
// With a brand the report opens on a cover page (logo, company name, title, subtitle, accent band), headings marked
// accent take the accent colour, and every footer names the company and keeps a small "Made with Scriptsold" link.
const rgb = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '')); return m ? m.slice(1).map((x) => (parseInt(x, 16) / 255).toFixed(3)).join(' ') : '0.110 0.392 0.949'; };
const textWidth = (s, size) => latin1(s).length * size * 0.5;
export const MADE_WITH = { text: 'Made with Scriptsold', url: 'https://scriptsold.com' };

// blocks: [{ text, size = 10, bold = false, gap = 4, accent = false }] -> Uint8Array (application/pdf)
export function textPdf({ title = 'Report', blocks, brand = null, cover = null }) {
  const pages = [];
  let ops = [];
  let y = PAGE_H - MARGIN;
  const accent = brand ? rgb(brand.accent) : null;
  const newPage = () => { if (ops.length) pages.push(ops.join('\n')); ops = []; y = PAGE_H - MARGIN; };
  const logo = brand && brand.logo && brand.logo.bytes && brand.logo.w > 0 && brand.logo.h > 0 ? brand.logo : null;
  if (brand && cover) {
    // the cover: an accent band, the logo, the company, the title and the subtitle lines
    ops.push(`q ${accent} rg 0 ${PAGE_H - 18} ${PAGE_W} 18 re f Q`);
    let top = PAGE_H - 90;
    if (logo) {
      const scale = Math.min(200 / logo.w, 90 / logo.h, 1.5);
      const w = Math.round(logo.w * scale);
      const h = Math.round(logo.h * scale);
      ops.push(`q ${w} 0 0 ${h} ${MARGIN} ${top - h} cm /Im1 Do Q`);
      top -= h + 30;
    }
    if (brand.company) { ops.push(`BT /F2 22 Tf ${MARGIN} ${top - 22} Td (${escapePdf(latin1(brand.company))}) Tj ET`); top -= 60; }
    ops.push(`q ${accent} rg BT /F2 26 Tf ${MARGIN} ${top - 26} Td (${escapePdf(latin1(cover.title || title))}) Tj ET Q`);
    top -= 50;
    for (const line of cover.lines || []) for (const w of wrap(line, 12)) { ops.push(`BT /F1 12 Tf ${MARGIN} ${top - 12} Td (${escapePdf(w)}) Tj ET`); top -= 18; }
    ops.push(`q ${accent} rg 0 0 ${PAGE_W} 10 re f Q`);
    newPage();
  }
  for (const b of blocks) {
    const size = b.size || 10;
    const lead = Math.round(size * 1.35);
    for (const line of wrap(b.text ?? '', size)) {
      if (y - lead < MARGIN) newPage();
      y -= lead;
      const t = `BT /${b.bold ? 'F2' : 'F1'} ${size} Tf ${MARGIN} ${y} Td (${escapePdf(line)}) Tj ET`;
      ops.push(b.accent && accent ? `q ${accent} rg ${t} Q` : t);
    }
    y -= b.gap ?? 4;
  }
  newPage();
  if (!pages.length) pages.push('');
  const total = pages.length;
  // Page numbers at the foot of every page; with a brand, the company name and the Scriptsold link too.
  const foot = (i) => (brand ? `${brand.company ? `${brand.company} - ` : ''}${title} - page ${i + 1} of ${total}` : `${title} - page ${i + 1} of ${total}`);
  const madeX = PAGE_W - MARGIN - textWidth(MADE_WITH.text, 7);
  const bodies = pages.map((p, i) => `${p}\nBT /F1 8 Tf ${MARGIN} 28 Td (${escapePdf(latin1(foot(i)))}) Tj ET${brand ? `\nq 0.4 0.4 0.4 rg BT /F1 7 Tf ${madeX.toFixed(1)} 28 Td (${MADE_WITH.text}) Tj ET Q` : ''}`);
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] = `<< /Title (${escapePdf(latin1(title))}) /Producer (Scriptsold)${brand && brand.company ? ` /Author (${escapePdf(latin1(brand.company))})` : ''} >>`;
  let next = 6;
  let imageId = null;
  if (logo && cover) {
    imageId = next++;
    let bin = '';
    for (let k = 0; k < logo.bytes.length; k += 1) bin += String.fromCharCode(logo.bytes[k]);
    objs[imageId] = `<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /${logo.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bin.length} >>\nstream\n${bin}\nendstream`;
  }
  const linkId = brand ? next++ : null;
  if (linkId) objs[linkId] = `<< /Type /Annot /Subtype /Link /Rect [${madeX.toFixed(1)} 24 ${(madeX + textWidth(MADE_WITH.text, 7)).toFixed(1)} 36] /Border [0 0 0] /A << /S /URI /URI (${MADE_WITH.url}) >> >>`;
  const kids = [];
  bodies.forEach((content, i) => {
    const pageId = next + i * 2;
    const contId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    const xo = imageId && i === 0 ? ` /XObject << /Im1 ${imageId} 0 R >>` : '';
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo} >> /Contents ${contId} 0 R${linkId ? ` /Annots [${linkId} 0 R]` : ''} >>`;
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

// Row 6043: the size and colour channels of a baseline or progressive JPEG (its SOF marker), or null.
export function jpegInfo(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const m = bytes[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if ([0xc0, 0xc1, 0xc2].includes(m)) {
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      const components = bytes[i + 9];
      return w && h && (components === 1 || components === 3) ? { w, h, components } : null;
    }
    if (m === 0xda || m === 0xd9) return null;
    i += 2 + len;
  }
  return null;
}
