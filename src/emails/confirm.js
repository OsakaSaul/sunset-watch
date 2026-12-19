// The confirmation email (double opt-in). It lists what was chosen, with each service's current status and its
// dated source, so the person knows before confirming. Nothing is watched until the link is used.
import { daysLeft } from '../lib/registry.js';
import { footerBlocks, oneLine, render, statusPhrase, url } from './common.js';

export function confirmEmail({ origin, today, services, confirmUrl, notMeUrl }) {
  if (!services.length) return confirmEmailNoList({ origin, confirmUrl, notMeUrl });
  const list = services.map((s) => {
    const parts = [`${s.name}: ${statusPhrase(s)}. `, { href: s.source_url, label: 'Notice' }, ` (read ${s.source_read_on}).`];
    if (s.status === 'scheduled' && s.date >= today) parts.push(` ${daysLeft(s.date, today)} days left, counted in UTC.`);
    return parts;
  });
  const blocks = [
    { h: 'Confirm your Scriptsold watch list' },
    { p: `Someone, hopefully you, asked Scriptsold to tell this address when ${services.length === 1 ? 'this service' : 'any of these services'} announces a shutdown or a change of date.` },
    { ul: list },
    { p: ['Nothing is watched until you confirm. ', { href: confirmUrl, label: 'Confirm my list' }, ' (the link opens a page with one button; it works once and expires in 48 hours).'] },
    ...footerBlocks({
      origin,
      why: 'You are getting this because this address was entered on a form at watch.scriptsold.com.',
      notMe: ['This was not me: ', { href: notMeUrl, label: 'do not email this address again' }, '.'],
    }),
  ];
  const { text, html } = render({ title: 'Confirm your Scriptsold watch list', blocks });
  return { subject: oneLine('Confirm your Scriptsold watch list'), text, html };
}

// Signing up from the header sends only the address; the services are chosen on the list page after confirming.
function confirmEmailNoList({ origin, confirmUrl, notMeUrl }) {
  const blocks = [
    { h: 'Confirm your email for Scriptsold' },
    { p: 'Someone, hopefully you, asked Scriptsold to send API shutdown alerts to this address.' },
    { p: ['Nothing is sent until you confirm. ', { href: confirmUrl, label: 'Confirm my email' }, ' (the link opens a page with one button; it works once and expires in 48 hours). After that you choose which services to watch.'] },
    ...footerBlocks({
      origin,
      why: 'You are getting this because this address was entered on a form at watch.scriptsold.com.',
      notMe: ['This was not me: ', { href: notMeUrl, label: 'do not email this address again' }, '.'],
    }),
  ];
  const { text, html } = render({ title: 'Confirm your email for Scriptsold', blocks });
  return { subject: oneLine('Confirm your email for Scriptsold'), text, html };
}
export const confirmLinks = (origin, token) => ({ confirmUrl: `${url(origin, '/confirm')}#${token}` });
