// Pruefung der CSP-Vorpruefung (#168, #176): der echte Prozess mit echtem Exit-Code
// gegen ein kleines dist/ im Temp-Verzeichnis. Die Faelle stehen in tests/csp-corpus.mjs;
// dieselben Seiten beurteilt Chromium in tests/e2e/csp-runtime.spec.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { corpus, pageHtml, productionCsp } from "../csp-corpus.mjs";

const root = resolve(import.meta.dirname, "../..");
const guard = join(root, "scripts/verify-csp-contract.mjs");

function runGuard(body = "", { csp = productionCsp, headers = `/*\n  Content-Security-Policy: ${csp}\n`, html = pageHtml(body), files = {} } = {}) {
  const dist = mkdtempSync(join(tmpdir(), "ghx-csp-"));
  try {
    for (const [name, content] of Object.entries({ "index.html": html, _headers: headers, ...files })) {
      if (content !== null) writeFileSync(join(dist, name), content);
    }
    const run = spawnSync(process.execPath, [guard, dist], { encoding: "utf8" });
    return { status: run.status, out: run.stdout + run.stderr };
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
}

describe("CSP pre-flight (#176)", () => {
  it.each(corpus)("$name -> red: $preflight", ({ body, csp, preflight }) => {
    const { status, out } = runGuard(body, { csp });
    // "FAIL:" unterscheidet ein Urteil von einem Absturz.
    expect(/\[csp-preflight\] FAIL: /.test(out), out).toBe(preflight);
    expect(status, out).toBe(preflight ? 1 : 0);
  });

  it("never rejects what the browser allows", () => {
    expect(corpus.filter(({ blocked, preflight }) => preflight && !blocked)).toEqual([]);
  });

  it.each([
    ["javascript: on a submit button", `<form><button formaction="javascript:x()">b</button></form>`],
    ["javascript: on an image submitter", `<form><input type="image" alt="" formaction="javascript:x()"></form>`],
    ["javascript: on an SVG link", `<svg><a xlink:href="javascript:x()"><text>t</text></a></svg>`],
    ["javascript: inside srcdoc", `<iframe srcdoc="&lt;a href='javascript:x()'>a&lt;/a>"></iframe>`],
    ["unterminated inline script", "<script>window.__boot=1"],
    ["legacy JavaScript MIME type", `<script type="text/JavaScript1.5">x()</script>`],
  ])("rejects %s", (_name, body) => {
    const { status, out } = runGuard(body);
    expect(out).toContain("[csp-preflight] FAIL: index.html");
    expect(status).toBe(1);
  });

  it("checks every HTML file, not only index.html", () => {
    const { status, out } = runGuard("", { files: { "about.html": pageHtml("<script>x()</script>") } });
    expect(out).toContain("FAIL: about.html: inline <script>");
    expect(status).toBe(1);
  });

  it("finds a remote font host in any file", () => {
    const { status, out } = runGuard("", { files: { "late.js": "import('https://fonts.gstatic.com/x')" } });
    expect(out).toContain("FAIL: late.js: remote font origin");
    expect(status).toBe(1);
  });

  it.each([
    ["script-src 'unsafe-inline' without need", productionCsp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"), "script-src allows 'unsafe-inline'"],
    ["a wider font-src", productionCsp.replace("font-src 'self'", "font-src 'self' data:"), "font-src must be exactly 'self'"],
    ["a missing script-src", productionCsp.replace("script-src 'self';", ""), "no script-src directive"],
  ])("rejects a policy with %s", (_name, csp, message) => {
    expect(csp).not.toBe(productionCsp);
    const { status, out } = runGuard("", { csp });
    expect(out).toContain(message);
    expect(status).toBe(1);
  });

  it("rejects style-src 'unsafe-inline' without a <style> block", () => {
    const { status, out } = runGuard("", { html: "<!doctype html><p>x</p>" });
    expect(out).toContain("style-src allows 'unsafe-inline'");
    expect(status).toBe(1);
  });

  it.each([
    ["_headers is missing", { headers: null }, "missing dist/_headers"],
    ["_headers carries no CSP", { headers: "/*\n  X-Frame-Options: DENY\n" }, "missing wildcard CSP"],
    ["index.html is missing", { html: null }, "missing dist/index.html"],
  ])("fails closed when %s", (_name, options, message) => {
    const { status, out } = runGuard("", options);
    expect(out).toContain(message);
    expect(status).not.toBe(0);
  });

  it("declares parse5 directly and installs exactly one version (#181)", () => {
    const read = (name) => JSON.parse(readFileSync(join(root, name), "utf8"));
    expect(read("package.json").devDependencies).toHaveProperty("parse5");
    const installed = Object.keys(read("package-lock.json").packages).filter((path) => path.endsWith("node_modules/parse5"));
    expect(installed).toEqual(["node_modules/parse5"]);
  });
});
