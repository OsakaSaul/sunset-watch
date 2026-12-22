// Row 6257: GET /scan/api/upgrade-impact (the Scan site's upgrade page) and GET /api/upgrade-impact (the public API, any
// origin): "what breaks if I upgrade?" for one package or runtime in one public repository.
//   ?repo=github.com/owner/repo (or a GitLab, Bitbucket or Azure DevOps address) &kind=npm|pypi|runtime &name=express
//   &from=4.18.2 (optional: read from the dependency files) &to=5.1.0 (optional for packages: the newest version)
// The repository is read from its host's archive in memory, the same way as scan_repository; nothing is stored or logged.
// Shares the 30-an-hour limit of repository scans per network address. The answer is src/lib/upgrade-impact.js.
import { json } from '../lib/http.js';
import { repoScanLimiter } from './mcp.js';
import { parseRepoTarget, repoWebUrl } from '../lib/repo-host.js';
import { readRepository } from '../lib/project-check.js';
import { lookupPackage } from './scan-check.js';
import { parseManifest } from '../../public/scan/manifests.js';
import { upgradeImpact } from '../lib/upgrade-impact.js';

export const IMPACT_DEPS = { readRepository, lookupPackage, parseManifest };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET', 'cache-control': 'no-store' };

export async function upgradeImpactApi(ctx, request) {
  const open = new URL(request.url).pathname.startsWith('/api/');
  const headers = open ? CORS : { 'cache-control': 'no-store' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-headers': 'content-type' } });
  const q = new URL(request.url).searchParams;
  const target = parseRepoTarget(q.get('repo') || '');
  if (!target) return json({ error: 'Send a public repository address in repo, for example github.com/owner/repository.' }, 400, headers);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(ctx.repoScanLimiter || repoScanLimiter).hit(ip, ctx.now())) return json({ error: '30 repository checks an hour from one network. Try again in an hour.' }, 429, headers);
  const r = await upgradeImpact(ctx, { eco: q.get('kind') || q.get('eco') || '', name: q.get('name') || '', from: q.get('from') || '', to: q.get('to') || '' }, { repo: target }, ctx.impactDeps || IMPACT_DEPS);
  if (r.error) return json({ error: r.error }, 400, headers);
  return json({ repository: repoWebUrl(target), checked_on: new Date(ctx.now()).toISOString().slice(0, 10), ...r.result }, 200, headers);
}
