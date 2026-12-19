// Mail to the maintainer: the re-check digest, failures, a reached send cap. lines are strings or { href, label } parts.
import { oneLine, render } from './common.js';

export function maintainerEmail({ subject, intro, lines }) {
  const blocks = [{ h: subject }];
  if (intro) blocks.push({ p: intro });
  blocks.push({ ul: lines.map((l) => (Array.isArray(l) ? l : [l])) });
  blocks.push({ small: 'Sent by Scriptsold (Sunset Watch) to its maintainer. Nothing here was sent to subscribers.' });
  const { text, html } = render({ title: subject, blocks });
  return { subject: oneLine(`Scriptsold: ${subject}`).slice(0, 150), text, html };
}
