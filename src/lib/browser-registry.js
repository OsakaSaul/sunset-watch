// The registry reduced to what detection, the pages and the guard need. Shared by the site build and the guard.
import { coverageCounts, replacementState } from './registry.js';
// What the browser needs: detection fields, the display fields, and the derived replacement state.
export function browserRegistry(registry) {
  const baseline = registry.copied.baseline_ids;
  return {
    counts: coverageCounts(registry),
    foxapis_key_url: 'https://foxapis.com/signup?from=scriptsold',
    apis: registry.apis.map((a) => {
      const r = replacementState(a, baseline);
      return {
        id: a.id,
        name: a.name,
        status: a.status,
        date: a.date ?? null,
        summary: a.summary,
        source: a.source,
        breaks: a.breaks || null,
        steps: a.steps || null,
        successor: a.successor || null,
        aliases: a.aliases || null,
        status_note: a.status_note || null,
        foxapis: (a.endpoints || []).filter((e) => e.mapping && e.mapping.foxapis).map((e) => ({ replaces: e.oldPath || e.name, method: e.mapping.foxapis.method, path: e.mapping.foxapis.path })),
        quote: a.quote ?? null,
        hosts: a.hosts || [],
        requirePath: a.requirePath,
        hostPathHint: a.hostPathHint,
        authHeaders: a.authHeaders,
        sdk: a.sdk,
        ...(a.signs ? { signs: a.signs } : {}),   // row 7162
        packages: a.packages || null,
        endpoints: (a.endpoints || []).map((e) => ({ id: e.id, name: e.name, method: e.method, oldPath: e.oldPath, pathPattern: e.pathPattern })),
        replacement: { state: r.state, url: r.url, note: r.note, hasPage: r.hasPage },
        ...(a.retirement ? { tokens: a.tokens, retirement: a.retirement } : {}),   // row 5992: AI model retirements
      };
    }),
  };
}
