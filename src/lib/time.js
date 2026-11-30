// Time as the code sees it: ctx.now() is milliseconds, stored times are UTC ISO 8601 text.
export const nowIso = (ctx) => new Date(ctx.now()).toISOString();
export const isoDate = (ctx) => nowIso(ctx).slice(0, 10);
export const plusMs = (ctx, ms) => new Date(ctx.now() + ms).toISOString();
export const plusMinutes = (ctx, n) => plusMs(ctx, n * 60 * 1000);
export const plusHours = (ctx, n) => plusMs(ctx, n * 3600 * 1000);
export const plusDays = (ctx, n) => plusMs(ctx, n * 86400 * 1000);
export const minusHours = (ctx, n) => plusMs(ctx, -n * 3600 * 1000);
