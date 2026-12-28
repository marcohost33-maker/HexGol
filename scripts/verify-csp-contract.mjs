// Schnelle CSP-Vorpruefung des erzeugten Buendels (#163, #176). Teil von `npm run build`.
//
// Sie ist NICHT der CSP-Vertrag. Ob der Browser unter der Produktionsrichtlinie etwas
// blockiert, entscheidet Chromium in tests/e2e/csp-runtime.spec.ts (Pflicht-Check `e2e`).
// Hier steht nur, was ohne Browser eindeutig ist oder was ein Seitenaufruf nicht zeigt
// (ein javascript:-Link faellt erst beim Klick auf, eine zu weite Richtlinie nie):
//
//   1. Inline-Skripte, Inline-Event-Handler, javascript:-Ziele, fremde Skriptquellen
//      in jeder HTML-Datei des Buendels.
//   2. Erlaubnisse in dist/_headers, die die Ausgabe nicht braucht, und font-src 'self'.
//   3. Fremde Schrift-Hosts in irgendeiner Textdatei (#163).
//
// Markup liest parse5, URLs liest `URL`, _headers liest der Header-Server. Bitte keine
// Regeln fuer weitere Direktiven, Listen-Attribute oder Host-Quellen ergaenzen: vier
// Runden davon haben je eine neue Umgehung erzeugt (#176). Solche Faelle gehoeren als
// Seite nach tests/csp-corpus.mjs, wo der Browser urteilt.
//
// Aufruf: node scripts/verify-csp-contract.mjs [dist-Verzeichnis]
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { parse } from "parse5";
import { buildSnapshot, PRODUCTION_ORIGIN } from "./serve-dist-with-headers.mjs";

const SVG_NS = "http://www.w3.org/2000/svg";
const REMOTE_FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
// Typen, deren Inline-Rumpf script-src unterliegt: die JavaScript-MIME-Typen des
// WHATWG-Standards und die Skript-Arten ohne MIME-Typ. Alles andere ist ein Datenblock.
const SCRIPT_TYPE = /^(?:|module|importmap|speculationrules|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;
// Attribute, deren URL beim Klicken, Absenden oder Laden navigiert.
const NAVIGATION = { a: "href", area: "href", form: "action", iframe: "src", frame: "src", button: "formaction", input: "formaction" };
// formaction wirkt nur an Absende-Knoepfen; <button> ist ohne gueltigen Typ einer.
const isSubmitter = (tag, type) => (tag === "button" ? !/^(?:button|reset)$/i.test(type) : /^(?:submit|image)$/i.test(type));

const failures = [];
const fail = (message) => failures.push(message);
const parseUrl = (value) => (URL.canParse(value, PRODUCTION_ORIGIN) ? new URL(value, PRODUCTION_ORIGIN) : null);

const { assets, headers } = buildSnapshot(process.argv[2] ?? resolve(import.meta.dirname, "../dist"));

const policy = new Map();
for (const part of headers.get("Content-Security-Policy").split(";")) {
  const [name, ...sources] = part.trim().split(/\s+/);
  // Bei doppelten Direktiven gilt im Browser die erste.
  if (name && !policy.has(name.toLowerCase())) policy.set(name.toLowerCase(), sources.join(" "));
}
const allowsInline = (name) => (policy.get(name) ?? "").includes("'unsafe-inline'");
// Nur gegen genau 'self' ist "fremde Quelle" ohne CSP-Quellenvergleich entscheidbar.
const scriptsSelfOnly = (policy.get("script-src-elem") ?? policy.get("script-src")) === "'self'";

const count = { elements: 0, scripts: 0, inlineScripts: 0, inlineStyles: 0 };

function inspect(node, where) {
  if (node.tagName) {
    count.elements += 1;
    const tag = node.tagName;
    const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));

    for (const name of attrs.keys()) {
      if (/^on[a-z]+$/.test(name)) fail(`${where}: inline event handler <${tag} ${name}>`);
    }

    const target = NAVIGATION[tag];
    if (
      attrs.has(target) && parseUrl(attrs.get(target))?.protocol === "javascript:" &&
      (target !== "formaction" || isSubmitter(tag, attrs.get("type") ?? ""))
    ) fail(`${where}: javascript: target <${tag} ${target}>`);

    if (tag === "script") {
      count.scripts += 1;
      const source = attrs.get(node.namespaceURI === SVG_NS ? "href" : "src");
      if (source === undefined) {
        const body = node.childNodes.map((child) => child.value ?? "").join("");
        if (body && SCRIPT_TYPE.test((attrs.get("type") ?? "").trim())) {
          count.inlineScripts += 1;
          if (scriptsSelfOnly) fail(`${where}: inline <script>: ${JSON.stringify(body.trim().slice(0, 60))}`);
        }
      } else if (scriptsSelfOnly && (parseUrl(source)?.origin ?? PRODUCTION_ORIGIN) !== PRODUCTION_ORIGIN) {
        fail(`${where}: foreign script source ${source}`);
      }
    }
    if (tag === "style") count.inlineStyles += 1;
    if (tag === "iframe" && attrs.has("srcdoc")) inspect(parse(attrs.get("srcdoc")), `${where} iframe[srcdoc]`);
  }
  for (const child of node.childNodes ?? []) inspect(child, where);
}

for (const [path, bytes] of assets) {
  if (path.endsWith(".html")) inspect(parse(bytes.toString("utf8")), path);
  for (const host of REMOTE_FONT_HOSTS) {
    if (bytes.includes(host)) fail(`${path}: remote font origin ${host}`);
  }
}

if (policy.get("font-src") !== "'self'") fail(`font-src must be exactly 'self', found: ${policy.get("font-src")}`);
if (!policy.has("script-src")) fail("CSP has no script-src directive");
if (allowsInline("script-src") && count.inlineScripts === 0) fail("script-src allows 'unsafe-inline' but the output has no inline script");
if (allowsInline("style-src") && count.inlineStyles === 0) fail("style-src allows 'unsafe-inline' but the output has no <style> block");

for (const message of failures) console.error(`[csp-preflight] FAIL: ${message}`);
// AssertionError statt process.exit: so ist "geurteilt" von "abgestuerzt" unterscheidbar.
assert.equal(failures.length, 0, `[csp-preflight] ${failures.length} violation(s), see above`);
console.log(`[csp-preflight] OK ${Object.entries(count).map(([key, value]) => `${key}=${value}`).join(" ")}`);
