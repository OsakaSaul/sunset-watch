// Row 6032 (2026-12-20): where a saved repository lives. A project's target is "owner/repo" (GitHub, as before) or
// "gitlab.com/<group>/<subgroup>/<project>" (a public GitLab project). The address is read by the same parser as the Scan
// page (public/scan/repo.js), so the page, the projects API, the MCP tool and the weekly check agree on what is a repository.
import { parseRepoUrl } from '../../public/scan/repo.js';
import { validName } from '../api/badge.js';

export const isGitLabTarget = (t) => /^gitlab\.com\/[^/]+\/./.test(String(t || ''));
const glPath = (t) => String(t).slice('gitlab.com/'.length);

// Any accepted address -> the stored target, or null
export function parseRepoTarget(input) {
  const s = String(input || '').trim().replace(/\/+$/, '');
  const r = parseRepoUrl(s);
  if (!r) return null;
  if (r.host === 'gitlab') return `gitlab.com/${r.path}`;
  return validName(r.owner, r.repo) ? `${r.owner}/${r.repo}` : null;
}

export const repoHostName = (t) => (isGitLabTarget(t) ? 'GitLab' : 'GitHub');
export const repoWebUrl = (t) => (isGitLabTarget(t) ? `https://${t}` : `https://github.com/${t}`);
// The default branch's archive (GitHub codeload; GitLab's API needs no sign-in for a public project)
export const archiveUrl = (t) => (isGitLabTarget(t)
  ? `https://gitlab.com/api/v4/projects/${encodeURIComponent(glPath(t))}/repository/archive.tar.gz`
  : `https://codeload.github.com/${t}/tar.gz/HEAD`);
// The guard's ignore file on the default branch
export const ignoreFileUrl = (t) => (isGitLabTarget(t) ? `https://${t}/-/raw/HEAD/.deadapiguardignore` : `https://raw.githubusercontent.com/${t}/HEAD/.deadapiguardignore`);
// Where a finding sends the reader on scriptsold.com: the repository's scan page
export const scanPageUrl = (t) => (isGitLabTarget(t) ? `https://scriptsold.com/scan/?repo=${encodeURIComponent(t)}` : `https://scriptsold.com/repo/${t}`);
