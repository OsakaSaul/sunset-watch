// Row 6045: what the one Scriptsold GitHub App can do right now, read every 6 hours with the App's own key and kept in
// this job's state (jobs.state_json; read with wrangler d1). No endpoint shows it and nothing here is a secret:
//   app            the App's id, slug, permissions and events (GET /app)
//   installations  the installations on the owner's account (GITHUB_APP_OWNER): id, permissions, events, repository
//                  selection (GET /app/installations); others are only counted
//   fixit          whether the App's permissions and events cover Fix-it (src/lib/fixit-github.js FIXIT_PERMISSIONS and
//                  the check_suite event), what is missing, and whether GitHub grants a Fix-it token on the owner's
//                  installation (the token is never kept, logged or used)
// The App key is the one row 5958 stored (src/lib/github-setup.js githubEnv), or the Worker secrets when they exist.
import { appJwt, appConfigured, githubClient } from '../lib/github-app.js';
import { githubEnv, DEFAULT_OWNER } from '../lib/github-setup.js';
import { FIXIT_PERMISSIONS, FIXIT_EVENTS } from '../lib/fixit-github.js';
import { minusHours, nowIso } from '../lib/time.js';

const LEVEL = { read: 1, write: 2, admin: 3 };
export function missingForFixit(permissions = {}, events = []) {
  const perms = Object.entries(FIXIT_PERMISSIONS).filter(([k, v]) => (LEVEL[permissions[k]] || 0) < LEVEL[v]).map(([k, v]) => `${k}: ${v}`);
  const ev = FIXIT_EVENTS.filter((e) => !events.includes(e));
  return { permissions: perms, events: ev };
}

export async function githubAppStatus(ctx) {
  const env = await githubEnv(ctx);
  if (!appConfigured(env)) return { configured: false };
  const gh = githubClient(ctx, { max: 6 });
  const jwt = await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, Math.floor(ctx.now() / 1000));
  const app = await gh.call('GET', '/app', { token: jwt });
  if (app.status !== 200 || !app.data) return { configured: true, error: `GET /app answered ${app.status}` };
  const owner = String(env.GITHUB_APP_OWNER || DEFAULT_OWNER).toLowerCase();
  const inst = await gh.call('GET', '/app/installations?per_page=100', { token: jwt });
  const all = Array.isArray(inst.data) ? inst.data : [];
  const mine = all.filter((i) => String(i.account?.login || '').toLowerCase() === owner);
  const out = {
    configured: true,
    checked_at: nowIso(ctx),
    app: { id: app.data.id, slug: app.data.slug, permissions: app.data.permissions || {}, events: app.data.events || [] },
    installations: mine.map((i) => ({ id: i.id, account: i.account?.login, repository_selection: i.repository_selection, permissions: i.permissions || {}, events: i.events || [], suspended: Boolean(i.suspended_at) })),
    other_installations: all.length - mine.length,
  };
  const appMissing = missingForFixit(out.app.permissions, out.app.events);
  const first = out.installations[0];
  const instMissing = first ? missingForFixit(first.permissions, first.events) : null;
  out.fixit = { app_missing: appMissing, installation_missing: instMissing, token_granted: null };
  if (first && !appMissing.permissions.length && !instMissing.permissions.length) {
    const t = await gh.call('POST', `/app/installations/${Number(first.id)}/access_tokens`, { token: jwt, body: { permissions: FIXIT_PERMISSIONS } });
    const p = t.data?.permissions || {};
    out.fixit.token_granted = t.status === 201 && p.contents === 'write' && p.pull_requests === 'write';
  }
  return out;
}

export const githubAppStatusJob = {
  name: 'github-app-status',
  async due(ctx, row) { return !row.last_run_at || row.last_run_at < minusHours(ctx, 6); },
  async run(ctx) {
    return { state: await githubAppStatus(ctx) };
  },
};
