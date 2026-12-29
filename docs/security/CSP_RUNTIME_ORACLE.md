# CSP checks: who decides what

Issues: #163, #176, #181, #247.

`public/_headers` ships the production `Content-Security-Policy`. Two checks keep the build
output and that policy in step. Both judge the pages in `tests/csp-corpus.mjs`, so they cannot
drift apart unnoticed. Both take the list of shipped pages from `documentKind()` in
`scripts/serve-dist-with-headers.mjs`: HTML, SVG, XHTML and XML files, in any letter case.

## 1. Chromium decides (required check `e2e`)

`tests/e2e/csp-runtime.spec.ts` opens every page in `dist/` under the real origin
`https://golhex.pages.dev`, with the headers `scripts/serve-dist-with-headers.mjs` reads from
`dist/_headers`. All requests are intercepted; nothing reaches the network. Zero CSP violations
are accepted, counted as `securitypolicyviolation` events and as console messages.

"Zero" only counts because the same run also proves that violations are seen:

- every blocked page in the corpus must report the expected directive
- every allowed page must report nothing, and its scripts must really have run
- on every page a sentinel violation must arrive on both channels

## 2. Pre-flight (part of `npm run build`)

`scripts/verify-csp-contract.mjs` reads HTML with `parse5` and XML with `saxes`. It reports only
what is clear without a browser, or what loading a page does not show:

- inline scripts and script sources the policy does not allow
- inline event handlers and `javascript:` targets, under any policy
- `'unsafe-inline'` permissions the output does not need, and any `font-src` other than `'self'`
- remote font hosts in any file of the bundle
- files of an unknown type, because nobody has decided whether they are pages

Inline scripts are judged by the CSP3 rules: `script-src-elem`, then `script-src`, then
`default-src`; a matching nonce or hash allows a script; `'unsafe-inline'` stops counting once
the list has a nonce, a hash or `'strict-dynamic'`.

The content of `<template>` is inert and allowed, with two exceptions the browser puts into the
page: declarative shadow roots (`shadowrootmode`) and templates that patch a marker (`for`).

It does not evaluate images, fonts, styles, connections, list attributes or host sources. If
such a case matters, add a page to the corpus instead of a rule to the script.

It is stricter than the browser in these respects:

- any attribute named `on` plus letters counts as an event handler
- handlers and `javascript:` targets fail even if the policy would allow them
- a template with `shadowrootmode` or `for` is read even if its host or marker does not exist
- pages must be UTF-8, and XML must be well-formed without entity or attribute declarations

## 3. Which page has which result

`node scripts/csp-page-report.mjs dist playwright-report/results.json` lists every shipped page
with both verdicts. The `e2e` job runs it after Playwright. A result counts only for the exact
bytes it was measured on. A page without one is `UNCHECKED`, and the job fails.

## Limits

- The browser run covers what a page does on load. Code that runs only after interaction, and
  violations inside workers, are not collected.
- Only Chromium is tested.
- The service worker is blocked in the violation run, because it would bypass the interception.
  A separate test activates it under the same headers.
- `csp_evaluator` is not used: it rates how strong a policy is and has no function that answers
  whether a URL is allowed by a directive.
