# Owner steps

The Worker is live and sends no email yet. What is left for you is under "Tomorrow".

## Done on 2026-11-30 (T3463)

Steps 1 to 4 and the checks of step 7 that need no email are done: database created, `APP_SECRET` set (generated on this computer, never shown or saved), Worker deployed, https://watch.scriptsold.com attached. Email sending is OFF: every email waits in the queue until the two SES secrets exist. There is no copy of `APP_SECRET` anywhere but Cloudflare. Do not replace it once real email has gone out: old links would stop working.

## Tomorrow: your clicks, one action per line

### A. Make the send-only key

Checked on 2026-11-30 (T3451): SES in us-east-2 already has production access (not the sandbox), and scriptsold.com is verified for sending. No sandbox step is needed.

1. Open https://us-east-2.console.aws.amazon.com/ses/home?region=us-east-2#/account
2. Confirm the region shown is US East (Ohio).
3. Copy your 12-digit account ID from the menu at the top right.
4. Open https://us-east-1.console.aws.amazon.com/iam/home#/users/create
5. Type the user name `sunset-watch-sender`.
6. Leave "Provide user access to the AWS Management Console" unticked.
7. Press Next, then Next again with no permissions, then Create user.
8. Open https://us-east-1.console.aws.amazon.com/iam/home#/users/details/sunset-watch-sender?section=permissions
9. Press Add permissions, then Create inline policy.
10. Press JSON and paste the policy shown under "The policy" below, with your account ID in place of ACCOUNT_ID.
11. Press Next, type the name `sunset-watch-send-only`, press Create policy.
12. Open the Security credentials tab and press Create access key.
13. Choose "Application running outside AWS", press Next, then Create access key. Keep that page open.

### B. Bounces and complaints

14. Open https://us-east-2.console.aws.amazon.com/ses/home?region=us-east-2#/configuration-sets
15. Press Create set, name it `sunset-watch`, press Create set.
16. Open the set, open Event destinations, press Add destination.
17. Tick Hard bounces and Complaints, press Next.
18. Choose Amazon SNS, type the destination name `sunset-watch-events`.
19. Create a new topic there named `sunset-watch-events`, press Next, then Add destination.
20. Open https://us-east-2.console.aws.amazon.com/sns/v3/home?region=us-east-2#/topics
21. Open `sunset-watch-events` and copy its ARN (it starts with arn:aws:sns:).
22. Send that ARN to Claude, who puts it in `wrangler.toml` and deploys.
23. After Claude says it is deployed, press Create subscription on that topic.
24. Choose protocol HTTPS, endpoint `https://watch.scriptsold.com/ses/events`, press Create subscription. The Worker confirms it by itself.

### C. Switch sending on

Do this after B. As soon as both secrets exist, waiting email is sent. On 2026-11-30 that is two emails, both to hello@scriptsold.com: one test sign-up and the summary of the first source re-check. More can be waiting by the time you do this.

25. Open PowerShell.
26. Run `cd C:\Users\ritekit\sunset-watch`
27. Run `$env:PATH = "C:\Users\ritekit\nodejs22;$env:PATH"`
28. Run `npx wrangler secret put SES_ACCESS_KEY_ID`, then paste the access key ID at the prompt.
29. Run `npx wrangler secret put SES_SECRET_ACCESS_KEY`, then paste the secret access key at the prompt.
30. Close the AWS page that shows the key. Do not paste either value into a chat or a file.
31. Open https://watch.scriptsold.com and sign up with your own address, then open the link in the email.

### The policy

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

## Steps added on 2026-12-01: Dead-API Guard and the calendar
The calendar is live at https://watch.scriptsold.com/calendar/ (8 shutdown pages, an iCal feed, an RSS feed) and IndexNow was pinged for 41 addresses. Steps 1 to 7 are the original list below and steps 1 to 31 are the list above, so these continue at 32. Each is one action.
### D. Publish the guard so `npx dead-api-guard` works
32. Open PowerShell and run `cd C:\Users\ritekit\sunset-watch`
33. Run `$env:PATH = "C:\Users\ritekit\nodejs22;$env:PATH"`
34. Run `npm view dead-api-guard version`. If it prints "404 Not Found", the name is free. If it prints a version number, the name is taken: tell Claude, who renames the package in `guard/package.json` and the README.
35. Run `npm run pack:guard`. It writes `dist/dead-api-guard-0.1.0.tgz` and the folder `dist/dead-api-guard`.
36. Run `npm login`. A browser opens; sign in to your npm account (create one at https://www.npmjs.com/signup if you have none).
37. Run `npm publish ./dist/dead-api-guard --access public`. npm asks for your one-time code if you use two-factor sign-in. This is the step that makes the install commands in `guard/README.md` true.
38. Run `npx -y dead-api-guard check proxycurl` in any folder. It must print "DEAD: Proxycurl is dead".
### E. Tell search engines about the site (optional, your accounts)
39. Open https://www.bing.com/webmasters and add https://watch.scriptsold.com (sign in with a Microsoft account).
40. In Bing Webmaster Tools open Sitemaps and submit https://watch.scriptsold.com/sitemap.xml
41. Open https://search.google.com/search-console and add https://watch.scriptsold.com as a URL-prefix property. Choose the DNS or HTML-tag check it offers.
42. In Search Console open Sitemaps and submit sitemap.xml
### F. Decisions only you can make
43. Lusha's V2 API was due to retire on 2026-11-30, which has passed. Open https://docs.lusha.com/tutorials/v3-migration-guide and tell Claude whether the notice now says V2 is retired. Claude then updates the entry with `npm run entry -- update lusha-person-v2`, which needs the new source and a quote. Until then the calendar still lists it as announced.
44. Decide whether the repository should be public. The guard's README links to https://watch.scriptsold.com/calendar/ and not to the repository, so nothing breaks if it stays private. Making it public is a GitHub setting: Settings, General, Danger Zone, Change visibility.
45. Watch the monthly re-check mail. The pages of SheerID and New Relic are built by script, so the re-check cannot see their quote and will report "changed" every month for those two. That is not a change in the notice. If you want it quiet, tell Claude to add a "no quote check" flag to those entries.
46. After step 31 (sending on), the re-check digest and sync mails go to hello@scriptsold.com. The first sync of the six new calendar entries made no alert, because nobody watches them yet.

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
