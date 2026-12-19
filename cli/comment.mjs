// One PR comment with the findings: updated on each run (found by its hidden mark), never a second one. Row 5906.
// Needs GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER. Uses only the GitHub REST API.
import { readFileSync } from 'node:fs';
import { COMMENT_MARK } from './core.js';

const body = readFileSync(process.argv[2], 'utf8');
const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, PR_NUMBER: pr } = process.env;
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'scriptsold-action' };

async function call(method, path, data) {
  const r = await fetch(`${api}${path}`, { method, headers, body: data ? JSON.stringify(data) : undefined });
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status}`);
  return r.json();
}

try {
  if (!token || !repo || !pr) throw new Error('no token, repository or pull request number');
  let mine = null;
  for (let page = 1; page <= 10 && !mine; page++) {
    const list = await call('GET', `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    mine = list.find((c) => String(c.body || '').includes(COMMENT_MARK)) || null;
    if (list.length < 100) break;
  }
  if (mine) { await call('PATCH', `/repos/${repo}/issues/comments/${mine.id}`, { body }); console.log(`Updated comment ${mine.id}.`); }
  else { const c = await call('POST', `/repos/${repo}/issues/${pr}/comments`, { body }); console.log(`Wrote comment ${c.id}.`); }
} catch (e) {
  // A fork's pull request gets a read-only token: the summary and code scanning still have the findings.
  console.log(`::warning title=Scriptsold::Could not write the pull request comment (${e.message}).`);
}
