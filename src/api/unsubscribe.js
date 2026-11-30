// /u/<token>...: the links in emails. The first request does the thing (one click, no sign-in), then the page says
// what happened and offers Undo. A token is "<subscriber id>.<MAC>" and is never stored (see src/lib/tokens.js).
//   GET or POST /u/<token>              unsubscribe from everything (POST is RFC 8058 one-click, from the mail app)
//   POST        /u/<token>/undo         undo it, for 24 hours
//   GET or POST /u/<token>/s/<service>  stop watching one service
//   GET or POST /u/<token>/discard      cancel an unused sign-in link
// Risk, stated plainly: a link scanner that opens the link unsubscribes the person. Undo and re-subscribing repair it.
import { suppress, unsuppress } from '../lib/email-address.js';
import { textResponse } from '../lib/http.js';
import { parseToken, verifyToken } from '../lib/tokens.js';
import { nowIso, plusMs } from '../lib/time.js';
import { esc } from '../emails/common.js';
import { button, page } from './pages.js';

export const UNDO_WINDOW_MS = 24 * 3600 * 1000;

async function subscriberFor(ctx, token) {
  const p = parseToken(token);
  if (!p || !(await verifyToken(ctx.env.APP_SECRET, 'unsub', token, p.id))) return null;
  return ctx.db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(p.id).first();
}

const invalid = () => page({ title: 'This link is not valid', heading: 'This link is not valid', status: 404, body: '<p>The link may have been copied wrongly. Nothing was changed.</p>' });

export async function unsubscribeAll(ctx, sub) {
  if (sub.status === 'unsubscribed' || sub.status === 'bounced' || sub.status === 'complained') return sub.status;
  const iso = nowIso(ctx);
  await ctx.db.batch([
    ctx.db.prepare("UPDATE subscribers SET prev_status = status, status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?").bind(iso, sub.id),
    ctx.db.prepare("UPDATE outbox SET status = 'cancelled', error_class = 'unsubscribed', lease_until = NULL WHERE subscriber_id = ? AND status IN ('queued', 'sending')").bind(sub.id),
  ]);
  await suppress(ctx, sub.email, sub.status === 'pending' ? 'not_me' : 'unsubscribe');
  return 'unsubscribed';
}

export async function handleUnsubscribe(ctx, request, token, rest) {
  const sub = await subscriberFor(ctx, token);
  if (!sub) return invalid();
  const post = request.method === 'POST';
  const base = `/u/${token}`;

  if (!rest) {
    await unsubscribeAll(ctx, sub);
    if (post && !/text\/html/.test(request.headers.get('accept') || '')) return textResponse('Unsubscribed.\n');
    return page({
      title: 'You are unsubscribed',
      heading: 'You are unsubscribed',
      body: `<p>We will not email this address again. Your watch list stays for 24 hours in case this was a mistake.</p>\n${button(`${base}/undo`, 'Undo: keep sending me alerts', 'Undo the unsubscribe and keep your watch list')}\n<p><a href="/" title="Back to the Sunset Watch home page" aria-label="Back to the Sunset Watch home page">Back to the home page</a></p>`,
    });
  }

  if (rest === 'undo') {
    if (!post) return page({ title: 'Undo', heading: 'Undo the unsubscribe', body: button(`${base}/undo`, 'Undo: keep sending me alerts', 'Undo the unsubscribe and keep your watch list') });
    const within = sub.status === 'unsubscribed' && sub.unsubscribed_at && Date.parse(sub.unsubscribed_at) + UNDO_WINDOW_MS > ctx.now() && ['pending', 'confirmed'].includes(sub.prev_status);
    const stillPending = sub.prev_status !== 'pending' || (sub.pending_until && sub.pending_until > nowIso(ctx));
    if (!within || !stillPending) {
      return page({ title: 'Too late to undo', heading: 'Too late to undo', body: '<p>The 24 hours to undo have passed, or there is nothing to undo. To get alerts again, choose your services on the home page and confirm by email.</p>' });
    }
    await ctx.db.prepare("UPDATE subscribers SET status = prev_status, prev_status = NULL, unsubscribed_at = NULL WHERE id = ?").bind(sub.id).run();
    await unsuppress(ctx, sub.email);
    return page({ title: 'Welcome back', heading: 'You are back on the list', body: '<p>Your watch list is as it was.</p>' });
  }

  if (rest === 'discard') {
    await ctx.db.prepare("UPDATE tokens SET used_at = ? WHERE subscriber_id = ? AND used_at IS NULL").bind(nowIso(ctx), sub.id).run();
    return page({ title: 'Sign-in link cancelled', heading: 'Sign-in link cancelled', body: '<p>Any unused sign-in or confirmation link for this address no longer works. Nothing else was changed.</p>' });
  }

  const m = /^s\/([^/]+)$/.exec(rest);
  if (m) {
    const serviceId = decodeURIComponent(m[1]);
    const svc = await ctx.db.prepare('SELECT name FROM services WHERE id = ?').bind(serviceId).first();
    await ctx.db.prepare('DELETE FROM watches WHERE subscriber_id = ? AND service_id = ?').bind(sub.id, serviceId).run();
    const name = svc ? svc.name : 'that service';
    return page({ title: 'Stopped watching', heading: `You no longer watch ${name}`, body: `<p>You will not get alerts about ${esc(name)}. Your other services are unchanged.</p>\n<p><a href="/signin" title="Sign in to change your list" aria-label="Sign in to change your list">Sign in to change your list</a></p>` });
  }
  return invalid();
}
