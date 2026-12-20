// Row 5958: one-click creation of the Scriptsold GitHub App with GitHub's App manifest flow.
// scriptsold.com/github/setup shows one button. It posts the App's settings (the manifest) to GitHub; Saul confirms on
// GitHub; GitHub sends him back to /github/setup/done?code=..., and this Worker exchanges the code (POST
// /app-manifests/{code}/conversions, no key needed, the code works once and for one hour) for the new App's id, slug,
// private key and webhook secret.
// Where they go: the github_app table in D1, the key and the webhook secret sealed with AES-GCM under a key derived from
// the Worker's existing APP_SECRET. Not Worker secrets: writing those from the Worker would need a Cloudflare API token
// that can edit Workers kept inside this public Worker, a bigger risk than the App key itself.
// Who can set it up: nobody needs a password. GitHub's answer names the App's owner, and only an App owned by
// GITHUB_APP_OWNER (default OsakaSaul) is accepted, so a stranger who runs the same page makes an App on their own
// account and is refused here. It works once: after the first App is stored (or when the App's Worker secrets exist)
// the setup page says it is done and the exchange refuses.
// Nothing here logs or returns a key, a secret or the code.
import { base64url, toBytes } from './crypto.js';
import { appConfigured, GH_API, GH_UA } from './github-app.js';
import { htmlResponse } from './http.js';

export const SETUP_ORIGIN = 'https://scriptsold.com';
export const DEFAULT_OWNER = 'OsakaSaul';
export function manifest(origin = SETUP_ORIGIN) {
  return {
    name: 'Scriptsold',
    url: origin,
    description: 'A check on every push and pull request: calls to APIs that shut down, runtimes past end of life and deprecated packages, on the line where they are. Files are read in memory and not stored. Fix-it, only where you turn it on: one pull request with the fix, never merged by Scriptsold.',
    hook_attributes: { url: `${origin}/github/webhook`, active: true },
    redirect_url: `${origin}/github/setup/done`,
    setup_url: `${origin}/github/`,
    setup_on_update: true,
    public: true,
    // Row 6045: one App for the check and Fix-it (contents and pull requests write, actions read, check_suite).
    default_permissions: { contents: 'write', metadata: 'read', pull_requests: 'write', checks: 'write', actions: 'read' },
    default_events: ['push', 'pull_request', 'check_suite'],
  };
}

