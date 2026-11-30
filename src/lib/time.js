// Time as the code sees it: ctx.now() is milliseconds, stored times are UTC ISO 8601 text.
export const nowIso = (ctx) => new Date(ctx.now()).toISOString();
export const isoDate = (ctx) => nowIso(ctx).slice(0, 10);
export const plusMs = (ctx, ms) => new Date(ctx.now() + ms).toISOString();
export const plusMinutes = (ctx, n) => plusMs(ctx, n * 60 * 1000);
export const plusHours = (ctx, n) => plusMs(ctx, n * 3600 * 1000);
export const plusDays = (ctx, n) => plusMs(ctx, n * 86400 * 1000);
export const minusHours = (ctx, n) => plusMs(ctx, -n * 3600 * 1000);

// The next UTC time of day ("HH:MM") strictly after nowMs, as ISO text.
export function nextDailyAt(nowMs, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(nowMs);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m);
  if (t <= nowMs) t += 86400000;
  return new Date(t).toISOString();
}

// The next day-of-month (1 to 28) at "HH:MM" UTC strictly after nowMs, as ISO text.
export function nextMonthlyAt(nowMs, day, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(nowMs);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day, h, m);
  if (t <= nowMs) t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, day, h, m);
  return new Date(t).toISOString();
}
