// A token bucket in the memory of one Worker instance. It is per instance, so it is best-effort (as the Resurrect
// compat route's limiter is). Nothing here is written anywhere: no address, no counter, no log. What really bounds
// the damage from a flood is the global daily send cap and the per-address count in the outbox.
export function createLimiter({ max, windowMs }) {
  const hits = new Map();
  return {
    // True if this key may proceed; false if it has used its `max` hits inside the window.
    hit(key, nowMs) {
      if (hits.size > 5000) for (const [k, v] of hits) if (nowMs - v.start >= windowMs) hits.delete(k);
      const h = hits.get(key);
      if (!h || nowMs - h.start >= windowMs) { hits.set(key, { start: nowMs, n: 1 }); return true; }
      if (h.n >= max) return false;
      h.n += 1;
      return true;
    },
    size: () => hits.size,
  };
}

// The form limiter: 10 requests an hour per network address, per Worker instance.
export const formLimiter = createLimiter({ max: 10, windowMs: 3600 * 1000 });
