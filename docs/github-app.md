# Scriptsold GitHub App (row 5949)

A read-only GitHub App. On every push and pull request it reads only the changed files and the dependency files, in
memory, runs the same two engines as the Scriptsold command and Action, and writes one check run with an annotation per
finding (file and line, status, dated source, replacement link). Nothing is stored or logged.

Code: `src/api/github.js` (webhook, check run, Connect page), `src/lib/github-app.js` (signature, App token, request
budget), tests in `tests/github-app.test.js`. Settings: `docs/github-app-manifest.json`.

Addresses:
- Connect page: https://scriptsold.com/github/ (shows "coming soon" until the App is set up)
- Webhook: https://scriptsold.com/github/webhook (answers 503 until the App is set up)

Permissions, and nothing else: Contents read, Metadata read, Pull requests read, Checks read and write.
Events: Push, Pull request.

Limits per run (Workers free plan: 50 outside requests a run): 20 changed code files, 6 dependency files, 12 package
lookups (packages in changed dependency files only), 6 runtimes. The check's summary names anything it skipped.

## Registering the App (Saul, once, about 5 minutes)

Claude Code does not create the App or its keys: they are credentials on your GitHub account.

1. Signed in to GitHub as OsakaSaul, open https://github.com/settings/apps/new
2. GitHub App name: `Scriptsold` (if the name is taken: `Scriptsold Check`).
3. Homepage URL: `https://scriptsold.com/github/`
4. Callback URL: leave empty. "Request user authorization (OAuth) during installation": leave off.
5. Setup URL: `https://scriptsold.com/github/`, and tick "Redirect on update".
6. Webhook: "Active" ticked. Webhook URL: `https://scriptsold.com/github/webhook`.
   Webhook secret: a long random password from your password manager (keep a copy for step 10).
7. Permissions, Repository permissions:
   - Checks: Read and write
   - Contents: Read-only
   - Metadata: Read-only (set by itself)
   - Pull requests: Read-only
   Leave everything else at "No access". Organization and Account permissions: none.
8. Subscribe to events: tick "Push" and "Pull request".
9. Where can this GitHub App be installed: "Any account".
10. Create GitHub App. On the page that opens:
    - note the App ID (a number near the top);
    - note the name in the page address after `/apps/` (the slug, for example `scriptsold`);
    - scroll to "Private keys" and press "Generate a private key". A `.pem` file downloads.
11. Open Desktop "Paste a key" (secrets\inbox.txt) and add four lines:
    ```
    GITHUB_APP_ID=<the number>
    GITHUB_APP_SLUG=<the slug>
    GITHUB_APP_WEBHOOK_SECRET=<the password from step 6>
    GITHUB_APP_PRIVATE_KEY_FILE=<full path of the downloaded .pem file>
    ```
12. Install it on the test repository: on the App's page press "Install App", pick OsakaSaul, choose
    "Only select repositories", pick `scriptsold-action-test`, Install.
13. Tell Claude Code "go 5949b". It moves the four values into the Worker's secrets (and deletes the .pem copy only
    if you say so), checks the Connect page, opens a test pull request with a Proxycurl call on
    `scriptsold-action-test`, and screenshots the failed check with its annotation.

## Setting the secrets (Claude Code, after step 11)

From the sunset-watch checkout, each value read into the command and never printed:
`npx wrangler secret put GITHUB_APP_ID`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_SLUG` and `GITHUB_APP_PRIVATE_KEY`
(the whole .pem text). Then empty the inbox file. No redeploy is needed for secrets.
