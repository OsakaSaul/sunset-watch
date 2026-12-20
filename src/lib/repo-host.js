// Row 6032 (2026-12-20): where a saved repository lives. A project's target is "owner/repo" (GitHub, as before) or
// "gitlab.com/<group>/<subgroup>/<project>" (a public GitLab project). Row 6046 adds "bitbucket.org/<workspace>/<repo>"
// (Bitbucket Cloud) and "dev.azure.com/<org>/<project>/_git/<repo>" (Azure DevOps; names URL-encoded). The address is read
// by the same parser as the Scan page (public/scan/repo.js), so the page, the projects API, the MCP tool and the weekly
// check agree on what is a repository.
import { parseRepoUrl, projectTarget } from '../../public/scan/repo.js';
import { validName } from '../api/badge.js';

export const isGitLabTarget = (t) => /^gitlab\.com\/[^/]+\/./.test(String(t || ''));
export const isBitbucketTarget = (t) => /^bitbucket\.org\/[^/]+\/[^/]+$/.test(String(t || ''));
export const isAzureTarget = (t) => /^dev\.azure\.com\/[^/]+\/[^/]+\/_git\/[^/]+$/.test(String(t || ''));
// GitHub targets have no host in front ("owner/repo"): the only ones Fix-it pull requests and the badge work on
export const isGitHubTarget = (t) => !isGitLabTarget(t) && !isBitbucketTarget(t) && !isAzureTarget(t);
const glPath = (t) => String(t).slice('gitlab.com/'.length);
const bbPath = (t) => String(t).slice('bitbucket.org/'.length);
// dev.azure.com/<org>/<project>/_git/<repo> -> { org, project, repo } (still URL-encoded, as stored)
const azParts = (t) => { const [, org, project, , repo] = String(t).split('/'); return { org, project, repo }; };

// Any accepted address -> the stored target, or null
export function parseRepoTarget(input) {
  const s = String(input || '').trim().replace(/\/+$/, '');
  const r = parseRepoUrl(s);
  if (!r) return null;
  if (r.host !== 'github') return projectTarget(r);
  return validName(r.owner, r.repo) ? `${r.owner}/${r.repo}` : null;
}

export function repoHostName(t) {
  if (isGitLabTarget(t)) return 'GitLab';
  if (isBitbucketTarget(t)) return 'Bitbucket';
  if (isAzureTarget(t)) return 'Azure DevOps';
  return 'GitHub';
}
export const repoWebUrl = (t) => (isGitHubTarget(t) ? `https://github.com/${t}` : `https://${t}`);
// The default branch's archive: GitHub codeload; GitLab's API; Bitbucket's /get/ (a tar.gz, no sign-in for a public
// repository); Azure DevOps's items API as a zip (src/lib/project-check.js turns it into a tar for the scanner).
export function archiveUrl(t) {
  if (isGitLabTarget(t)) return `https://gitlab.com/api/v4/projects/${encodeURIComponent(glPath(t))}/repository/archive.tar.gz`;
  if (isBitbucketTarget(t)) return `https://bitbucket.org/${bbPath(t)}/get/HEAD.tar.gz`;
  if (isAzureTarget(t)) { const a = azParts(t); return `https://dev.azure.com/${a.org}/${a.project}/_apis/git/repositories/${a.repo}/items?path=%2F&%24format=zip&download=true&api-version=7.1`; }
  return `https://codeload.github.com/${t}/tar.gz/HEAD`;
}
export const archiveIsZip = (t) => isAzureTarget(t);
// The guard's ignore file on the default branch
export function ignoreFileUrl(t) {
  if (isGitLabTarget(t)) return `https://${t}/-/raw/HEAD/.deadapiguardignore`;
  if (isBitbucketTarget(t)) return `https://bitbucket.org/${bbPath(t)}/raw/HEAD/.deadapiguardignore`;
  if (isAzureTarget(t)) { const a = azParts(t); return `https://dev.azure.com/${a.org}/${a.project}/_apis/git/repositories/${a.repo}/items?path=%2F.deadapiguardignore&api-version=7.1`; }
  return `https://raw.githubusercontent.com/${t}/HEAD/.deadapiguardignore`;
}
// Where a finding sends the reader on scriptsold.com: the repository's scan page
export const scanPageUrl = (t) => (isGitHubTarget(t) ? `https://scriptsold.com/repo/${t}` : `https://scriptsold.com/scan/?repo=${encodeURIComponent(t)}`);
