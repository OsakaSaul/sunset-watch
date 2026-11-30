// A sign-up that arrives before the cron has copied the service list into the database must not lose its confirm mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx, req, seedServices } from './helpers/ctx.js';
import { handle } from '../src/worker.js';
import { MAX_ATTEMPTS } from '../src/lib/outbox.js';
import { drainOutbox } from '../src/jobs/outbox.js';

const signUp = (t) => handle(t.ctx, req('/api/subscribe', { body: { email: 'early@example.com', services: [t.ctx.registry.apis[0].id] } }));

test('a confirm mail asked for before the first sync waits, then goes', async () => {
  const t = await makeTestCtx({ seed: false });
  const ctx = t.ctx;
  assert.equal((await signUp(t)).status, 202);
  await t.flush();
  const read = () => ctx.db.prepare('SELECT status, error_class, attempts FROM outbox').first();
  let row = await read();
  assert.equal(row.status, 'queued');
  assert.equal(row.error_class, 'transient');
  assert.ok(row.attempts < MAX_ATTEMPTS);
  await seedServices(ctx);
  await ctx.db.prepare("UPDATE outbox SET next_attempt_at = '2000-01-01T00:00:00.000Z'").run();
  await drainOutbox(ctx);
  row = await read();
  assert.equal(row.status, 'accepted');
});
