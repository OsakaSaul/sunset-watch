// Row 6617: a new account keeps where it came from (referrer host, utm tags, first page); nothing is stored in the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { signupSource } from '../src/api/links.js';
import { cameFrom } from '../public/scan/lib/came-from.js';
import { makeTestCtx, req } from './helpers/ctx.js';

const SRC = { ref: 'saashub.com', utm_source: 'saashub', utm_medium: 'directory', utm_campaign: 'listing', landing: '/doomsday' };
const COLS = 'SELECT signup_referrer AS r, signup_utm_source AS s, signup_utm_medium AS m, signup_utm_campaign AS c, signup_landing AS l FROM subscribers WHERE email = ?';

test('sign-in with a new address keeps the source on the new row', async () => {
  const t = await makeTestCtx();
  const res = await handle(t.ctx, req('/api/signin', { body: { email: 'new@example.com', source: SRC } }));
  assert.equal(res.status, 202);
  assert.deepEqual(t.db.row(COLS, 'new@example.com'), { r: 'saashub.com', s: 'saashub', m: 'directory', c: 'listing', l: '/doomsday' });
});

test('sign-up through /api/subscribe keeps it too, and the projects sign-in path as well', async () => {
  const t = await makeTestCtx();
  await handle(t.ctx, req('/api/subscribe', { body: { email: 'a@example.com', services: [], source: { ref: 'alternativeto.net' } } }));
  assert.equal(t.db.row(COLS, 'a@example.com').r, 'alternativeto.net');
  await handle(t.ctx, req('/projects/api/signin', { body: { email: 'b@example.com', source: { utm_source: 'fazier' } } }));
  assert.equal(t.db.row(COLS, 'b@example.com').s, 'fazier');
});

test('an existing row is never rewritten, and no source leaves the columns empty', async () => {
  const t = await makeTestCtx();
  await handle(t.ctx, req('/api/signin', { body: { email: 'x@example.com', source: SRC } }));
  await handle(t.ctx, req('/api/signin', { body: { email: 'x@example.com', source: { ref: 'g2.com' } } }));
  assert.equal(t.db.row(COLS, 'x@example.com').r, 'saashub.com');
  await handle(t.ctx, req('/api/signin', { body: { email: 'y@example.com' } }));
  assert.deepEqual(t.db.row(COLS, 'y@example.com'), { r: null, s: null, m: null, c: null, l: null });
});

test('signupSource keeps only host names, plain tags and a plain path', () => {
  assert.equal(signupSource(null), null);
  assert.equal(signupSource('saashub.com'), null);
  assert.equal(signupSource({ ref: 'https://evil.com/x?y' }), null);
  assert.deepEqual(signupSource({ ref: 'G2.com', utm_source: '<b>', landing: '/a b' }), { referrer: 'g2.com', utm_source: null, utm_medium: null, utm_campaign: null, landing: null });
});

const win = (href, referrer = '') => { const u = new URL(href); return { location: { search: u.search, pathname: u.pathname, href }, document: { referrer } }; };
test('cameFrom: referrer host, utm tags, carried ss_ref/ss_land, own hosts ignored', () => {
  assert.deepEqual(cameFrom(win('https://scriptsold.com/doomsday', 'https://www.saashub.com/scriptsold')), { ref: 'saashub.com', landing: '/doomsday' });
  assert.deepEqual(cameFrom(win('https://scriptsold.com/?utm_source=Fazier&utm_medium=directory')), { utm_source: 'fazier', utm_medium: 'directory', landing: '/' });
  assert.deepEqual(cameFrom(win('https://scriptsold.com/signin?ss_ref=alternativeto.net&ss_land=/prescience', 'https://scriptsold.com/prescience')), { ref: 'alternativeto.net', landing: '/prescience' });
  assert.deepEqual(cameFrom(win('https://watch.scriptsold.com/projects/', 'https://scriptsold.com/')), {});
});
