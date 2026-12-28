// Gemeinsamer Korpus fuer beide CSP-Schichten (#176).
//
//   blocked    Direktive, die Chromium melden MUSS; null = kein einziger Verstoss.
//   loads      fremde Adressen, die der Browser wirklich anfordern muss (sonst keine).
//   preflight  true, wenn schon scripts/verify-csp-contract.mjs den Build rot macht.
//
// tests/unit/csp-contract-guard.test.js prueft die Spalte `preflight`,
// tests/e2e/csp-runtime.spec.ts die Spalte `blocked` im echten Browser. Eine Vorpruefung,
// die etwas verwirft, das der Browser erlaubt, faellt damit auf (und umgekehrt).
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

  // Dieselben Fragen unter einer anderen Richtlinie: hier urteilt nur der Browser.
  { name: "script-src-elem wins over script-src", blocked: "script-src-elem", preflight: false, csp: withDirective("script-src-elem", "'none'"), body: `<script src="${OK_SCRIPT}"></script>` },
  { name: "host source with another port", blocked: "script-src-elem", preflight: false, csp: withDirective("script-src", `${FOREIGN}:443`), body: `<script src="${FOREIGN}:444/x.js"></script>` },
  { name: "host source with another path", blocked: "script-src-elem", preflight: false, csp: withDirective("script-src", `${FOREIGN}/assets/`), body: `<script src="${FOREIGN}/evil/x.js"></script>` },
  { name: "alternate stylesheet from an allowed host", blocked: null, preflight: false, loads: [`${FOREIGN}/x.css`], csp: withDirective("style-src", `'self' 'unsafe-inline' ${FOREIGN}`), body: `<link rel="alternate stylesheet" title="x" href="${FOREIGN}/x.css">` },

  // Erlaubtes: muss in beiden Schichten gruen sein; `ran` = so viele Skripte liefen wirklich.
  { name: "same-origin scripts, relative, absolute and in srcdoc", blocked: null, preflight: false, ran: 3, body: `<script src="${OK_SCRIPT}"></script><script src="${PRODUCTION_ORIGIN}${OK_SCRIPT}"></script><iframe srcdoc="&lt;script src='${PRODUCTION_ORIGIN}${OK_SCRIPT}'>&lt;/script>"></iframe>` },
  { name: "formaction on non-submitters", blocked: null, preflight: false, click: "#go", body: `<form><button id="go" type="button" formaction="javascript:${PAYLOAD}">go</button><input type="text" formaction="javascript:${PAYLOAD}"></form>` },
  { name: "data block, data: image, inline style, self-closed SVG script", blocked: null, preflight: false, body: `<script type="application/ld+json">{"a":1}</script><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><p style="color:red">a<b</p><svg><script/><text>t</text></svg><a href="${FOREIGN}/?a=1&b=2">x</a>` },
];

export const pageHtml = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>csp</title><style>p{margin:0}</style></head><body>${body}</body></html>`;
