# Accessibility record

Target: WCAG 2.1 level AA, reduced motion respected. Written 2026-11-30 after task S10.

## What a test asserts (`npm test`, offline)

`tests/site-pages.test.js`, for every generated page (home, confirm, sign-in, manage, privacy, about, 404 and one page per service):

- `lang="en"`, a title, the viewport tag, one `main`, one `h1`.
- The skip link is the first focusable element and its target exists.
- Every link, button, input, select and textarea has a `title` and an `aria-label`, and the `aria-label` contains the visible text (for a field, the text of its label).
- Every field has exactly one `label`. Every element with the class `error` has `role="alert"`.
- No inline script, no `style` attribute, no inline event handler, no positive `tabindex`, no password field, nothing loaded from another site.
- The disclaimer is in the footer of every page.
- Contrast, computed from the CSS variables in both themes: every text pair used is 4.5:1 or better; control borders and the focus outline are 3:1 or better.
- The stylesheet has a light theme chosen by the system setting, a 3 px focus outline, `scroll-behavior: smooth` only under `prefers-reduced-motion: no-preference`, and no animation or transition at all.
- The result areas (`paste-result`, `result`) are polite live regions with `tabindex="-1"` (home page test). The scripts call `focus()` on them after an action; the fake page used by `tests/site-scripts.test.js` does not model focus, so that is read from the source and not asserted.

## What was measured in a real browser

Tool: `node scripts/layout-harness.mjs --run`. It serves `public/` locally and loads each page in an iframe of exact width in headless Microsoft Edge 158.0.4370.45 on Windows, once with the dark palette and once with the light palette applied by rewriting the media query (the headless browser's own setting stays "dark"). Pages: home, a service page (Proxycurl), confirm, sign-in, manage, privacy, about and 404.

Result on 2026-11-30, all four runs (dark and light, 390 px and 1200 px): no page scrolled sideways (`scrollWidth` equal to `clientWidth` on every page: 390 or 375 and 1200 or 1185, the smaller figure being the width left after a vertical scroll bar), and no element's right edge passed the page edge.

Changes made after the first run: the checkbox on the home page grew from 22 px to 26 px, and menu, footer and "Details / Source" links got 5 px of vertical padding so they are at least 29 px tall.

## What was not checked

- Screen reader speech (NVDA, VoiceOver, TalkBack). The names and roles are asserted, the spoken result is not.
- Keyboard order and focus movement in a real browser. The skip link position and the absence of positive `tabindex` are asserted; tabbing through the pages by hand was not done.
- Browser zoom to 200 % and text-only zoom.
- Windows forced-colors mode.
- A phone or tablet. 390 px is a desktop browser at phone width, not a touch device.
- The system light setting itself. The light palette was forced by rewriting the media query; its colours are tested by computation.
- Links inside a sentence (for example "Sign in" in a paragraph) are 20 to 22 px tall. They are inline text, and WCAG 2.1 AA has no minimum target size. WCAG 2.2 criterion 2.5.8 exempts inline links.

## Calendar pages (added 2026-12-01)

The calendar list and the shutdown pages use their own stylesheet, `public/calendar.css` (serif, one column, no images). Everything in the lists above applies to them too: `tests/site-pages.test.js` runs on every generated page, including these. `tests/calendar.test.js` adds the contrast of every text pair of the calendar stylesheet in both palettes (4.5:1 for text, 3:1 for rules and the focus outline) and checks that no page has an image, an icon element or an emoji.

Measured with `node scripts/layout-harness.mjs --run` in headless Edge 158 at 390 px and 1200 px, 4 calendar pages (the list and three shutdown pages) in both palettes: no sideways scrolling, nothing past the page edge. The first run of the light palette rendered dark, because the harness only forced light on `styles.css`; it now also neutralises the dark rule in `calendar.css`, and the light runs show a white page (rgb 255, 255, 255). Links inside text are 20 to 21 px tall, as noted above. Not checked by hand: screen reader speech, keyboard order, zoom, forced-colors mode.

## Redesign (2026-12-01)
- One stylesheet for every page. Contrast computed in tests for both themes: text on page and on hovered rows, the three status colours as text (4.5:1) and as dots (3:1), the filled button, the focus outline. Status is never shown by colour alone: each dot sits next to its word (ended, ends, moved).
- Sign in and Sign up use the native `dialog` element (focus moves into it, Escape closes it); without scripts the header links go to /signin, which works as a plain form.
- Measured in headless Edge with device emulation at 390x844 and 1440x900, light and dark: no sideways scrolling on home, /manage, /calendar and a service page; `scripts/layout-harness.mjs --run` reports no element past the page edge on any page at 390 and 1200 px.
- Not checked by hand: screen readers, keyboard order through the dialogs, zoom.
