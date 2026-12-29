// Seitenbericht (#247): ohne Ergebnis fuer genau diese Bytes gilt eine Seite als ungeprueft.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pageHtml, productionCsp } from "../csp-corpus.mjs";

const script = resolve(import.meta.dirname, "../../scripts/csp-page-report.mjs");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const INDEX = pageHtml("");

const result = (path, content, status) => ({
  tests: [{ status, annotations: [{ type: "csp-page", description: `${path} sha256=${createHash("sha256").update(content).digest("hex")}` }] }],
});

function runReport(specs, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ghx-pages-"));
  try {
    const dist = { "index.html": INDEX, "icon.svg": SVG, _headers: `/*\n  Content-Security-Policy: ${productionCsp}\n`, "a.js": "", ...files };
    for (const [name, content] of Object.entries(dist)) writeFileSync(join(dir, name), content);
    // Verschachtelt wie im echten Bericht: Datei > describe > describe > Test.
    const report = join(dir, "report.json");
    if (specs) writeFileSync(report, JSON.stringify({ suites: [{ specs: [], suites: [{ suites: [{ specs }] }] }] }));
    const run = spawnSync(process.execPath, [script, dir, report], { encoding: "utf8" });
    return { status: run.status, out: run.stdout + run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const bothPassed = [result("index.html", INDEX, "expected"), result("icon.svg", SVG, "expected")];

describe("CSP page report (#247)", () => {
  it("passes when every page has both results", () => {
    const { status, out } = runReport(bothPassed);
    expect(out).toMatch(/index\.html sha256=\w{12} preflight=passed browser=passed\n/);
    expect(out).toMatch(/icon\.svg sha256=\w{12} preflight=passed browser=passed\n/);
    expect(out).not.toContain("a.js");
    expect(status, out).toBe(0);
  });

  it.each([
    ["has no browser result", [bothPassed[0]], "UNCHECKED"],
    ["was tested with other bytes", [bothPassed[0], result("icon.svg", `${SVG} `, "expected")], "UNCHECKED"],
    ["was skipped", [bothPassed[0], result("icon.svg", SVG, "skipped")], "UNCHECKED"],
    ["failed", [bothPassed[0], result("icon.svg", SVG, "unexpected")], "FAILED"],
    ["failed in one of two projects", [...bothPassed, result("icon.svg", SVG, "unexpected")], "FAILED"],
  ])("exits 1 when a page %s", (_name, specs, state) => {
    const { status, out } = runReport(specs);
    expect(out).toContain(`browser=${state}\n`);
    expect(out).toMatch(/index\.html .* browser=passed\n/);
    expect(status).toBe(1);
  });

  it("marks every page as unchecked without a browser report", () => {
    const { status, out } = runReport(null);
    expect(out.match(/browser=UNCHECKED/g)).toHaveLength(2);
    expect(status).toBe(1);
  });

  it("keeps a pass on retry visible", () => {
    const { status, out } = runReport([bothPassed[0], result("icon.svg", SVG, "flaky")]);
    expect(out).toContain("browser=passed on retry");
    expect(status).toBe(0);
  });

  it("exits 1 when the pre-flight rejects something no page is to blame for", () => {
    const csp = productionCsp.replace(/font-src [^;]*/, "font-src 'self' data:");
    expect(csp).not.toBe(productionCsp);
    const { status, out } = runReport(bothPassed, { _headers: `/*\n  Content-Security-Policy: ${csp}\n` });
    expect(out).toMatch(/index\.html sha256=\w{12} preflight=passed browser=passed\n/);
    expect(out).toContain("[csp-pages] pre-flight FAILED (exit 1)");
    expect(out).not.toContain("OK, every shipped page");
    expect(status, out).toBe(1);
  });

  it("names the page the pre-flight rejects", () => {
    const { status, out } = runReport(bothPassed, { "about.htm": pageHtml("<script>x()</script>") });
    expect(out).toMatch(/about\.htm sha256=\w{12} preflight=FAILED browser=UNCHECKED\n/);
    expect(status).toBe(1);
  });
});
