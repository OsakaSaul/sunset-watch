# Deploys the Sunset Watch Worker (code, static pages and database migrations) with wrangler, then checks the result.
#
#   powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1            (or: npm run deploy)
#   powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1 -Url https://watch.scriptsold.com
#
# It never logs in, never creates a token or a database, never sets a secret, never attaches a domain and never touches DNS.
# Those are the owner's steps (docs/owner-steps.md). It refuses to run until the owner has created the D1 database and put
# its id in wrangler.toml, and until wrangler is already logged in.
#
# After the deploy it makes only GET requests (and, for the production address, one IndexNow ping through scripts/indexnow.mjs): the health answer, the home page and its policy header, an unknown path (which
# must answer 404), a path the Worker serves (/api/rechecks, no-store) and the webhook path (which must not answer to GET).
# It never sends a subscribe request: that is a hand check (docs/owner-steps.md, "First live checks").
[CmdletBinding()]
param(
  [string]$Url = '',
  [switch]$SkipTests
)
$ErrorActionPreference = 'Continue'  # native stderr must not abort; every step is checked by hand
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
# Node 22 for wrangler 4 (this computer keeps it here; ignored if absent).
$node22 = 'C:\Users\ritekit\nodejs22'
if (Test-Path $node22) { $env:PATH = "$node22;$env:PATH" }
# 1. The database id must have been filled in by the owner.
$toml = Get-Content -Raw (Join-Path $root 'wrangler.toml')
if ($toml -match 'database_id\s*=\s*"0{8}-0{4}-0{4}-0{4}-0{12}"') {
  Write-Host 'STOP: wrangler.toml still has the placeholder database_id (all zeros). Nothing was deployed.'
  Write-Host 'The owner creates the D1 database and puts its id there: see docs/owner-steps.md, step 2.'
  exit 2
}
# 2. Wrangler must already be logged in (a read-only check; the account is not printed).
Write-Host 'Checking wrangler login (read-only)...'
$who = (& npx --yes wrangler whoami 2>&1 | Out-String)
$whoCode = $LASTEXITCODE
if ($whoCode -ne 0 -or $who -match 'not authenticated' -or $who -match 'wrangler\s+login') {
  Write-Host 'STOP: wrangler is not logged in on this computer. Nothing was deployed.'
  Write-Host 'The owner runs the one-time login in their own terminal: see docs/owner-steps.md, step 1.'
  exit 2
}
Write-Host 'wrangler is authenticated.'
# 3. Tests, then a fresh site build.
if (-not $SkipTests) {
  Write-Host 'Running npm test...'
  & npm test --silent
  if ($LASTEXITCODE -ne 0) { throw 'npm test failed; not deploying.' }
}
& node scripts/build-site.mjs
if ($LASTEXITCODE -ne 0) { throw 'site build failed' }
# 4. Database migrations (only the ones not applied yet), then the Worker.
Write-Host 'Applying database migrations to the remote database...'
& npx wrangler d1 migrations apply sunset-watch --remote
if ($LASTEXITCODE -ne 0) { throw 'migrations failed; not deploying.' }
Write-Host 'Deploying the Worker...'
$out = (& npx wrangler deploy 2>&1 | Out-String)
Write-Host $out
if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy failed' }
if (-not $Url) {
  $m = [regex]::Match(($out -replace '\s', ' '), 'https://[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev')
  if (-not $m.Success) { Write-Host 'The Worker address was not found in the deploy output. Run again with -Url <address>.'; exit 3 }
  $Url = $m.Value
}
Write-Host "Checking $Url (GET requests only)..."
# 5. Post-deploy checks.
function Get-Url([string]$u) {
  $h = New-TemporaryFile
  $b = New-TemporaryFile
  try {
    $code = (& curl.exe -s --ssl-no-revoke -D $h.FullName -o $b.FullName -w '%{http_code}' $u)
    return @{ Code = $code; Headers = (Get-Content -Raw -ErrorAction SilentlyContinue $h.FullName); Body = (Get-Content -Raw -ErrorAction SilentlyContinue $b.FullName) }
  } finally { Remove-Item -Force -ErrorAction SilentlyContinue $h.FullName, $b.FullName }
}
$failed = @()
function Check([string]$name, [bool]$ok) {
  if ($ok) { Write-Host "  ok    $name" } else { Write-Host "  FAIL  $name"; $script:failed += $name }
}
$result = $null
for ($i = 1; $i -le 12; $i++) {
  $result = Get-Url "$Url/api/health"
  if ($result.Code -eq '200') { break }
  Write-Host "Not ready yet (HTTP $($result.Code)); waiting 10 s ($i of 12)..."
  Start-Sleep -Seconds 10
}
Check 'health answers 200 with ok:true' ($result.Code -eq '200' -and $result.Body -match '"ok":\s*true')
$homePage = Get-Url "$Url/"
Check 'home page answers 200' ($homePage.Code -eq '200')
Check 'home page carries the content security policy' ($homePage.Headers -match "(?i)content-security-policy:.*default-src 'self'")
Check 'home page carries the disclaimer' ($homePage.Body -match 'Not affiliated with, endorsed by or sponsored by the services named here\.')
$unknown = Get-Url "$Url/this-path-does-not-exist-$(Get-Random)"
Check 'an unknown path answers 404' ($unknown.Code -eq '404')
$api = Get-Url "$Url/api/rechecks"
Check '/api/rechecks answers 200 with no-store' ($api.Code -eq '200' -and $api.Headers -match '(?i)cache-control:\s*no-store')
$ses = Get-Url "$Url/ses/events"
Check 'the webhook path does not answer to GET' ($ses.Code -eq '404' -or $ses.Code -eq '405')
$confirm = Get-Url "$Url/confirm"
Check 'the confirm page is never cached' ($confirm.Code -eq '200' -and $confirm.Headers -match '(?i)cache-control:\s*no-store')
$calPage = Get-Url "$Url/calendar/"
Check 'the calendar page answers 200' ($calPage.Code -eq '200' -and $calPage.Body -match 'API Sunset Calendar')
$calOne = Get-Url "$Url/calendar/circleci-graphql-unstable/"
Check 'a shutdown page answers 200' ($calOne.Code -eq '200' -and $calOne.Body -match 'what to do')
$calIcs = Get-Url "$Url/calendar.ics"
Check 'calendar.ics answers 200 as text/calendar' ($calIcs.Code -eq '200' -and $calIcs.Headers -match '(?i)content-type:\s*text/calendar' -and $calIcs.Body -match 'BEGIN:VCALENDAR')
$feed = Get-Url "$Url/feed.xml"
Check 'feed.xml answers 200 as RSS' ($feed.Code -eq '200' -and $feed.Headers -match '(?i)content-type:\s*application/rss\+xml' -and $feed.Body -match '<rss version="2.0"')
if ($failed.Count -gt 0) {
  Write-Host ''
  Write-Host "The deploy finished but $($failed.Count) check(s) failed. Do not announce the address yet."
  exit 3
}
# 6. Tell search engines about new or changed pages. Only for the production address, only after every check passed.
if ($Url -eq 'https://watch.scriptsold.com') {
  Write-Host 'Telling search engines about new or changed pages (IndexNow)...'
  & node scripts/indexnow.mjs --site $Url
  if ($LASTEXITCODE -ne 0) { Write-Host 'IndexNow did not accept the ping. The next deploy sends the same addresses again.' }
} else {
  Write-Host "IndexNow: skipped for $Url (it is only sent for https://watch.scriptsold.com)."
}
Write-Host ''
Write-Host "Deployed and checked: $Url"
Write-Host 'Next: the first live checks in docs/owner-steps.md (they need your hands: a real subscribe request and the SES secrets).'
