// Row 5919: the emails for Scriptsold accounts. The sign-in and confirmation emails for the Projects page (same tokens
// and rules as Sunset Watch's, with links back to scriptsold.com/projects/), and the watch digest: what changed in the
// projects a person watches, at most one email a week.
import { footerBlocks, oneLine, render, url } from './common.js';

const WORDS = { ended: 'ended', scheduled: 'scheduled to end', moved: 'moved', deprecated: 'deprecated', vulnerable: 'has known vulnerabilities', behind: 'behind its latest major', ok: 'fine', unknown: 'not checked' };

export function projectsSigninEmail({ origin, footerOrigin, signinUrl, discardUrl }) {
  const blocks = [
    { h: 'Your Scriptsold sign-in link' },
    { p: ['To sign in to your projects, open ', { href: signinUrl, label: 'this link' }, ' and press the button. It works once and expires in 15 minutes.'] },
    { p: 'There is no password. If you did not ask for this email, you can ignore it.' },
    ...footerBlocks({ origin: footerOrigin, why: `You are getting this because someone asked to sign in with this address at ${new URL(origin).host}.`, notMe: ['This was not me: ', { href: discardUrl, label: 'cancel this sign-in link' }, '.'] }),
  ];
  const { text, html } = render({ title: 'Your Scriptsold sign-in link', blocks });
  return { subject: oneLine('Your Scriptsold sign-in link'), text, html };
}

export function projectsConfirmEmail({ origin, footerOrigin, confirmUrl, notMeUrl }) {
  const blocks = [
    { h: 'Confirm your email for Scriptsold' },
    { p: 'Someone, hopefully you, asked for a Scriptsold account with this address, to save projects and be told when something in them changes.' },
    { p: ['Nothing is saved or sent until you confirm. ', { href: confirmUrl, label: 'Confirm my email' }, ' (the link opens a page with one button; it works once and expires in 48 hours).'] },
    ...footerBlocks({ origin: footerOrigin, why: `You are getting this because this address was entered on a form at ${new URL(origin).host}.`, notMe: ['This was not me: ', { href: notMeUrl, label: 'do not email this address again' }, '.'] }),
  ];
  const { text, html } = render({ title: 'Confirm your email for Scriptsold', blocks });
  return { subject: oneLine('Confirm your email for Scriptsold'), text, html };
}

export function changeLine(c) {
  const date = c.date ? ` (${c.date})` : '';
  if (c.type === 'new') return `${c.what}: now ${WORDS[c.to] || c.to}${date}.`;
  if (c.type === 'status') return `${c.what}: was ${WORDS[c.from] || c.from}, now ${WORDS[c.to] || c.to}${date}.`;
  if (c.type === 'date') return `${c.what}: the date changed from ${c.from_date || 'none'} to ${c.date || 'none'}.`;
  if (c.type === 'gone') return `${c.what}: no longer found (was ${WORDS[c.from] || c.from}).`;
  return c.what;
}

// groups: [{ project: { id, name }, changes: [...] }]
export function projectDigestEmail({ origin, footerOrigin, groups, unsubUrl }) {
  const n = groups.reduce((k, g) => k + g.changes.length, 0);
  const subject = groups.length === 1 ? oneLine(`Scriptsold: ${n} change${n === 1 ? '' : 's'} in ${groups[0].project.name}`).slice(0, 150) : `Scriptsold: ${n} changes in ${groups.length} projects you watch`;
  const blocks = [{ p: `Something changed in ${groups.length === 1 ? 'a project' : 'projects'} you watch on Scriptsold.` }];
  for (const g of groups) {
    blocks.push({ h: g.project.name });
    blocks.push({ ul: g.changes.slice(0, 30).map((c) => (c.url ? [changeLine(c), ' ', { href: c.url, label: 'Source' }] : [changeLine(c)])) });
    if (g.changes.length > 30) blocks.push({ small: `And ${g.changes.length - 30} more on the Projects page.` });
  }
  blocks.push({ p: [{ href: url(origin, '/projects/'), label: 'Open your projects' }, ' to see everything, scan again or turn Watch off.'] });
  blocks.push(...footerBlocks({ origin: footerOrigin, why: 'You are getting this because you turned on Watch for a project at scriptsold.com. At most one of these emails is sent a week.', unsubUrl }));
  const { text, html } = render({ title: subject, blocks });
  return { subject, text, html };
}
