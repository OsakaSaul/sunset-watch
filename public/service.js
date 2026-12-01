// A service page: fills in the date and result of the last monthly source check.
import { boot, loadJson } from './lib/api.js';
import { initHeader } from './lib/header.js';
export const WORDS = {
  unchanged: 'the page is unchanged',
  changed: 'the page changed',
  moved: 'the page moved',
  dead: 'the page was not found',
  blocked: 'the site refused the check',
  unreachable: 'the site did not answer',
  skipped: 'skipped this time',
};
export function init(doc, win) {
  initHeader(doc, win);
  const el = doc.getElementById('recheck');
  if (!el) return;
  (async () => {
    try {
      const data = await loadJson(win, '/api/rechecks');
      const c = data.checks && data.checks[el.getAttribute('data-id')];
      if (c) el.textContent = `Source re-checked ${String(c.checked_at).slice(0, 10)}: ${WORDS[c.result] || c.result}.`;
    } catch { /* the sentence stays as it was */ }
  })();
}
boot(init);
