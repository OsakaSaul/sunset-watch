// Row 7768: the owner's numbers page counts real people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { createSession } from '../src/lib/session.js';
import { isOurs, isOwner } from '../src/lib/ours.js';
import { addSubscriber, makeTestCtx, req } from './helpers/ctx.js';

test('isOurs: our domains, test domains and the test address forms, and nobody else', () => {
  for (const e of ['hello+r6177test@scriptsold.com', 'x@mail.mentionfox.com', 'a@b.invalid', 'a@example.com', 'delivered@resend.dev', 'cctest-account@other.com', 'Osaka.Saul+walk-r1@gmail.com', 'osakasaul@googlemail.com']) assert.equal(isOurs(e), true, e);
  for (const e of ['saul@gmail.com', 'osaka@gmail.com', 'test@company.com', 'me@notscriptsold.com', 'osakasaul@company.com', 'contest@gmail.com', '', null]) assert.equal(isOurs(e), false, String(e));
  assert.equal(isOwner('hello@scriptsold.com'), false);
});

const open = async (t, id, path = '/numbers') => handle(t.ctx, req(path, { method: 'GET', origin: null, cookie: id ? `__Host-sw=${await createSession(t.ctx, id)}` : undefined }));

test('the numbers: real people only, ours only behind the link, nothing for anybody else', async () => {
  const t = await makeTestCtx();
  const old = await addSubscriber(t, 'old@company.com');
  await t.db.prepare('UPDATE subscribers SET confirmed_at = ? WHERE id = ?').bind(new Date(t.ctx.now() - 20 * 86400e3).toISOString(), old).run();
  await addSubscriber(t, 'new<b>@company.com');
  await addSubscriber(t, 'hello+r6177test@scriptsold.com');
  await addSubscriber(t, 'waiting@company.com', { status: 'pending' });
  const owner = await addSubscriber(t, 'osaka.saul@gmail.com');
  const res = await open(t, owner);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.match(html, /Real sign-ups: 2 in all, 1 in the last 7 days, 2 in the last 30 days/);
  assert.match(html, /Show ours too \(2\)/);
  assert.ok(!html.includes('r6177test') && !html.includes('waiting@') && !html.includes('new<b>'));
  const all = await (await open(t, owner, '/numbers?ours=1')).text();
  assert.match(all, /Real sign-ups: 2 in all/);
  assert.ok(all.indexOf('old@company.com') < all.indexOf('r6177test'), 'real people stand first');
  assert.match(all, /\(ours\)/);
  for (const id of [old, null]) { const r = await open(t, id); assert.equal(r.status, 404); assert.ok(!(await r.text()).includes('@')); }
});
