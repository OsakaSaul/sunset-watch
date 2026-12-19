// Shared by every email. An email is a list of blocks; render() turns the same blocks into the plain-text part
// and the HTML part, so the two always say the same thing and carry the same links.
//   { h: 'Heading' }   { p: parts }   { ul: [parts, ...] }   { quote: 'text' }   { small: parts }
// A part is a string, or { href, label } for a link. HTML escapes every string. No remote images.
export const POSTAL_ADDRESS = 'Naka-ku Hatta Kita-cho 10-31-16-410, Sakai City, Osaka 599-8262, JAPAN';
export const DISCLAIMER = 'Not affiliated with, endorsed by or sponsored by the services named here.';
export const FOXAPIS_KEY_URL = 'https://foxapis.com/signup?from=scriptsold';

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const oneLine = (s) => String(s).replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
export const url = (origin, path) => `${origin.replace(/\/$/, '')}${path}`;

const asParts = (p) => (Array.isArray(p) ? p : [p]);
const partText = (p) => (typeof p === 'string' ? p : p.label === p.href ? p.href : `${p.label} (${p.href})`);
const partHtml = (p) => (typeof p === 'string' ? esc(p) : `<a href="${esc(p.href)}" style="color:#5a2fb0;text-decoration:underline">${esc(p.label)}</a>`);
const joinText = (p) => asParts(p).map(partText).join('');
const joinHtml = (p) => asParts(p).map(partHtml).join('');

export function render({ title, blocks }) {
  const text = [];
  const html = [];
  for (const b of blocks) {
    if (b.h !== undefined) {
      text.push('', String(b.h), '='.repeat(Math.min(String(b.h).length, 60)));
      html.push(`<h2 style="margin:24px 0 8px;font-size:18px;color:#1d1230">${esc(b.h)}</h2>`);
    } else if (b.p !== undefined) {
      text.push('', joinText(b.p));
      html.push(`<p style="margin:0 0 12px">${joinHtml(b.p)}</p>`);
    } else if (b.ul !== undefined) {
      text.push('');
      for (const li of b.ul) text.push(`- ${joinText(li)}`);
      html.push(`<ul style="margin:0 0 12px;padding-left:20px">${b.ul.map((li) => `<li style="margin:0 0 6px">${joinHtml(li)}</li>`).join('')}</ul>`);
    } else if (b.quote !== undefined) {
      text.push('', `> ${b.quote}`);
      html.push(`<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:4px solid #5a2fb0;background:#f1ebfa;color:#1d1230">${esc(b.quote)}</blockquote>`);
    } else if (b.small !== undefined) {
      text.push('', joinText(b.small));
      html.push(`<p style="margin:0 0 8px;font-size:13px;color:#4a3d63">${joinHtml(b.small)}</p>`);
    }
  }
  return {
    text: `${text.join('\n').trim()}\n`,
    html: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head>\n<body style="margin:0;padding:16px;background:#faf7ff;color:#1d1230;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5"><div style="max-width:600px;margin:0 auto;background:#ffffff;padding:20px;border:1px solid #c9bce3">\n${html.join('\n')}\n</div></body></html>\n`,
  };
}

// The footer of every email: who sent it, why, the way out, privacy, the disclaimer and the postal address.
export function footerBlocks({ origin, why, unsubUrl, notMe }) {
  const blocks = [{ h: 'About this email' }, { small: why }];
  if (unsubUrl) blocks.push({ small: [{ href: unsubUrl, label: 'Unsubscribe from everything' }, ' (one click, no sign-in).'] });
  if (notMe) blocks.push({ small: notMe });
  blocks.push(
    { small: ['Privacy: ', { href: url(origin, '/privacy'), label: url(origin, '/privacy') }] },
    { small: DISCLAIMER },
    { small: `Scriptsold (Sunset Watch alerts), hello@scriptsold.com. ${POSTAL_ADDRESS}` },
  );
  return blocks;
}

export function statusPhrase(s) {
  if (s.status === 'ended') return `ended ${s.date}`;
  if (s.status === 'scheduled') return `scheduled, ends ${s.date}`;
  return 'moved, no end date published';
}
