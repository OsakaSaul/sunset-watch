# Steps on OpenAI's pages (nothing has been sent)

## Before the upload

1. Make the zip: `node scripts/build-chatgpt-plugin.mjs`. It lands in `dist-plugin/scriptsold-is-this-api-dead-1.0.0.zip`.
2. Record the video below and put it at an address a reviewer can open without signing in.
3. Upload the zip on the plugins page of the OpenAI dashboard. The form asks for the video address.
4. The page shows a text for the domain check. Put it in `wrangler.toml` as `OPENAI_APPS_CHALLENGE`
   (public by design, set on 26 December 2026) and deploy. It then shows at
   `https://isitdead.scriptsold.com/.well-known/openai-apps-challenge`; press the check button after that.
5. Category: Developer Tools. Sign-in: none. Selling: no.

## Privacy sentence

The plugin receives only the names you ask about, or the name and text of the one file you ask it to check; we read them
once in memory to answer and store neither. An anonymous number and the network address only count checks for an hour, in
memory. What is kept elsewhere, and for how long: https://watch.scriptsold.com/privacy#plugin

## Screenshots, if the form asks for them

OpenAI's guide names no number and no size. Take them in ChatGPT with the plugin turned on, no personal data in view:

1. The gpt-4o prompt: the end date, the link to the notice and the new model in the code.
2. The package.json prompt: the table of dead and deprecated entries with line numbers.
3. The "What ends soon" prompt: the list with dates.
4. The same gpt-4o prompt in Codex.

## Video script (about 75 seconds)

| Time | On the screen | Voice |
| --- | --- | --- |
| 0:00 | A new chat, the plugin turned on | An AI model learns up to a certain day. An API that was shut down after that day still looks fine to it. |
| 0:10 | Prompt: Write a JavaScript function that summarises a text with gpt-4o. It has to run for at least a year. | I ask for code that has to run for a year. |
| 0:18 | The tool call, then the answer | Before writing, it checks. This model ends on 14 January 2027. Here is the notice, and the code uses the model that replaces it. |
| 0:32 | Paste the package.json from the test case | Now a file. What in here is dead or about to end? |
| 0:40 | The answer, with line numbers | Node 18 and version 2 of the AWS kit are dead, request is deprecated. Express is fine, so it is left alone. |
| 0:52 | Prompt: Which OpenAI models shut down in the next 90 days? | And what ends next? Soonest first, each with its date. |
| 1:02 | Prompt: Write a debounce function in TypeScript. | When nothing outside is used, it stays out of the way. |
| 1:10 | The plugin's page | Is This API Dead, by Scriptsold. Read-only, no sign-in, nothing stored. |
