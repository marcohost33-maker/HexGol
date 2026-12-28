# CSP checks: who decides what

Issues: #163, #176, #181.

`public/_headers` ships the production `Content-Security-Policy`. Two checks keep the build
output and that policy in step. Both judge the pages in `tests/csp-corpus.mjs`, so they cannot
drift apart unnoticed.

## 1. Chromium decides (required check `e2e`)

`tests/e2e/csp-runtime.spec.ts` opens every HTML file in `dist/` under the real origin
`https://golhex.pages.dev`, with the headers `scripts/serve-dist-with-headers.mjs` reads from
`dist/_headers`. All requests are intercepted; nothing reaches the network. Zero CSP violations
are accepted, counted as `securitypolicyviolation` events and as console messages.

"Zero" only counts because the same run also proves that violations are seen:

- every blocked page in the corpus must report the expected directive
- every allowed page must report nothing, and its scripts must really have run
- on every page a sentinel violation must arrive on both channels

## 2. Pre-flight (part of `npm run build`)

`scripts/verify-csp-contract.mjs` reads the markup with `parse5` and reports only what is clear
without a browser, or what loading a page does not show:

- inline scripts, inline event handlers, `javascript:` targets, foreign script sources
- `'unsafe-inline'` permissions the output does not need, and any `font-src` other than `'self'`
- remote font hosts in any file of the bundle

It does not evaluate images, fonts, styles, connections, list attributes or host sources. If
such a case matters, add a page to the corpus instead of a rule to the script.

It is stricter than the browser in one respect: any attribute named `on` plus letters counts as
an event handler.

## Limits

- The browser run covers what a page does on load. Code that runs only after interaction, and
  violations inside workers, are not collected.
- Only Chromium is tested.
- The service worker is blocked in the violation run, because it would bypass the interception.
  A separate test activates it under the same headers.
- `csp_evaluator` is not used: it rates how strong a policy is and has no function that answers
  whether a URL is allowed by a directive.