// ---- sealing ----
function b64urlToBytes(s) {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i += 1) out[i] = b.charCodeAt(i);
  return out;
}
async function sealKey(appSecret) {
  if (!appSecret) throw new Error('no APP_SECRET');
  const base = await crypto.subtle.importKey('raw', toBytes(appSecret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: toBytes('scriptsold-github-app'), info: toBytes('seal-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(appSecret, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(appSecret), toBytes(JSON.stringify(obj))));
  return `v1.${base64url(iv)}.${base64url(ct)}`;
}
export async function unseal(appSecret, sealed) {
  const [v, iv, ct] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !ct) throw new Error('bad seal');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlToBytes(iv) }, await sealKey(appSecret), b64urlToBytes(ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---- reading the stored App ----
let cached = null; // the unsealed App of this isolate (it never changes once stored)
export function forgetCachedApp() { cached = null; }
async function storedRow(ctx) {
  try { return await ctx.db.prepare('SELECT app_id, slug, owner, sealed FROM github_app WHERE id = 1').first(); } catch { return null; }
}
// ctx.env with the App's settings filled in from D1 when the Worker secrets are not set. Secrets win when present.
export async function githubEnv(ctx) {
  if (appConfigured(ctx.env)) return ctx.env;
  if (!cached) {
    const row = await storedRow(ctx);
    if (!row) return ctx.env;
    try {
      const s = await unseal(ctx.env.APP_SECRET, row.sealed);
      cached = { GITHUB_APP_ID: String(row.app_id), GITHUB_APP_SLUG: String(row.slug), GITHUB_APP_PRIVATE_KEY: s.pem, GITHUB_APP_WEBHOOK_SECRET: s.webhook_secret };
    } catch { return ctx.env; }
  }
  return { ...ctx.env, ...cached };
}
// Row 6045: Fix-it runs on this same App. While Fix-it is turned on (FIXIT_ENABLED=1) and no separate FIXIT_APP_* secrets
// exist, its settings are the App's own: id, key, webhook secret and slug. FIXIT_SAME_APP=1 tells the main webhook to hand
// Fix-it's events (push, pull_request closed, check_suite) to Fix-it as well. Off, nothing is read.
export async function fixitEnv(ctx) {
  const e = ctx.env;
  if (e.FIXIT_ENABLED !== '1') return e;
  if (e.FIXIT_APP_ID && e.FIXIT_APP_PRIVATE_KEY && e.FIXIT_APP_WEBHOOK_SECRET && e.FIXIT_APP_SLUG) return e;
  const g = await githubEnv(ctx);
  if (!appConfigured(g) || !g.GITHUB_APP_SLUG) return e;
  return { ...g, FIXIT_APP_ID: g.GITHUB_APP_ID, FIXIT_APP_PRIVATE_KEY: g.GITHUB_APP_PRIVATE_KEY, FIXIT_APP_WEBHOOK_SECRET: g.GITHUB_APP_WEBHOOK_SECRET, FIXIT_APP_SLUG: g.GITHUB_APP_SLUG, FIXIT_SAME_APP: '1' };
}
async function alreadySetUp(ctx) { return appConfigured(ctx.env) || Boolean(await storedRow(ctx)); }

// ---- pages ----
const SETUP_CSP = "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'";
const HEADERS = { 'content-security-policy': SETUP_CSP, 'x-robots-tag': 'noindex', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function page(title, body, status = 200) {
  return htmlResponse(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - Scriptsold</title><meta name="robots" content="noindex"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/github/github.css"></head>
<body><main class="gh">
<p><a href="/github/" title="The Connect GitHub page">Connect GitHub</a></p>
${body}
</main></body></html>`, status, HEADERS);
}

export async function setupPage(ctx, request) {
  if (await alreadySetUp(ctx)) {
    return page('GitHub App ready', '<h1>The Scriptsold GitHub App is set up</h1><p>This page is turned off: the App exists. Install it from the <a href="/github/" title="The Connect GitHub page, with the install button">Connect GitHub page</a>.</p>');
  }
  const owner = String(ctx.env.GITHUB_APP_OWNER || DEFAULT_OWNER);
  return page('Create the GitHub App', `<h1>Create the Scriptsold GitHub App</h1>
<p>One step. The button sends the App's settings to GitHub: name Scriptsold, access to code, repository details and pull requests (the check only reads; Fix-it writes its own branch and pull request where an owner turns it on), check results and Actions runs; events Push, Pull request and Check suite.</p>
<p>On GitHub, signed in as ${esc(owner)}, press "Create GitHub App for ${esc(owner)}". GitHub then brings you back here and the App's keys are stored by the site itself. Nobody copies or sees a key.</p>
<form method="post" action="https://github.com/settings/apps/new">
<input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest()))}">
<button class="btn" type="submit" title="Opens GitHub with the App's settings filled in; nothing is created until you confirm there">Create GitHub App</button>
</form>
<p class="small">Only an App owned by ${esc(owner)} is accepted. This page turns itself off once the App exists.</p>`);
}

// GitHub's redirect: /github/setup/done?code=...
export async function setupDone(ctx, request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code') || '';
  const fail = (msg, status = 400) => page('GitHub App not set up', `<h1>The App was not set up</h1><p>${esc(msg)}</p><p><a href="/github/setup" title="Back to the setup page">Back to setup</a></p>`, status);
  if (await alreadySetUp(ctx)) return fail('The Scriptsold GitHub App is already set up; this link works only once.', 409);
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(code)) return fail('GitHub did not send a setup code.');
  if (!ctx.env.APP_SECRET) return fail('The site is missing its own secret, so it cannot store the App safely.', 503);
  let r;
  try {
    r = await ctx.fetch(`${GH_API}/app-manifests/${encodeURIComponent(code)}/conversions`, { method: 'POST', headers: { accept: 'application/vnd.github+json', 'user-agent': GH_UA, 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(10000) });
  } catch { return fail('GitHub did not answer. Open the setup page and press the button again.', 502); }
  if (r.status !== 201) return fail('GitHub refused the setup code (it works once and for one hour). Open the setup page and press the button again.', 502);
  let app;
  try { app = await r.json(); } catch { return fail('GitHub sent an answer we could not read.', 502); }
  const owner = String(ctx.env.GITHUB_APP_OWNER || DEFAULT_OWNER);
  if (!app || !app.owner || String(app.owner.login).toLowerCase() !== owner.toLowerCase()) {
    return fail(`Only an App owned by ${owner} can be used here. The App GitHub made is on another account; delete it there in GitHub settings if you do not want it.`, 403);
  }
  if (!app.id || !/^[a-z0-9-]{1,60}$/.test(String(app.slug || '')) || !/PRIVATE KEY-----/.test(String(app.pem || '')) || !app.webhook_secret) {
    return fail('GitHub left out part of the App (its id, name, key or webhook secret). Nothing was stored.', 502);
  }
  const sealed = await seal(ctx.env.APP_SECRET, { pem: String(app.pem), webhook_secret: String(app.webhook_secret) });
  const ins = await ctx.db.prepare('INSERT OR IGNORE INTO github_app (id, app_id, slug, owner, sealed, created_at) VALUES (1, ?, ?, ?, ?, ?)')
    .bind(String(app.id), String(app.slug), String(app.owner.login), sealed, new Date(ctx.now()).toISOString()).run();
  if (!ins.meta || !ins.meta.changes) return fail('The Scriptsold GitHub App is already set up; this link works only once.', 409);
  forgetCachedApp();
  return new Response(null, { status: 303, headers: { location: '/github/?created=1', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
