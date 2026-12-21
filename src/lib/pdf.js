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

// blocks: [{ text, size = 10, bold = false, gap = 4, accent = false, color, link, indent }] -> Uint8Array (application/pdf)
// Row 6197 (the company report): blocks may also be { type: 'darkcover' | 'h1' | 'table' | 'bars' | 'timeline' | 'meter'
// | 'stats' | 'rule' | 'pagebreak' }, drawn with plain PDF operators (rectangles, lines, text), so nothing is embedded.
export function textPdf({ title = 'Report', blocks, brand = null, cover = null, footer = null }) {
  const pages = [];
  const annots = [];   // per page: [{ rect, url }]
  let ops = [];
  let y = PAGE_H - MARGIN;
  const accent = brand ? rgb(brand.accent) : null;
  const newPage = () => { pages.push(ops.join('\n')); ops = []; y = PAGE_H - MARGIN; };
  const linkAt = (x, yy, w, h, url) => { if (!/^https?:\/\//.test(String(url || ''))) return; const i = pages.length; (annots[i] ||= []).push({ rect: [x, yy - 2, x + w, yy + h], url }); };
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
  const ensure = (h) => { if (y - h < MARGIN) newPage(); };
  for (const b of blocks) {
    if (b.type) { y = drawSpecial(b, { ops, get y() { return y; }, set y(v) { y = v; }, ensure, newPage: () => newPage(), linkAt, pushOps: (o) => ops.push(o) }); continue; }
    const size = b.size || 10;
    const lead = Math.round(size * 1.35);
    const x = MARGIN + (b.indent || 0);
    const lines = wrap(b.text ?? '', size, PAGE_W - 2 * MARGIN - (b.indent || 0));
    for (const line of lines) {
      if (y - lead < MARGIN) newPage();
      y -= lead;
      const t = `BT /${b.bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${escapePdf(line)}) Tj ET`;
      const col = b.color ? rgb(b.color) : b.accent && accent ? accent : null;
      ops.push(col ? `q ${col} rg ${t} Q` : t);
      if (b.link) linkAt(x, y, Math.min(textWidth(line, size), PAGE_W - 2 * MARGIN), size, b.link);
    }
    y -= b.gap ?? 4;
  }
  if (ops.length || !pages.length) newPage();
  if (!pages.length) pages.push('');
  const total = pages.length;
  // Page numbers at the foot of every page; with a brand, the company name and the Scriptsold link too.
  const foot = (i) => (footer ? `${footer} - page ${i + 1} of ${total}` : brand ? `${brand.company ? `${brand.company} - ` : ''}${title} - page ${i + 1} of ${total}` : `${title} - page ${i + 1} of ${total}`);
  const madeX = PAGE_W - MARGIN - textWidth(MADE_WITH.text, 7);
  const bodies = pages.map((p, i) => `${p}\nq 0.45 0.45 0.45 rg BT /F1 8 Tf ${MARGIN} 28 Td (${escapePdf(latin1(foot(i)))}) Tj ET Q${brand ? `\nq 0.4 0.4 0.4 rg BT /F1 7 Tf ${madeX.toFixed(1)} 28 Td (${MADE_WITH.text}) Tj ET Q` : ''}`);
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
  const annotIds = bodies.map((_, i) => (annots[i] || []).map((a) => {
    const id = next++;
    objs[id] = `<< /Type /Annot /Subtype /Link /Rect [${a.rect.map((v) => v.toFixed(1)).join(' ')}] /Border [0 0 0] /A << /S /URI /URI (${escapePdf(latin1(a.url))}) >> >>`;
    return id;
  }));
  bodies.forEach((content, i) => {
    const pageId = next + i * 2;
    const contId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    const xo = imageId && i === 0 ? ` /XObject << /Im1 ${imageId} 0 R >>` : '';
    const ann = [...(linkId ? [linkId] : []), ...annotIds[i]];
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo} >> /Contents ${contId} 0 R${ann.length ? ` /Annots [${ann.map((x) => `${x} 0 R`).join(' ')}]` : ''} >>`;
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

// ── Row 6197: drawn blocks ─────────────────────────────────────────────────────────────────────────────────────────
const W = PAGE_W - 2 * MARGIN;
const txt = (x, y, s, size, { bold = false, color = null } = {}) => { const t = `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${escapePdf(latin1(s))}) Tj ET`; return color ? `q ${rgb(color)} rg ${t} Q` : t; };
const box = (x, y, w, h, color) => `q ${rgb(color)} rg ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`;
const line = (x1, y1, x2, y2, color, width = 0.6) => `q ${rgb(color)} RG ${width} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S Q`;
export const REPORT_COLORS = { ink: '#0b1418', cyan: '#00e5ff', head: '#006f7c', grey: '#5b6470', light: '#eef6f7', rule: '#c9d6d9', red: '#c62828', amber: '#d97706', green: '#2e7d32' };
const C = REPORT_COLORS;
function drawSpecial(b, k) {
  const { pushOps: put } = k;
  if (b.type === 'pagebreak') { k.newPage(); return k.y; }
  if (b.type === 'rule') { k.ensure(8); k.y -= 4; put(line(MARGIN, k.y, PAGE_W - MARGIN, k.y, b.color || C.rule)); k.y -= b.gap ?? 6; return k.y; }
  if (b.type === 'darkcover') {
    // the whole first page dark, the company heading biggest of all in the cyan of the buy button
    put(box(0, 0, PAGE_W, PAGE_H, C.ink));
    put(box(0, PAGE_H - 14, PAGE_W, 14, C.cyan));
    let y = PAGE_H - 70;
    put(txt(MARGIN, y, b.kicker || '', 11, { bold: true, color: C.cyan })); y -= 70;
    for (const l of wrap(b.heading, 34, W)) { put(txt(MARGIN, y, l, 34, { bold: true, color: C.cyan })); y -= 42; }
    y -= 6;
    for (const l of b.lines || []) for (const w of wrap(l, 13, W)) { put(txt(MARGIN, y, w, 13, { color: '#e6edf0' })); y -= 19; }
    y -= 26;
    if (b.score) { y = drawMeter(put, y, b.score, { dark: true }); y -= 18; }
    if (b.stats) y = drawStats(put, y, b.stats, { dark: true });
    for (const l of b.foot || []) { y -= 16; for (const w of wrap(l, 9, W)) { put(txt(MARGIN, y, w, 9, { color: '#9fb3b9' })); y -= 13; } }
    put(box(0, 0, PAGE_W, 8, C.cyan));
    k.newPage();
    return k.y;
  }
  if (b.type === 'h1') {
    k.ensure(120);   // never strand a heading at the foot of a page
    k.y -= 30;
    put(box(MARGIN, k.y - 4, 6, 24, C.cyan));
    put(txt(MARGIN + 14, k.y, b.text, 18, { bold: true, color: C.head }));
    if (b.note) { k.y -= 16; for (const w of wrap(b.note, 9, W - 14)) { put(txt(MARGIN + 14, k.y, w, 9, { color: C.grey })); k.y -= 12; } k.y += 12; }
    k.y -= 10; put(line(MARGIN, k.y, PAGE_W - MARGIN, k.y, C.rule)); k.y -= 8;
    return k.y;
  }
  if (b.type === 'h2') {
    k.ensure(40); k.y -= 18;
    put(txt(MARGIN, k.y, b.text, 12.5, { bold: true, color: b.color || C.ink }));
    k.y -= 6; return k.y;
  }
  if (b.type === 'meter') { k.ensure(90); k.y -= 20; k.y = drawMeter(put, k.y, b); return k.y - (b.gap ?? 8); }
  if (b.type === 'stats') { k.ensure(70); k.y = drawStats(put, k.y, b.items); return k.y - (b.gap ?? 8); }
  if (b.type === 'bars') {
    const items = b.items || [];
    const max = Math.max(1, ...items.map((i) => i.value));
    const labelW = 175;
    const barW = W - labelW - 40;
    k.ensure(24 + items.length * 20);
    if (b.title) { k.y -= 14; put(txt(MARGIN, k.y, b.title, 10, { bold: true })); k.y -= 6; }
    for (const i of items) {
      k.y -= 20;
      put(txt(MARGIN, k.y + 3, i.label, 9));
      const w = Math.max(i.value ? 3 : 0, (barW * i.value) / max);
      put(box(MARGIN + labelW, k.y, barW, 12, C.light));
      if (w) put(box(MARGIN + labelW, k.y, w, 12, i.color || C.head));
      put(txt(MARGIN + labelW + Math.max(w, 0) + 6, k.y + 3, String(i.value), 9, { bold: true }));
    }
    k.y -= b.gap ?? 10;
    return k.y;
  }
  if (b.type === 'timeline') {
    const items = (b.items || []).filter((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.date)).sort((a, c) => a.date.localeCompare(c.date));
    if (!items.length) return k.y;
    const t0 = Date.parse(`${items[0].date.slice(0, 4)}-01-01`);
    const endYear = Math.max(Number(items[items.length - 1].date.slice(0, 4)), Number(String(b.today || '').slice(0, 4)) || 0) + 1;
    const t1 = Date.parse(`${endYear}-01-01`);
    const xOf = (d) => MARGIN + 10 + ((Date.parse(d) - t0) / (t1 - t0)) * (W - 20);
    k.ensure(90 + items.length * 13);
    if (b.title) { k.y -= 14; put(txt(MARGIN, k.y, b.title, 10, { bold: true })); }
    k.y -= 40;
    const axis = k.y;
    put(line(MARGIN + 10, axis, PAGE_W - MARGIN - 10, axis, C.grey, 1));
    for (let yr = Number(items[0].date.slice(0, 4)); yr <= endYear; yr += 1) {
      const x = xOf(`${yr}-01-01`);
      put(line(x, axis - 3, x, axis + 3, C.grey));
      put(txt(x - 10, axis - 14, String(yr), 7, { color: C.grey }));
    }
    if (b.today) { const x = xOf(b.today); put(line(x, axis - 6, x, axis + 22, C.ink, 1)); put(txt(x - 12, axis + 25, 'today', 7, { bold: true })); }
    items.forEach((i, n) => {
      const x = xOf(i.date);
      const col = i.kind === 'end' ? C.red : i.kind === 'future' ? C.amber : C.grey;
      const lift = 6 + (n % 3) * 6;
      put(box(x - 3, axis + lift - 3, 6, 6, col));
      put(txt(x - 2, axis + lift + 5, String(n + 1), 6.5, { bold: true, color: col }));
    });
    k.y = axis - 26;
    items.forEach((i, n) => {
      const col = i.kind === 'end' ? C.red : i.kind === 'future' ? C.amber : C.grey;
      for (const [j, w] of wrap(`${n + 1}. ${i.date}  ${i.label}`, 8, W - 12).entries()) { k.ensure(12); k.y -= 11; if (j === 0) put(box(MARGIN, k.y + 1, 5, 5, col)); put(txt(MARGIN + 10, k.y, w, 8)); }
    });
    if (b.legend) { k.y -= 14; put(txt(MARGIN, k.y, b.legend, 7.5, { color: C.grey })); }
    k.y -= b.gap ?? 10;
    return k.y;
  }
  if (b.type === 'table') {
    const size = b.size || 8.5;
    const lead = Math.round(size * 1.3);
    const cols = b.cols;
    const widths = cols.map((c) => c.w * W);
    const cellOf = (c) => (typeof c === 'object' && c !== null ? c : { text: String(c ?? '') });
    const head = () => {
      const lines = cols.map((c, i) => wrap(c.title, size, widths[i] - 8));
      const h = Math.max(...lines.map((l) => l.length)) * lead + 6;
      k.ensure(h + lead * 2);
      put(box(MARGIN, k.y - h, W, h, C.ink));
      let x = MARGIN;
      lines.forEach((ls, i) => { ls.forEach((l, j) => put(txt(x + 4, k.y - 3 - (j + 1) * lead + 3, l, size, { bold: true, color: '#ffffff' }))); x += widths[i]; });
      k.y -= h;
    };
    head();
    b.rows.forEach((row, r) => {
      const cells = row.map(cellOf);
      const lines = cells.map((c, i) => wrap(c.text, size, widths[i] - 8));
      const h = Math.max(...lines.map((l) => l.length)) * lead + 6;
      if (k.y - h < MARGIN) { k.newPage(); head(); }
      if (r % 2 === 1) put(box(MARGIN, k.y - h, W, h, C.light));
      let x = MARGIN;
      lines.forEach((ls, i) => {
        const c = cells[i];
        ls.forEach((l, j) => {
          const yy = k.y - 3 - (j + 1) * lead + 3;
          put(txt(x + 4, yy, l, size, { bold: c.bold, color: c.color || (c.link ? C.head : null) }));
          if (c.link) k.linkAt(x + 4, yy, Math.min(textWidth(l, size), widths[i] - 8), size, c.link);
        });
        x += widths[i];
      });
      k.y -= h;
      put(line(MARGIN, k.y, PAGE_W - MARGIN, k.y, C.rule, 0.4));
    });
    k.y -= b.gap ?? 10;
    return k.y;
  }
  return k.y;
}
function drawMeter(put, y, m, { dark = false } = {}) {
  const v = Math.max(0, Math.min(100, Math.round(m.value)));
  const fg = dark ? '#ffffff' : C.ink;
  put(txt(MARGIN, y, `${m.label || 'Risk score'}: ${v} / 100${m.word ? ` (${m.word})` : ''}`, 14, { bold: true, color: fg }));
  y -= 26;
  const segs = [[0, 25, C.green], [25, 50, '#9ccc65'], [50, 75, C.amber], [75, 100, C.red]];
  for (const [a, z, col] of segs) put(box(MARGIN + (W * a) / 100, y, (W * (z - a)) / 100 - 2, 12, col));
  const x = MARGIN + (W * v) / 100;
  put(`q ${rgb(fg)} rg ${(x - 6).toFixed(1)} ${(y + 20).toFixed(1)} m ${(x + 6).toFixed(1)} ${(y + 20).toFixed(1)} l ${x.toFixed(1)} ${(y + 12).toFixed(1)} l f Q`);
  ['Low', 'Moderate', 'High', 'Severe'].forEach((w, i) => put(txt(MARGIN + (W * i * 25) / 100 + 2, y - 11, w, 7.5, { color: dark ? '#9fb3b9' : C.grey })));
  if (m.note) { y -= 24; for (const l of wrap(m.note, 8, W)) { put(txt(MARGIN, y, l, 8, { color: dark ? '#9fb3b9' : C.grey })); y -= 11; } return y; }
  return y - 16;
}
function drawStats(put, y, items, { dark = false } = {}) {
  const n = items.length;
  const gap = 10;
  const w = (W - gap * (n - 1)) / n;
  const h = 58;
  items.forEach((s, i) => {
    const x = MARGIN + i * (w + gap);
    put(box(x, y - h, w, h, dark ? '#13252b' : C.light));
    put(box(x, y - h, 3, h, s.color || C.cyan));
    put(txt(x + 12, y - 28, String(s.value), 22, { bold: true, color: dark ? (s.color || C.cyan) : (s.color || C.head) }));
    for (const [j, l] of wrap(s.label, 8, w - 16).entries()) put(txt(x + 12, y - 42 - j * 10, l, 8, { color: dark ? '#c7d4d8' : C.grey }));
  });
  return y - h - 6;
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
