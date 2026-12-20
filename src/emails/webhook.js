// Row 6006: the email that says a webhook was paused after 5 failed deliveries in a row. Only the host is named: the
// full address can hold a secret (Slack's does) and is not copied into the outbox.
import { footerBlocks, render, url } from './common.js';

export function webhookPausedEmail({ origin, host, failures, error, unsubUrl }) {
  const subject = `Scriptsold: your webhook to ${host} is paused`;
  const blocks = [
    { p: `The last ${failures} alerts we tried to POST to your webhook at ${host} did not go through, so it is paused. The emails still come as before.` },
    { p: `Last error: ${error || 'unknown'}.` },
    { p: ['To turn it back on, check the address and save it again on ', { href: url(origin, '/manage'), label: url(origin, '/manage') }, '. The Send a test button there shows whether it works. Saving it again also makes a new signing secret.'] },
    ...footerBlocks({ origin, why: 'You are getting this because you added a webhook to your Scriptsold alerts.', unsubUrl }),
  ];
  const { text, html } = render({ title: subject, blocks });
  return { subject, text, html };
}
