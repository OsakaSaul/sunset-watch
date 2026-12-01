// A shutdown page: says how many days are left, or that the date has passed. It reads the date from the page itself and
// makes no request. The sentences are here, not in the page, so that no page carries the same sentence as another.
import { boot } from './lib/api.js';
import { initHeader } from './lib/header.js';
export function daysBetween(today, date) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}
export function sentence(days) {
  if (days > 1) return `${days} days left.`;
  if (days === 1) return '1 day left.';
  if (days === 0) return 'The date is today.';
  return 'This date has passed. Read the notice to see what happened.';
}
export function init(doc, win, now = new Date()) {
  if (win && win.fetch) initHeader(doc, win);
  const el = doc.getElementById('countdown');
  if (!el) return;
  el.textContent = sentence(daysBetween(now.toISOString().slice(0, 10), el.getAttribute('data-date')));
}
boot(init);
