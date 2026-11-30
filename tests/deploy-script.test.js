import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const script = readFileSync(join(root, 'scripts', 'deploy.ps1'), 'utf8');
// the lines that run something: no comments, no Write-Host text
const code = script.split(/\r?\n/).filter((l) => !/^\s*#/.test(l) && !/^\s*Write-Host/.test(l)).join('\n');

test('the deploy script has every step: placeholder refusal, login check, tests, build, migrations, deploy, post-deploy checks', () => {
  assert.ok(code.includes('database_id\\s*=\\s*"0{8}-0{4}-0{4}-0{4}-0{12}"'), 'placeholder guard');
  assert.match(code, /npx --yes wrangler whoami/);
  assert.match(code, /& npm test/);
  assert.match(code, /node scripts\/build-site\.mjs/);
  assert.match(code, /wrangler d1 migrations apply sunset-watch --remote/);
  assert.match(code, /npx wrangler deploy/);
  for (const c of ['health answers 200', 'content security policy', 'disclaimer', 'an unknown path answers 404', 'no-store', 'webhook path does not answer to GET', 'confirm page is never cached']) assert.ok(script.includes(c), c);
  // order: guard, login check, tests, migrations, deploy, checks
  const at = (re) => code.search(re);
  const order = [/database_id/, /wrangler whoami/, /& npm test/, /d1 migrations apply/, /npx wrangler deploy/, /\/api\/health/];
  for (let i = 1; i < order.length; i += 1) assert.ok(at(order[i - 1]) < at(order[i]), `step ${i} comes after step ${i - 1}`);
});

test('the deploy script never logs in, creates, sets a secret, attaches a domain, touches DNS or sends a write request', () => {
  const forbidden = [
    /wrangler\s+(login|logout)/i,
    /wrangler\s+secret/i,
    /wrangler\s+d1\s+(create|delete|execute)/i,
    /wrangler\s+(kv|r2|queues|vectorize|pages\s+project)/i,
    /wrangler\s+(domains|routes|triggers|delete|rollback)/i,
    /api\.cloudflare\.com/i,
    /\bdns\b/i,
    /Invoke-(RestMethod|WebRequest)/i,
    /curl(\.exe)?[^\n]*(-X\s*(POST|PUT|DELETE|PATCH)|--data|--upload)/i,
    /api[_-]?token|CLOUDFLARE_API/i,
    /secret put/i,
  ];
  for (const re of forbidden) assert.ok(!re.test(code), `forbidden: ${re}`);
  // curl's lower-case -d sends a body and -F a form; the capital -D only saves the response headers
  assert.ok(!/curl(\.exe)?[^\n]*\s(-d|-F|-T)\s/.test(code), 'curl sends no body');
  // the only wrangler calls
  const invoked = code.split('\n').filter((l) => /&\s*npx/.test(l)).join('\n');
  const calls = [...invoked.matchAll(/wrangler\s+([a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*)?)/gi)].map((m) => m[1].replace(/\s+/g, ' '));
  for (const c of calls) assert.ok(['whoami', 'd1 migrations', 'deploy'].includes(c), `unexpected wrangler call: ${c}`);
});

test('the deploy script is GET-only after the deploy and never prints a secret or a header of a request', () => {
  assert.ok(!/-X\s/.test(code));
  assert.ok(!/Write-Host[^\n]*\$env:/i.test(script));
  assert.ok(!/(SES_SECRET|SES_ACCESS|APP_SECRET)/.test(script), 'does not name or handle the secrets');
});

test('on this computer the script refuses to run while wrangler.toml has the placeholder database id (nothing is contacted)', { skip: process.platform !== 'win32' }, () => {
  const toml = readFileSync(join(root, 'wrangler.toml'), 'utf8');
  if (!/database_id\s*=\s*"0{8}-0{4}-0{4}-0{4}-0{12}"/.test(toml)) return; // the owner has filled it in: the guard is not reached
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'scripts', 'deploy.ps1')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /placeholder database_id/);
  assert.match(r.stdout, /Nothing was deployed/);
});

test('owner steps: every step the code needs from the owner is written down', () => {
  const doc = readFileSync(join(root, 'docs', 'owner-steps.md'), 'utf8');
  for (const must of ['Cron Triggers', 'wrangler login', 'd1 create sunset-watch', 'database_id', 'secret put APP_SECRET', 'secret put SES_ACCESS_KEY_ID', 'secret put SES_SECRET_ACCESS_KEY', 'watch.scriptsold.com', 'ses:SendEmail', 'ses:FromAddress', 'SNS_TOPIC_ARN', 'SES_CONFIG_SET', '/ses/events', 'List-Unsubscribe', 'CPU time per tick', 'sandbox', 'not_configured']) assert.ok(doc.includes(must), must);
  // the secrets are never written with a value
  assert.ok(!/(SES_SECRET_ACCESS_KEY|APP_SECRET|SES_ACCESS_KEY_ID)\s*[=:]\s*\S/.test(doc));
});
