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
  // Die Seite liegt neben einer sauberen index.html: der Befund muss SIE nennen.
  it.each(corpus)("$name -> red: $preflight", ({ body, csp, preflight, file = "page.html", raw = pageHtml(body) }) => {
    const { status, out } = runGuard("", { csp, files: { [file]: raw } });
    // "FAIL:" unterscheidet ein Urteil von einem Absturz.
    expect(out.includes(`[csp-preflight] FAIL: ${file}`), out).toBe(preflight);
    expect(status, out).toBe(preflight ? 1 : 0);
    expect(out, "verdict per page").toContain(`[csp-preflight] page ${file}: ${preflight ? "FAIL" : "ok"}\n`);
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

  it.each(["page.svgz", "page.mht", ".htaccess"])("rejects %s: nobody knows whether it is a page (#247)", (name) => {
    const { status, out } = runGuard("", { files: { [name]: "x" } });
    expect(out).toContain(`FAIL: ${name}: unknown file type`);
    expect(status).toBe(1);
  });

  it("accepts the file types the build ships besides pages", () => {
    const files = Object.fromEntries(["LICENSE", "a.js", "a.json", "a.png", "a.webmanifest", "a.txt"].map((name) => [name, "<script>x()</script>"]));
    const { status, out } = runGuard("", { files });
    expect(status, out).toBe(0);
    expect(out.match(/page .*/g)).toEqual(["page index.html: ok"]);
  });

  it("finds a remote font host in any file", () => {
    const { status, out } = runGuard("", { files: { "late.js": "import('https://fonts.gstatic.com/x')" } });
    expect(out).toContain("FAIL: late.js: remote font origin");
    expect(status).toBe(1);
  });

  it("counts a remote font host against the page that names it", () => {
    const { out } = runGuard("", { files: { "about.html": pageHtml("<!-- fonts.gstatic.com -->") } });
    expect(out).toContain("page about.html: FAIL\n");
    expect(out).toContain("page index.html: ok\n");
  });

  it("rejects script-src-elem 'unsafe-inline' without need (#247)", () => {
    const { status, out } = runGuard("", { csp: `script-src-elem 'self' 'unsafe-inline'; ${productionCsp}` });
    expect(out).toContain("script-src-elem allows 'unsafe-inline'");
    expect(status).toBe(1);
  });

  it("allows a foreign script whose integrity hash the policy lists", () => {
    const body = `<script crossorigin integrity="sha256-AAAA" src="https://cdn.example/x.js"></script>`;
    const withHash = productionCsp.replace("script-src 'self'", "script-src 'self' 'sha256-AAAA'");
    expect(runGuard(body, { csp: withHash }).status).toBe(0);
    expect(runGuard(body).out).toContain("foreign script source");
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

  it.each(["parse5", "saxes"])("declares %s directly and installs exactly one version (#181)", (name) => {
    const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
    expect(read("package.json").devDependencies).toHaveProperty(name);
    const { packages } = read("package-lock.json");
    expect(packages[""].devDependencies[name]).toBe(read("package.json").devDependencies[name]);
    expect(Object.keys(packages).filter((path) => path.endsWith(`node_modules/${name}`))).toEqual([`node_modules/${name}`]);
  });
});
