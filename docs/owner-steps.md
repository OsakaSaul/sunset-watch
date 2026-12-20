# Owner steps

The Worker is live and sends email. What is left for you is under "Left for you": one button. The Dead-API Guard, the calendar and the badge need no steps from you.

## Done on 2026-11-30 (T3463)

Steps 1 to 4 and the checks of step 7 that need no email are done: database created, `APP_SECRET` set (generated on this computer, never shown or saved), Worker deployed, https://watch.scriptsold.com attached. Email sending was off then: every email waited in the queue until the two SES secrets existed (done 2026-12-01, below). There is no copy of `APP_SECRET` anywhere but Cloudflare. Do not replace it once real email has gone out: old links would stop working.

## Done on 2026-12-01 (sections A, B and C, by the owner)
IAM user `sunset-watch-sender` with the inline policy `sunset-watch-send-only`; SES configuration set `sunset-watch` with an SNS destination (hard bounces, complaints) to the topic `arn:aws:sns:us-east-2:667512624520:sunset-watch-events`; `SES_CONFIG_SET` and `SNS_TOPIC_ARN` set; both SES secrets set; the owner signed up and confirmed. Email sending is on.

## Left for you
Nothing. The SNS subscription is confirmed: a test bounce round-tripped live on 2026-12-12 (see docs/run-log.md).

## The original steps (kept for reference)

### 1. Cloudflare login and the cron check (once)

1. In the Cloudflare dashboard open Workers & Pages. For each Worker open Settings, then Triggers, and count the Cron Triggers on the account. The free plan allows 5 across the account. Sunset Watch needs 1 (`*/5 * * * *`). The local scan found 1 other Worker with a schedule (`geo-study-heartbeat`, 2 expressions), so there should be room. Look before you deploy.
2. In your own terminal, in `C:\Users\ritekit\sunset-watch`: `npx wrangler login`. A browser opens; click Allow. The scripts never log in for you.

### 2. Create the database

```
npx wrangler d1 create sunset-watch
```

Copy the `database_id` it prints into `wrangler.toml`, replacing the all-zero placeholder. `scripts/deploy.ps1` refuses to run while the placeholder is there.

### 3. First deploy (no email can be sent yet)

```
npm run deploy
```

This runs the tests, builds, applies the migrations to the remote database, deploys the Worker and checks the `workers.dev` address with GET requests only. Then set the three secrets, each in your own terminal (wrangler asks for the value; nothing is printed or stored in a file):

```
npx wrangler secret put APP_SECRET
npx wrangler secret put SES_ACCESS_KEY_ID
npx wrangler secret put SES_SECRET_ACCESS_KEY
```

`APP_SECRET` is any long random value. One way to make it: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`, then paste it into the prompt. Keep a copy in your password manager: if it is lost, links already emailed stop working and the keyed hashes of unsubscribed addresses no longer match. If you say so, I can generate and set `APP_SECRET` for you without printing it.

Until `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` are set, the cron tick leaves every email queued with the reason `not_configured`.

### 4. Attach the domain

In the dashboard: Workers & Pages, `sunset-watch`, Settings, Domains & Routes, Add, Custom domain, `watch.scriptsold.com`. Cloudflare creates the DNS record because `scriptsold.com` is already on your account. Do not send real email before this is done: every link in an email uses `https://watch.scriptsold.com`.

### 5. Amazon SES: a send-only credential

Region `us-east-2`. Your DKIM, custom MAIL FROM (`bounce.scriptsold.com`) and DMARC are already set. The account already has production access (checked 2026-11-30). The daily cap in `wrangler.toml` (`DAILY_SEND_CAP`, 150) stays either way.

