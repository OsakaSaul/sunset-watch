// The only place the site's scripts call fetch. Every request is to this site's own /api/ addresses (or the one static
// /registry.json), and the caller passes only the small values it names. Nothing here reads the paste box.
export async function callApi(win, method, path, body) {
  const init = { method, headers: { accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await win.fetch(path, init);
  } catch {
    return { ok: false, status: 0, error: 'The site could not be reached. Check your connection and try again.' };
  }
  let data = {};
  try { data = await res.json(); } catch { /* an empty or non-JSON answer */ }
  return { ok: res.ok, status: res.status, data, error: res.ok ? null : data.error || 'Something went wrong. Try again in a minute.' };
}
export async function loadJson(win, path) {
  const res = await win.fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('load failed');
  return res.json();
}
// Shows a message next to a field and announces it (the element has role="alert").
export function showError(el, message) {
  el.textContent = message;
  el.hidden = false;
}
export function clearError(el) {
  el.textContent = '';
  el.hidden = true;
}
// Runs init when loaded by a browser page; tests import the module and call init with a fake page.
export function boot(init) {
  if (typeof window !== 'undefined' && window.document) init(window.document, window);
}
