// The small pages the Worker itself renders (the answers to unsubscribe links). Same look as the static pages:
// they link /styles.css, have a skip link, one main, a title and an aria-label on every control and link.
import { htmlResponse } from '../lib/http.js';
import { DISCLAIMER, esc } from '../emails/common.js';

export function page({ title, heading, body, status = 200 }) {
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content">Skip to the page</a>
<header class="top">
<p class="brand"><a href="/" title="Scriptsold home page" aria-label="Scriptsold home page">Scriptsold</a> <span>Sunset Watch</span></p>
</header>
<main id="main-content">
<h1>${esc(heading)}</h1>
${body}
</main>
<footer>
<p class="disclaimer">${esc(DISCLAIMER)}</p>
<p><a href="/privacy" title="What Scriptsold stores and for how long" aria-label="Privacy: what Scriptsold stores and for how long">Privacy</a> · <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans" aria-label="Terms: the terms for using Scriptsold and its paid plans">Terms</a></p>
</footer>
</body>
</html>
`, status);
}

export const button = (action, label, tip) => `<form method="post" action="${esc(action)}"><button type="submit" title="${esc(tip)}" aria-label="${esc(label)}">${esc(label)}</button></form>`;
