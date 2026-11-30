// A clock the tests move by hand. ctx.now() returns milliseconds, like Date.now().
export function createClock(start = '2026-12-01T00:00:00.000Z') {
  let t = typeof start === 'number' ? start : Date.parse(start);
  const clock = {
    now: () => t,
    iso: () => new Date(t).toISOString(),
    set(v) { t = typeof v === 'number' ? v : Date.parse(v); return clock; },
    advance(ms) { t += ms; return clock; },
    minutes(n) { t += n * 60 * 1000; return clock; },
    hours(n) { t += n * 3600 * 1000; return clock; },
    days(n) { t += n * 86400 * 1000; return clock; },
  };
  return clock;
}
