// Responses, request parsing and cookies. Every dynamic response is no-store (a project rule). Nothing here logs.
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const COMMON = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...COMMON, ...extra } });
}

export function htmlResponse(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, ...COMMON, ...extra } });
}

export function textResponse(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...COMMON, ...extra } });
}

export const apiError = (status, error, extra = {}) => json({ error }, status, extra);

// The request is from this site's own pages: the Origin header, which browsers send on every POST and DELETE,
// equals the origin the request was made to. With SameSite=Lax cookies this is the whole CSRF defence.
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}

// Reads a JSON body of at most `limit` characters. Returns { value } or { response } to send back.
export async function readJson(request, limit = 10000) {
  const type = request.headers.get('content-type') || '';
  if (!/^application\/json\b/i.test(type)) return { response: apiError(415, 'Send the request as JSON.') };
  const len = Number(request.headers.get('content-length') || 0);
  if (len > limit) return { response: apiError(413, 'That request is too large.') };
  const text = await request.text();
  if (text.length > limit) return { response: apiError(413, 'That request is too large.') };
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return { response: apiError(400, 'The request body must be a JSON object.') };
    return { value };
  } catch {
    return { response: apiError(400, 'The request body is not valid JSON.') };
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export const SESSION_COOKIE = '__Host-sw';
export const SESSION_SECONDS = 30 * 24 * 3600;
export const sessionCookie = (value) => `${SESSION_COOKIE}=${value}; Max-Age=${SESSION_SECONDS}; Path=/; Secure; HttpOnly; SameSite=Lax`;
export const clearSessionCookie = () => `${SESSION_COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`;
// Row 5919: on scriptsold.com the Worker serves only some paths (the rest is the Scriptsold app), so the session cookie
// there is limited to /projects (the Projects page and its API, which the Scan page also calls). Host-only, like __Host-.
export const PROJECTS_COOKIE = '__Secure-sp';
export const PROJECTS_HOST = 'scriptsold.com';
const onProjectsHost = (request) => new URL(request.url).host === PROJECTS_HOST;
export const sessionCookieFor = (request, value) => (onProjectsHost(request) ? `${PROJECTS_COOKIE}=${value}; Max-Age=${SESSION_SECONDS}; Path=/projects; Secure; HttpOnly; SameSite=Lax` : sessionCookie(value));
export const clearSessionCookieFor = (request) => (onProjectsHost(request) ? `${PROJECTS_COOKIE}=; Max-Age=0; Path=/projects; Secure; HttpOnly; SameSite=Lax` : clearSessionCookie());
// The session value of this request, from either cookie.
export function sessionValue(request) {
  const c = parseCookies(request.headers.get('cookie'));
  return c[SESSION_COOKIE] || c[PROJECTS_COOKIE] || null;
}
