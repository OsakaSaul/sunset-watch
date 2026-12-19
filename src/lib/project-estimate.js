// Row 5950: upgrade estimates for a stored project check, from rules and counts only (public/scan/estimate.js) and the
// replacement options' effort on record (src/generated/effort.js). Dated by the check, so a stored result reads the same.
import { estimateItem, projectTotal, estimateLine, RULES } from '../../public/scan/estimate.js';
import { EFFORT } from '../generated/effort.js';

export { estimateLine, RULES };

// items -> { items (each with .estimate when there is work to do), total }
export function withEstimates(items, checkedAt) {
  const today = String(checkedAt || '').slice(0, 10) || null;
  const out = (items || []).map((i) => {
    const e = estimateItem(i, { apis: EFFORT }, today);
    return e ? { ...i, estimate: e } : i;
  });
  return { items: out, total: projectTotal(out.map((i) => i.estimate)) };
}
