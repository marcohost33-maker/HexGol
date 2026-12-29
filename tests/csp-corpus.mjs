// Gemeinsamer Korpus fuer beide CSP-Schichten (#176).
//
//   blocked    Direktive, die Chromium melden MUSS; null = kein einziger Verstoss.
//   loads      fremde Adressen, die der Browser wirklich anfordern muss (sonst keine).
//   preflight  true, wenn schon scripts/verify-csp-contract.mjs den Build rot macht.
//   file, raw  Dateiname (Vorgabe page.html) und ganzer Inhalt statt `body` (#247).
//
// tests/unit/csp-contract-guard.test.js prueft die Spalte `preflight`,
// tests/e2e/csp-runtime.spec.ts die Spalte `blocked` im echten Browser. Eine Vorpruefung,
// die etwas verwirft, das der Browser erlaubt, faellt damit auf (und umgekehrt).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCTION_ORIGIN, parseWildcardHeaders } from "../scripts/serve-dist-with-headers.mjs";

export const productionCsp = parseWildcardHeaders(
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../public/_headers"), "utf8"),
).get("Content-Security-Policy");

// Setzt eine Direktive neu; nur fuer Faelle, die eine andere Richtlinie brauchen.
const withDirective = (name, value) =>
  [`${name} ${value}`, ...productionCsp.split(";").filter((part) => part.trim().split(/\s+/)[0] !== name)].join(";");

export const OK_SCRIPT = "/__csp/ok.js"; // zaehlt top.__ran hoch
const FOREIGN = "https://cdn.example";
const PAYLOAD = "top.__ran=(top.__ran||0)+1";
const INLINE = `<script>${PAYLOAD}</script>`;
const HASH = createHash("sha256").update(PAYLOAD).digest("base64");
const XMLNS_SVG = 'xmlns="http://www.w3.org/2000/svg"';
const XMLNS_HTML = 'xmlns="http://www.w3.org/1999/xhtml"';
const withScriptSrc = (value) => withDirective("script-src", value);

