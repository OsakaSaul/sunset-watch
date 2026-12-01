// The sign-in email. The link carries the token in the URL fragment, so a mail scanner that opens it cannot
// use it up: the page it opens shows one button, and only that button uses the token.
import { footerBlocks, oneLine, render, url } from './common.js';

export function signinEmail({ origin, signinUrl, discardUrl }) {
  const blocks = [
    { h: 'Your Sunset Watch sign-in link' },
    { p: ['To sign in, open ', { href: signinUrl, label: 'this link' }, ' and press the button. It works once and expires in 15 minutes.'] },
    { p: 'There is no password. If you did not ask for this email, you can ignore it.' },
    ...footerBlocks({
      origin,
      why: 'You are getting this because someone asked to sign in with this address at watch.scriptsold.com.',
      notMe: ['This was not me: ', { href: discardUrl, label: 'cancel this sign-in link' }, '.'],
    }),
  ];
  const { text, html } = render({ title: 'Your Sunset Watch sign-in link', blocks });
  return { subject: oneLine('Your Sunset Watch sign-in link'), text, html };
}

// The link opens the list page, which shows one Sign in button (the token is in the fragment, never sent to a server).
export const signinLink = (origin, token) => `${url(origin, '/manage')}#signin=${token}`;