Create the IAM user `sunset-watch-sender` with no console access, one access key, and this policy. Replace `ACCOUNT_ID`; add the configuration-set line only after step 6:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ses:SendEmail", "ses:SendRawEmail"],
    "Resource": [
      "arn:aws:ses:us-east-2:ACCOUNT_ID:identity/scriptsold.com",
      "arn:aws:ses:us-east-2:ACCOUNT_ID:configuration-set/sunset-watch"
    ],
    "Condition": { "StringEquals": { "ses:FromAddress": "hello@scriptsold.com" } }
  }]
}
```

Put the key id and secret into the two secrets of step 3. Do not paste them into a chat or a file.

### 6. Bounces and complaints (SNS)

Without this, SES still suppresses addresses that bounce hard, but Sunset Watch does not hear about them and keeps its own record. With a mailbox that has cleaned itself out the cost is one wasted attempt per day at most.

1. SES console: Configuration sets, create `sunset-watch`. Add an event destination of type Amazon SNS with the events Hard bounces and Complaints. Create a new SNS topic there, so SES gets permission to publish to it. If you use an existing topic, its policy must allow `ses.amazonaws.com` to `sns:Publish`, with the condition `aws:SourceAccount` equal to your account id.
2. SNS console: on that topic create a subscription with protocol HTTPS and endpoint `https://watch.scriptsold.com/ses/events`. The Worker confirms it by itself once `SNS_TOPIC_ARN` is set (next step).
3. In `wrangler.toml` set `SNS_TOPIC_ARN` to the topic's ARN and `SES_CONFIG_SET = "sunset-watch"`, then `npm run deploy` again. If the subscription was created before the deploy, press "Request confirmation" on it in the SNS console.

### 7. First live checks

None of these has been run. Each one answers a question the tests cannot.

1. On the `workers.dev` address (step 3, before SES secrets): `/api/health` says ok; an unknown path answers 404; subscribing with your own address shows "we are sending" and leaves a row in the queue (`npx wrangler d1 execute sunset-watch --remote --command "SELECT kind, status, error_class FROM outbox"`); the next tick (within 5 minutes) leaves it queued with `not_configured`.
2. After steps 4 and 5: subscribe with your own address only. The confirmation email arrives; the link opens the confirm page; the button confirms; the list shows on `/manage`.
3. Whether SES accepts the `List-Unsubscribe` headers: if the first send fails with an error from SES about headers, tell me and I switch to the raw-message form (design decision DD10). Check the received email shows the mail client's own Unsubscribe button.
4. CPU time per tick: Workers & Pages, `sunset-watch`, Metrics. The free plan allows 10 ms of CPU per invocation. Write the p99 into `docs/run-log.md`.
5. The SNS round trip (after step 6): in the SES console send the "bounce" mailbox-simulator test (`bounce@simulator.amazonses.com`) from a subscribed test address, then check that the subscriber's status became `bounced` and its mail was cancelled.
6. The monthly re-check, by hand once: `npx wrangler d1 execute sunset-watch --remote --command "UPDATE jobs SET next_due_at = '2020-01-01T00:00:00.000Z' WHERE name = 'recheck'"`. The next ticks check one source each (22 sources, about two hours). Then read the digest email.
7. The send cap: it is not worth testing live. A test covers it.

### What the tests cannot tell you

- Real SES behaviour: sandbox rules, header acceptance, throttling answers.
- Real Cloudflare limits: CPU per invocation and the 50-query limit per invocation are respected by the code (a test counts queries per tick), but only the dashboard shows the real figures.
- The real certificate of SNS. The tests check the key-reading and signature code with a key made on the spot.

### 8. Runtime Watch packages (row 6010)

The watchers are in `runtime/` here and in the public repository github.com/OsakaSaul/scriptsold-runtime (written by
`node scripts/export-runtime.mjs <checkout>`). Nothing is on npm or PyPI yet; both names were free on 2026-12-20.

1. npm (package `scriptsold-runtime`, folder `node/`): the first version has to be published by hand once, from your
   machine: `cd node`, `npm login`, `npm publish --access public`. Then, on npmjs.com, package settings, Trusted Publisher:
   GitHub Actions, repository OsakaSaul/scriptsold-runtime, workflow `release.yml`, so later versions publish from CI.
2. PyPI (package `scriptsold-runtime`, folder `python/`): on pypi.org, Your projects, Publishing, add a pending trusted
   publisher (owner OsakaSaul, repository scriptsold-runtime, workflow `release.yml`). Or by hand once:
   `cd python`, `python -m pip install build twine`, `python -m build`, `python -m twine upload dist/*`.
3. Until then the README and scriptsold.com/runtime/ say the packages are not on npm or PyPI yet and point to the single
   files on GitHub (no dependencies). After publishing, delete that note in `runtime/README.md` and in `runtimePage` in
   `scripts/ci-pages.mjs`, run `npm run build`, deploy, and export the README again.