export const pageHtml = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>csp</title><style>p{margin:0}</style></head><body>${body}</body></html>`;

export const corpus = [
  // Die geforderten Familien
  { name: "inline script", blocked: "script-src-elem", preflight: true, body: `<script>${PAYLOAD}</script>` },
  { name: "inline event handler", blocked: "script-src-attr", preflight: true, body: `<img src="/icon-192.png" onload="${PAYLOAD}" alt="">` },
  { name: "javascript: link, entity-encoded", blocked: "script-src-elem", preflight: true, click: "#go", body: `<a id="go" href="&#106;ava&Tab;script:void(${PAYLOAD})">go</a>` },
  { name: "foreign script", blocked: "script-src-elem", preflight: true, body: `<script src="${FOREIGN}/x.js"></script>` },
  { name: "data: font", blocked: "font-src", preflight: false, body: `<style>@font-face{font-family:x;src:url(data:font/woff2;base64,AAAA)}p{font-family:x}</style><p>text</p>` },
  { name: "SVG script href", blocked: "script-src-elem", preflight: true, body: `<svg><script href="${FOREIGN}/x.js"></script></svg>` },
  { name: "inline script in srcdoc", blocked: "script-src-elem", preflight: true, body: `<iframe srcdoc="&lt;script>${PAYLOAD}&lt;/script>"></iframe>` },

  // Umgehungen frueherer Runden
  { name: "inline script with data-src only", blocked: "script-src-elem", preflight: true, body: `<script data-src="${OK_SCRIPT}">${PAYLOAD}</script>` },
  { name: "SVG script href in srcdoc", blocked: "script-src-elem", preflight: true, body: `<iframe srcdoc="&lt;svg>&lt;script href='${FOREIGN}/x.js'>&lt;/script>&lt;/svg>"></iframe>` },
  { name: "SVG script, whitespace after the slash", blocked: "script-src-elem", preflight: true, body: `<svg><script / >${PAYLOAD}</script></svg>` },
  { name: "foreign port of the production host", blocked: "script-src-elem", preflight: true, body: `<script src="${PRODUCTION_ORIGIN}:444/x.js"></script>` },
  { name: "SVG image href", blocked: "img-src", preflight: false, body: `<svg><image href="${FOREIGN}/x.png" width="9" height="9"/></svg>` },
  { name: "srcset with an encoded comma", blocked: "img-src", preflight: false, body: `<img srcset="/icon-512.png 2x&#44; ${FOREIGN}/x.png 1x" alt="">` },
  { name: "alternate stylesheet", blocked: "style-src-elem", preflight: false, body: `<link rel="alternate stylesheet" title="x" href="${FOREIGN}/x.css">` },

  // Dieselben Fragen unter einer anderen Richtlinie. Ueber Host-Quellen urteilt nur der
  // Browser; ohne sie ist auch die eigene Skriptdatei entscheidbar (#247).
  { name: "script-src-elem wins over script-src", blocked: "script-src-elem", preflight: true, csp: withDirective("script-src-elem", "'none'"), body: `<script src="${OK_SCRIPT}"></script>` },
  { name: "host source with another port", blocked: "script-src-elem", preflight: false, csp: withDirective("script-src", `${FOREIGN}:443`), body: `<script src="${FOREIGN}:444/x.js"></script>` },
  { name: "host source with another path", blocked: "script-src-elem", preflight: false, csp: withDirective("script-src", `${FOREIGN}/assets/`), body: `<script src="${FOREIGN}/evil/x.js"></script>` },
  { name: "alternate stylesheet from an allowed host", blocked: null, preflight: false, loads: [`${FOREIGN}/x.css`], csp: withDirective("style-src", `'self' 'unsafe-inline' ${FOREIGN}`), body: `<link rel="alternate stylesheet" title="x" href="${FOREIGN}/x.css">` },

  // Erlaubtes: muss in beiden Schichten gruen sein; `ran` = so viele Skripte liefen wirklich.
  { name: "same-origin scripts, relative, absolute and in srcdoc", blocked: null, preflight: false, ran: 3, body: `<script src="${OK_SCRIPT}"></script><script src="${PRODUCTION_ORIGIN}${OK_SCRIPT}"></script><iframe srcdoc="&lt;script src='${PRODUCTION_ORIGIN}${OK_SCRIPT}'>&lt;/script>"></iframe>` },
  { name: "formaction on non-submitters", blocked: null, preflight: false, click: "#go", body: `<form><button id="go" type="button" formaction="javascript:${PAYLOAD}">go</button><input type="text" formaction="javascript:${PAYLOAD}"></form>` },
  { name: "data block, data: image, inline style, self-closed SVG script", blocked: null, preflight: false, body: `<script type="application/ld+json">{"a":1}</script><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><p style="color:red">a<b</p><svg><script/><text>t</text></svg><a href="${FOREIGN}/?a=1&b=2">x</a>` },

  // <template>, dessen Inhalt der Browser doch in die Seite setzt (#247)
  { name: "inline script in an open shadow root", blocked: "script-src-elem", preflight: true, body: `<div><template shadowrootmode="open">${INLINE}</template></div>` },
  { name: "event handler in a closed shadow root", blocked: "script-src-attr", preflight: true, body: `<div><template shadowrootmode="CLOSED"><img src="/icon-192.png" onload="${PAYLOAD}" alt=""></template></div>` },
  { name: "javascript: link in a shadow root", blocked: "script-src-elem", preflight: true, click: "#go", body: `<div><template shadowrootmode="open"><a id="go" href="javascript:void(${PAYLOAD})">go</a></template></div>` },
  { name: "shadow root in srcdoc", blocked: "script-src-elem", preflight: true, body: `<iframe srcdoc='<div><template shadowrootmode="open">${INLINE}</template></div>'></iframe>` },
  { name: "inline script in a template that patches a marker", blocked: "script-src-elem", preflight: true, body: `<div><?marker name="a"></div><template for="a">${INLINE}</template>` },
  { name: "inert templates", blocked: null, preflight: false, body: `<template>${INLINE}<img src="/icon-192.png" onload="${PAYLOAD}" alt=""><a href="javascript:x()">a</a></template><div><template shadowrootmode="none">${INLINE}</template></div>` },

  // Inline-Skripte unter anderen Richtlinien (#247)
  { name: "inline script, 'self' plus another keyword", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'wasm-unsafe-eval'"), body: INLINE },
  { name: "foreign script, 'self' plus another keyword", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'wasm-unsafe-eval'"), body: `<script src="${FOREIGN}/x.js"></script>` },
  { name: "inline script, host source", blocked: "script-src-elem", preflight: true, csp: withScriptSrc(`'self' ${FOREIGN}`), body: INLINE },
  { name: "inline script, only default-src", blocked: "script-src-elem", preflight: true, csp: productionCsp.replace("script-src 'self';", ""), body: INLINE },
  { name: "inline script, 'unsafe-inline' in script-src only", blocked: "script-src-elem", preflight: true, csp: `script-src-elem 'self'; ${withScriptSrc("'self' 'unsafe-inline'")}`, body: INLINE },
  { name: "inline script, 'unsafe-inline' switched off by a nonce", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'unsafe-inline' 'nonce-abc'"), body: INLINE },
  { name: "inline script, 'unsafe-inline' switched off by a hash", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'unsafe-inline' 'sha256-AAAA'"), body: INLINE },
  { name: "inline script, 'unsafe-inline' switched off by 'strict-dynamic'", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'unsafe-inline' 'strict-dynamic'"), body: INLINE },
  { name: "inline script, nonce in the wrong case", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'nonce-abc'"), body: `<script nonce="ABC">${PAYLOAD}</script>` },
  { name: "own script, 'strict-dynamic' ignores 'self'", blocked: "script-src-elem", preflight: true, csp: withScriptSrc("'self' 'strict-dynamic'"), body: `<script src="${OK_SCRIPT}"></script>` },
  { name: "speculation rules", blocked: "script-src-elem", preflight: true, body: `<script type="speculationrules">{"prefetch":[]}</script>` },
  { name: "speculation rules, allowed by their keyword", blocked: null, preflight: false, csp: withScriptSrc("'self' 'inline-speculation-rules'"), body: `<script type="speculationrules">{"prefetch":[]}</script>` },
  { name: "inline script, 'unsafe-inline' in any case", blocked: null, preflight: false, ran: 1, csp: withScriptSrc("'SELF' 'Unsafe-Inline'"), body: INLINE },
  { name: "inline script, script-src-elem 'unsafe-inline'", blocked: null, preflight: false, ran: 1, csp: withDirective("script-src-elem", "'unsafe-inline'"), body: INLINE },
  { name: "inline script, matching nonce", blocked: null, preflight: false, ran: 1, csp: withScriptSrc("'self' 'nonce-abc'"), body: `<script nonce="abc">${PAYLOAD}</script>` },
  { name: "inline script, matching hash", blocked: null, preflight: false, ran: 1, csp: withScriptSrc(`'self' 'sha256-${HASH}'`), body: INLINE },
  { name: "inline script, matching base64url hash", blocked: null, preflight: false, ran: 1, csp: withScriptSrc(`'self' 'sha256-${HASH.replaceAll("+", "-").replaceAll("/", "_")}'`), body: INLINE },
  { name: "foreign script, matching nonce", blocked: null, preflight: false, loads: [`${FOREIGN}/x.js`], csp: withScriptSrc("'self' 'nonce-abc'"), body: `<script nonce="abc" src="${FOREIGN}/x.js"></script>` },

  // Seiten, die nicht auf .html enden (#247)
  { name: ".htm page", blocked: "script-src-elem", preflight: true, file: "page.htm", raw: pageHtml(INLINE) },
  { name: ".HTML page", blocked: "script-src-elem", preflight: true, file: "PAGE.HTML", raw: pageHtml(INLINE) },
  { name: "UTF-16 page", blocked: "script-src-elem", preflight: true, raw: Buffer.from(`\ufeff${pageHtml(INLINE)}`, "utf16le") },
  { name: ".svg page", blocked: "script-src-elem", preflight: true, file: "page.svg", raw: `<svg ${XMLNS_SVG}>${INLINE}</svg>` },
  { name: ".svg page, namespace prefix and CDATA", blocked: "script-src-elem", preflight: true, file: "page.svg", raw: `<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:script><![CDATA[${PAYLOAD}]]></s:script></s:svg>` },
  { name: ".svg page, script after a self-closed script", blocked: "script-src-elem", preflight: true, ran: 1, file: "page.svg", raw: `<svg ${XMLNS_SVG}><foreignObject><script ${XMLNS_HTML} src="${OK_SCRIPT}"/><script ${XMLNS_HTML}>${PAYLOAD}</script></foreignObject></svg>` },
  { name: ".svg page, event handler", blocked: "script-src-attr", preflight: true, file: "page.svg", raw: `<svg ${XMLNS_SVG} onload="${PAYLOAD}"/>` },
  { name: ".svg page, href beats xlink:href", blocked: "script-src-elem", preflight: true, click: "#go", file: "page.svg", raw: `<svg ${XMLNS_SVG} xmlns:xlink="http://www.w3.org/1999/xlink"><a href="javascript:void(${PAYLOAD})" xlink:href="/"><rect id="go" width="50" height="50"/></a></svg>` },
  { name: ".svg page, script before a syntax error", blocked: "script-src-elem", preflight: true, file: "page.svg", raw: `<svg ${XMLNS_SVG}>${INLINE}<g></svg>` },
  { name: ".svg page, script from an entity", blocked: "script-src-elem", preflight: true, file: "page.svg", raw: `<!DOCTYPE svg [<!ENTITY s "<script xmlns='http://www.w3.org/2000/svg'>${PAYLOAD}</script>">]><svg ${XMLNS_SVG}>&s;</svg>` },
  { name: ".svg page, handler from an attribute default", blocked: "script-src-attr", preflight: true, file: "page.svg", raw: `<!DOCTYPE svg [<!ATTLIST svg onload CDATA "${PAYLOAD}">]><svg ${XMLNS_SVG}/>` },
  { name: ".xhtml page", blocked: "script-src-elem", preflight: true, file: "page.xhtml", raw: `<html ${XMLNS_HTML}><body>${INLINE}</body></html>` },
  { name: ".xml page", blocked: "script-src-elem", preflight: true, file: "page.xml", raw: `<r><script ${XMLNS_HTML}>${PAYLOAD}</script></r>` },
  { name: ".svg page with an own script and a foreign vocabulary", blocked: null, preflight: false, ran: 1, file: "page.svg", raw: `<?xml version="1.0"?><svg ${XMLNS_SVG}><style>g{fill:red}</style><script href="${OK_SCRIPT}"/><x:script xmlns:x="urn:x" onload="a">${PAYLOAD}</x:script></svg>` },
];
