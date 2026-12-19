// Row 5970: robots.txt rules for ScriptsoldBot, and the scriptsold.com/ci/ and /bot pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rulesFor, allowedBy } from '../src/lib/robots.js';
import { ciAssets, snippetsFromDocs } from '../scripts/ci-pages.mjs';
import { USER_AGENT } from '../src/jobs/recheck.js';

test('robots: our group beats *, longest rule wins, Allow wins a tie, * and $ work', () => {
  const txt = 'User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nUser-agent: ScriptsoldBot\nDisallow: /private\nAllow: /private/notice\nDisallow: /*.pdf$\n';
  const r = rulesFor(txt);
  assert.equal(allowedBy(r, '/blog/shutdown'), true, 'our group, not *');
  assert.equal(allowedBy(r, '/private/x'), false);
  assert.equal(allowedBy(r, '/private/notice-2026'), true, 'longer Allow wins');
  assert.equal(allowedBy(r, '/files/a.pdf'), false);
  assert.equal(allowedBy(r, '/files/a.pdf?x=1'), true, '$ anchors the end');
  assert.equal(allowedBy(rulesFor('User-agent: *\nDisallow: /\n'), '/x'), false, '* applies when we have no group');
  assert.equal(allowedBy(rulesFor('User-agent: SunsetWatch\nDisallow: /\n'), '/x'), false, 'the old name is honoured');
  assert.equal(allowedBy(rulesFor('User-agent: *\nDisallow:\n'), '/x'), true, 'empty Disallow allows');
  assert.equal(allowedBy(rulesFor(''), '/x'), true);
  assert.equal(allowedBy(rulesFor('User-agent: ScriptsoldBot\nAllow: /a\nDisallow: /a\n'), '/a'), true, 'Allow wins a tie');
});

test('the /ci/ page has every tab with its snippet, copy buttons and no inline script', () => {
  const a = ciAssets();
  const html = a['ci/index.html'];
  for (const id of ['pre-commit', 'husky', 'lint-staged', 'gitlab', 'bitbucket', 'azure', 'jenkins']) {
    assert.match(html, new RegExp(`id="tab-${id}"[^>]*title="`), `${id} tab with a tooltip`);
    assert.match(html, new RegExp(`data-copy="code-${id}"`), `${id} copy button`);
  }
  assert.match(html, /scriptsold scan --staged/);
  assert.match(html, /templates\/scriptsold\.yml/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/, 'no inline script (the CSP allows only same-origin files)');
  assert.ok(a['ci/ci.js'].includes('clipboard'));
  const md = readFileSync(new URL('../cli/action/docs/ci.md', import.meta.url), 'utf8');
  assert.equal(Object.keys(snippetsFromDocs(md)).length, 7);
});

test('the /bot page names the exact user agent, the robots opt-out and the numbers the code uses', () => {
  const html = ciAssets()['bot.html'];
  assert.ok(html.includes(USER_AGENT.replace(/&/g, '&amp;')));
  assert.match(html, /User-agent: ScriptsoldBot\nDisallow: \//);
  assert.match(html, /at most 3 redirects/i);
  assert.match(html, /200 KB/);
  assert.match(html, /10 second/);
});
