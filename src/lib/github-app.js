// Row 5949: the Scriptsold GitHub App, the GitHub side. Read-only on code: the App asks for contents read, metadata
// read, pull requests read and checks write, and nothing else.
// Secrets (wrangler secret, never in a file): GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY (the .pem GitHub gives, PKCS#1 or
// PKCS#8), GITHUB_APP_WEBHOOK_SECRET. Var GITHUB_APP_SLUG names the App for the install link. Until all three secrets
// exist the webhook answers 503 and the Connect page says the App is being set up.
// Nothing here logs a request, a header, a token, a file name or a line of code.
import { base64url, bytesToHex, hmacSha256, timingSafeEqual, toBytes } from './crypto.js';

export const GH_API = 'https://api.github.com';
export const GH_UA = 'scriptsold-app/0.1 (+https://scriptsold.com/github/)';
// The permissions each installation token is cut down to (a subset of what the App was granted).
export const TOKEN_PERMISSIONS = { contents: 'read', metadata: 'read', pull_requests: 'read', checks: 'write' };

export const appConfigured = (env = {}) => Boolean(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_WEBHOOK_SECRET);

// X-Hub-Signature-256: "sha256=" + HMAC-SHA256(secret, raw body), compared in constant time.
export async function verifySignature(secret, rawBody, header) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const mac = bytesToHex(await hmacSha256(secret, rawBody));
  return timingSafeEqual(`sha256=${mac}`, header.trim());
}

// ---- RS256 JWT for the App itself ----
function b64ToBytes(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
// DER length bytes.
function derLen(n) {
  if (n < 0x80) return [n];
  const b = [];
  for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
  return [0x80 | b.length, ...b];
}
function der(tag, body) { return new Uint8Array([tag, ...derLen(body.length), ...body]); }
const RSA_ALG_ID = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
// GitHub hands out "BEGIN RSA PRIVATE KEY" (PKCS#1); WebCrypto reads PKCS#8, so a PKCS#1 key is wrapped.
export function pemToPkcs8(pem) {
  const text = String(pem || '').replace(/\\n/g, '\n');
  const m = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/.exec(text);
  if (!m) throw new Error('not a private key');
  const body = b64ToBytes(m[2]);
  if (!m[1]) return body;
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const octet = der(0x04, body);
  return der(0x30, new Uint8Array([...version, ...RSA_ALG_ID, ...octet]));
}
export async function appJwt(appId, pem, nowSec = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const enc = (o) => base64url(toBytes(JSON.stringify(o)));
  // iat 60 s in the past for clock drift; GitHub allows at most 10 minutes.
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iat: nowSec - 60, exp: nowSec + 540, iss: String(appId) })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, toBytes(unsigned)));
  return `${unsigned}.${base64url(sig)}`;
}

// ---- the GitHub API, counted ----
// A Worker on the free plan may make 50 outside requests per run; one run of the App stays under `max`.
export function githubClient(ctx, { max = 45 } = {}) {
  let used = 0;
  const client = {
    get used() { return used; },
    left: () => max - used,
    async call(method, path, { token, body, accept = 'application/vnd.github+json', raw = false } = {}) {
      if (used >= max) return { status: 0, data: null, over: true };
      used += 1;
      try {
        const r = await ctx.fetch(path.startsWith('https://') ? path : `${GH_API}${path}`, {
          method,
          headers: { accept, 'user-agent': GH_UA, 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(10000),
        });
        if (raw) return { status: r.status, text: r.ok ? await r.text() : null };
        const text = await r.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        return { status: r.status, data };
      } catch {
        return { status: 0, data: null };
      }
    },
    // A fetch for other lookups (package registries, endoflife.date) that counts against the same budget.
    fetch: async (url, init) => {
      if (used >= max) throw new Error('request budget used up');
      used += 1;
      return ctx.fetch(url, init);
    },
  };
  return client;
}

// An installation token cut down to TOKEN_PERMISSIONS. null when GitHub says no.
export async function installationToken(ctx, gh, installationId) {
  const jwt = await appJwt(ctx.env.GITHUB_APP_ID, ctx.env.GITHUB_APP_PRIVATE_KEY, Math.floor(ctx.now() / 1000));
  const r = await gh.call('POST', `/app/installations/${Number(installationId)}/access_tokens`, { token: jwt, body: { permissions: TOKEN_PERMISSIONS } });
  return r.status === 201 && r.data && r.data.token ? r.data.token : null;
}
