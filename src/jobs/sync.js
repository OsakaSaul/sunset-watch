// Registry to D1. The Worker carries data/registry.json (src/generated/registry.js) and its revision. When D1's last
// synced revision differs, this job walks the entries SYNC_CHUNK a tick, writes each service row and any change events in one
// batch (so a row and its event are written together or not at all), and records the revision when it is done.
// The very first sync (an empty services table) writes the 22 starting services and no events.
import { diffRegistry } from '../lib/registry.js';
import { upsertServiceStatement } from '../lib/services-db.js';
import { nowIso } from '../lib/time.js';

// Row 6143: 30 a tick (was 10). Sync runs first and blocks every other job while it walks; at 10 a full pass of
// 352 entries took 3 hours after each registry change, starving the daily jobs on deploy days.
export const SYNC_CHUNK = 30;

export const syncJob = {
  name: 'sync',
  // due whenever the bundled revision is not the one already synced
  due: (ctx, row) => JSON.parse(row.state_json).rev !== ctx.registryRev,
  async run(ctx, row) {
    const state = JSON.parse(row.state_json);
    const iso = nowIso(ctx);
    const rev = ctx.registryRev;
    const apis = ctx.registry.apis;
    // start (or restart, if a newer revision arrived mid-run) at the first entry
    if (state.target !== rev) {
      // A sync that has never finished is still the first one: it stays a seed run (no events) even if it restarts
      // half way, when the table is no longer empty. Only a sync that has finished once ever makes events.
      const neverFinished = state.rev === undefined;
      const empty = state.seed !== undefined ? state.seed : Number(await ctx.db.prepare('SELECT count(*) AS n FROM services').first('n')) === 0;
      Object.assign(state, { target: rev, cursor: 0, seed: neverFinished && empty, first_at: state.first_at || iso });
    }
    const existing = (await ctx.db.prepare('SELECT * FROM services').all()).results;
    const chunk = Number(ctx.env && ctx.env.SYNC_CHUNK) || SYNC_CHUNK;   // the tests use 10 to walk their 22 entries in parts
    const slice = apis.slice(state.cursor, state.cursor + chunk);
    const { rows, events } = await diffRegistry(existing, { ...ctx.registry, apis: slice }, { seed: state.seed, nowIso: iso, rev });
    await ctx.db.batch([
      ...rows.map((r) => upsertServiceStatement(ctx, r)),
      ...events.map((e) => ctx.db.prepare('INSERT OR IGNORE INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(e.service_id, e.kind, e.old_json, e.new_json, e.new_hash, iso)),
    ]);
    state.cursor += chunk;
    if (state.cursor >= apis.length) return { state: { rev, first_at: state.first_at, last_events: events.length }, done: true };
    return { state, more: true };
  },
};
