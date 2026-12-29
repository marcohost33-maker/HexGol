// Schnelle CSP-Vorpruefung des erzeugten Buendels (#163, #176). Teil von `npm run build`.
//
// Sie ist NICHT der CSP-Vertrag. Ob der Browser unter der Produktionsrichtlinie etwas
// blockiert, entscheidet Chromium in tests/e2e/csp-runtime.spec.ts (Pflicht-Check `e2e`).
// Hier steht nur, was ohne Browser eindeutig ist oder was ein Seitenaufruf nicht zeigt
// (ein javascript:-Link faellt erst beim Klick auf, eine zu weite Richtlinie nie):
//
//   1. Inline-Skripte und Skriptquellen, die die Richtlinie nicht erlaubt, dazu jeden
//      Inline-Event-Handler und jedes javascript:-Ziel -- auf jeder Seite des Buendels:
//      HTML, SVG, XHTML und XML (documentKind). Unbekannte Dateitypen sind rot (#247).
//   2. Erlaubnisse in dist/_headers, die die Ausgabe nicht braucht, und font-src 'self'.
//   3. Fremde Schrift-Hosts in irgendeiner Textdatei (#163).
//
// HTML liest parse5, XML liest saxes, URLs liest `URL`, _headers liest der Header-Server.
// Bitte keine Regeln fuer weitere Direktiven, Listen-Attribute oder Host-Quellen ergaenzen: vier
// Runden davon haben je eine neue Umgehung erzeugt (#176). Solche Faelle gehoeren als
// Seite nach tests/csp-corpus.mjs, wo der Browser urteilt.
//
// Aufruf: node scripts/verify-csp-contract.mjs [dist-Verzeichnis]
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { parse } from "parse5";
import { SaxesParser } from "saxes";
import { buildSnapshot, documentKind, knownContentType, PRODUCTION_ORIGIN } from "./serve-dist-with-headers.mjs";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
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
  if (name && !policy.has(name.toLowerCase())) policy.set(name.toLowerCase(), sources);
}
// Schluesselwoerter gelten in jeder Schreibweise, Nonce- und Hash-Werte nur genau.
const has = (sources, keyword) => (sources ?? []).some((source) => source.toLowerCase() === keyword);
const NONCE = /^'nonce-([\w+/-]+={0,2})'$/i;
const HASH = /^'(sha256|sha384|sha512)-([\w+/-]+={0,2})'$/i;

// Was fuer <script> gilt; undefined = keine Direktive, also alles erlaubt.
const scriptSources = policy.get("script-src-elem") ?? policy.get("script-src") ?? policy.get("default-src");
const matchesNonce = (attrs) => scriptSources.some((source) => NONCE.test(source) && NONCE.exec(source)[1] === attrs.get("nonce"));

// CSP3 "Does element match source list": Nonce oder Hash passt, sonst 'unsafe-inline' --
// und das gilt nicht mehr, sobald irgendein Nonce, ein Hash oder 'strict-dynamic' da ist.
function allowsInlineScript(attrs, body) {
  if (!scriptSources || matchesNonce(attrs)) return true;
  const matchesHash = scriptSources.some((source) => {
    const [, algorithm, value] = HASH.exec(source) ?? [];
    return algorithm && createHash(algorithm.toLowerCase()).update(body).digest("base64") === value.replaceAll("-", "+").replaceAll("_", "/");
  });
  if (matchesHash) return true;
  if (/^speculationrules$/i.test(attrs.get("type")) && has(scriptSources, "'inline-speculation-rules'")) return true;
  return has(scriptSources, "'unsafe-inline'") && !has(scriptSources, "'strict-dynamic'") &&
    !scriptSources.some((source) => NONCE.test(source) || HASH.test(source));
}

// Mit einer Host- oder Schema-Quelle urteilt nur der Browser; das gilt hier als erlaubt.
// Sonst zaehlt 'self', und auch das nicht mehr unter 'strict-dynamic'.
function allowsScriptUrl(attrs, url) {
  if (!scriptSources || matchesNonce(attrs)) return true;
  const integrity = attrs.get("integrity")?.trim().split(/\s+/) ?? [];
  if (integrity.length && integrity.every((hash) => scriptSources.includes(`'${hash}'`))) return true;
  if (has(scriptSources, "'strict-dynamic'")) return false;
  if (scriptSources.some((source) => !source.startsWith("'"))) return true;
  return has(scriptSources, "'self'") && url.origin === PRODUCTION_ORIGIN;
}

