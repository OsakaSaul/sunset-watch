# scriptsold-runtime

Tells [Scriptsold](https://scriptsold.com/runtime/) when an API your code calls answers that it is going away, often
months before a shutdown email or blog post: the `Sunset` header (RFC 8594), the `Deprecation` header (RFC 9745), a
`Link` with `rel="sunset"` or `rel="deprecation"`, `410 Gone`, a Kubernetes-style `Warning: 299` deprecation and Shopify's
`X-Shopify-API-Deprecated-Reason`. They show on your project at scriptsold.com/projects/ as "Seen in your live traffic",
with first seen, last seen and how many calls; with Watch on you get them in the weekly email.

Open source (MIT), zero dependencies.

## What is sent, and what never is

Only for responses that carry one of those signals, and only these fields:

```json
{ "host": "api.example.com", "path": "/v1/users/:id/orders", "method": "GET", "status": 200,
  "headers": { "sunset": "Sat, 31 Jan 2026 23:59:59 GMT", "deprecation": "@1767225599" },
  "at": "2026-12-20T04:00:00.000Z", "n": 12 }
```

Ids, numbers, e-mails and tokens in the path become `:id`; the query string is dropped. Never sent: request or response
bodies, request headers, any other response header, query strings, cookies, keys or user data. The same host and path
is reported at most once an hour (the count in between is added up), in one request a minute at most. A failed report
never breaks your app. Scriptsold checks the fields again on arrival and stores nothing else.

## Setup

Not on npm or PyPI yet (release pending): until `npm i scriptsold-runtime` and `pip install scriptsold-runtime` work,
copy the single files from this repository, they have no dependencies: `node/core.js`, `node/index.js` and `node/edge.js`,
or `python/scriptsold_runtime/__init__.py`.

Make a runtime key on scriptsold.com/projects/ (the Runtime key button on a project) and set it where your code runs as
`SCRIPTSOLD_RUNTIME_KEY`. Then pick one:

### Node

```js
// npm i scriptsold-runtime   (Node 18+; reads the key from SCRIPTSOLD_RUNTIME_KEY)
import { install } from 'scriptsold-runtime';
await install(); // every fetch() and undici request in this process
```

`install()` listens on Node's own diagnostics channel, so fetch, undici and libraries built on them are covered without wrapping anything.

### axios

```js
import axios from 'axios';
import { watchAxios } from 'scriptsold-runtime';
watchAxios(axios); // or watchAxios(myAxiosInstance)
```

A response interceptor; failed requests that got an answer (such as 410) are read too.

### Python

```python
# pip install scriptsold-runtime   (Python 3.8+; reads the key from SCRIPTSOLD_RUNTIME_KEY)
import scriptsold_runtime
scriptsold_runtime.install()  # every requests.Session and httpx client in this process
```

Or per client: `session.hooks["response"].append(scriptsold_runtime.requests_hook(reporter))`, `httpx.Client(event_hooks=scriptsold_runtime.httpx_hooks(reporter))` with `reporter = scriptsold_runtime.Reporter()`.

### Cloudflare Workers

```js
import { watchedFetch } from 'scriptsold-runtime/edge';

export default {
  async fetch(request, env, ctx) {
    const fetch = watchedFetch(globalThis.fetch, { key: env.SCRIPTSOLD_RUNTIME_KEY, waitUntil: (p) => ctx.waitUntil(p) });
    const r = await fetch('https://api.example.com/v1/things');
    return new Response(await r.text());
  },
};
```

Use the returned `fetch` for your API calls. The first sighting is sent in the background with waitUntil; the response is never held up.

### Vercel Edge and Middleware

```js
// middleware.js (or an Edge Function)
import { NextResponse } from 'next/server';
import { watchedFetch } from 'scriptsold-runtime/edge';

export async function middleware(request, event) {
  const fetch = watchedFetch(globalThis.fetch, { key: process.env.SCRIPTSOLD_RUNTIME_KEY, waitUntil: (p) => event.waitUntil(p) });
  await fetch('https://api.example.com/v1/flags'); // your API calls
  return NextResponse.next();
}
```

The same watched `fetch` works in Edge Functions; in Node.js serverless functions use `install()` from the Node section.

### Vercel log drain

```text
1. Set SCRIPTSOLD_RUNTIME_MODE=log in the project's environment (with any watcher above):
   signals are printed as one log line each instead of being sent.
2. Vercel > Team Settings > Drains > Add Drain > Logs, format JSON, endpoint:
   https://scriptsold.com/runtime/api/v1/vercel?key=YOUR_RUNTIME_KEY&verify=THE_VERIFICATION_TOKEN
```

Only lines that start with `scriptsold-runtime ` are read; every other log line in the batch is ignored and not stored.

### Sentry, Datadog and other webhooks

```text
POST https://scriptsold.com/runtime/api/v1/webhook
Header: x-scriptsold-key: YOUR_RUNTIME_KEY   (or ?key=YOUR_RUNTIME_KEY)
Body:   any JSON your service sends
```

Scriptsold reads watcher log lines in any string, and objects that have a url (or host and path) next to the response headers, such as Sentry HTTP breadcrumbs with response headers; it keeps only the fields above.

### Report directly

```text
POST https://scriptsold.com/runtime/api/v1/signals
Authorization: Bearer YOUR_RUNTIME_KEY
Content-Type: application/json

{ "signals": [ { "host": "api.example.com", "path": "/v1/x", "method": "GET", "status": 410, "headers": {} } ] }
```

At most 50 entries a request; any other field in an entry is dropped.

## Licence

MIT