// XML in derselben Baumform wie parse5. Entities und Attributvorgaben aus der DTD kennt
// saxes nicht, Chromium fuehrt sie aus: solche Dateien sind nicht beurteilbar, also rot.
function parseXml(source) {
  if (/<!(?:ENTITY|ATTLIST)\b/.test(source)) throw new Error("declares entities or attribute defaults");
  const document = { childNodes: [] };
  const open = [document];
  const add = (node) => open.at(-1).childNodes.push(node);
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", (error) => { throw error; });
  parser.on("opentag", ({ local, uri, attributes }) => {
    const attrs = Object.values(attributes).map((attr) => ({ name: attr.local, namespace: attr.uri || undefined, value: attr.value }));
    const node = { tagName: local, namespaceURI: uri, attrs, childNodes: [] };
    add(node);
    open.push(node);
  });
  parser.on("closetag", () => open.pop());
  for (const type of ["text", "cdata"]) parser.on(type, (value) => add({ value }));
  parser.write(source).close();
  return document;
}

// UTF-8 oder rot: eine UTF-16-Seite liefe im Browser und saehe hier leer aus.
const decode = (bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

const count = { elements: 0, scripts: 0, inlineScripts: 0, inlineStyles: 0 };

function inspect(node, where) {
  // Fremde Vokabulare in XML und MathML fuehren nichts aus.
  if (node.tagName && [HTML_NS, SVG_NS].includes(node.namespaceURI)) {
    count.elements += 1;
    const tag = node.tagName;
    // In SVG gewinnt href gegen xlink:href, egal in welcher Reihenfolge.
    const attrs = new Map([XLINK_NS, undefined].flatMap((namespace) =>
      node.attrs.filter((attr) => attr.namespace === namespace).map(({ name, value }) => [name, value])));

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
          if (!allowsInlineScript(attrs, body)) fail(`${where}: inline <script>: ${JSON.stringify(body.trim().slice(0, 60))}`);
        }
      } else {
        // Eine unlesbare Adresse fordert der Browser gar nicht erst an.
        const url = parseUrl(source);
        if (url && !allowsScriptUrl(attrs, url)) fail(`${where}: ${url.origin === PRODUCTION_ORIGIN ? "own" : "foreign"} script source ${source}`);
      }
    }
    if (tag === "style") count.inlineStyles += 1;
    if (tag === "iframe" && attrs.has("srcdoc")) inspect(parse(attrs.get("srcdoc")), `${where} iframe[srcdoc]`);
    // parse5 legt den Inhalt von <template> in node.content ab. Er ist inert, ausser der
    // Browser setzt ihn in die Seite: als Schattenbaum oder ueber `for` an einer Marke.
    if (node.content && (/^(?:open|closed)$/i.test(attrs.get("shadowrootmode")) || attrs.has("for"))) {
      inspect(node.content, `${where} <template>`);
    }
  }
  for (const child of node.childNodes ?? []) inspect(child, where);
}

for (const [path, bytes] of assets) {
  const kind = documentKind(path);
  const before = failures.length;
  for (const host of REMOTE_FONT_HOSTS) {
    if (bytes.includes(host)) fail(`${path}: remote font origin ${host}`);
  }
  if (kind) {
    try {
      inspect((kind === "html" ? parse : parseXml)(decode(bytes)), path);
    } catch (error) {
      fail(`${path}: cannot be judged as ${kind}: ${error.message}`);
    }
    // scripts/csp-page-report.mjs liest diese Zeile.
    console.log(`[csp-preflight] page ${path}: ${failures.length === before ? "ok" : "FAIL"}`);
  } else if (!knownContentType(path) && !["_headers", "_redirects"].includes(path)) {
    fail(`${path}: unknown file type, add it to MIME in scripts/serve-dist-with-headers.mjs`);
  }
}

const fontSources = policy.get("font-src")?.join(" ");
if (fontSources !== "'self'") fail(`font-src must be exactly 'self', found: ${fontSources}`);
if (!policy.has("script-src")) fail("CSP has no script-src directive");
for (const name of ["script-src", "script-src-elem"]) {
  if (has(policy.get(name), "'unsafe-inline'") && count.inlineScripts === 0) fail(`${name} allows 'unsafe-inline' but the output has no inline script`);
}
if (has(policy.get("style-src"), "'unsafe-inline'") && count.inlineStyles === 0) fail("style-src allows 'unsafe-inline' but the output has no <style> block");

for (const message of failures) console.error(`[csp-preflight] FAIL: ${message}`);
// AssertionError statt process.exit: so ist "geurteilt" von "abgestuerzt" unterscheidbar.
assert.equal(failures.length, 0, `[csp-preflight] ${failures.length} violation(s), see above`);
console.log(`[csp-preflight] OK ${Object.entries(count).map(([key, value]) => `${key}=${value}`).join(" ")}`);
