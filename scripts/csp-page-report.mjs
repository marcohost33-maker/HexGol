// Which shipped page has which CSP result? (#247)
//
// Lists every page in dist/ with the verdict of both checks. A page without a result for
// exactly these bytes is UNCHECKED, whatever the reason: test filtered out, skipped, run
// aborted, or dist/ rebuilt after the run. Exit 0 only if every page passed both checks.
//
// Usage: node scripts/csp-page-report.mjs <dist directory> <Playwright JSON report>
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSnapshot, documentKind } from "./serve-dist-with-headers.mjs";

const UNCHECKED = "UNCHECKED";

// Playwright marks a flaky test as passed after a retry; the report keeps the difference.
const BROWSER = { expected: "passed", flaky: "passed on retry", unexpected: "FAILED" };

function browserResults(reportPath) {
  const results = new Map();
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, "utf8"));
  } catch (error) {
    console.error(`[csp-pages] no usable browser report: ${error.message}`);
    return results;
  }
  const visit = (suite) => {
    for (const { tests } of suite.specs ?? []) {
      for (const { annotations, status } of tests) {
        for (const { type, description } of annotations) {
          if (type !== "csp-page") continue;
          // Several projects may open the same page: the worst result counts.
          results.set(description, [...(results.get(description) ?? []), BROWSER[status] ?? UNCHECKED]);
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return results;
}

const worst = (list = []) => [UNCHECKED, BROWSER.unexpected, BROWSER.flaky].find((state) => list.includes(state)) ?? list[0] ?? UNCHECKED;

const [distDir, reportPath] = process.argv.slice(2);
if (!distDir || !reportPath) throw new Error("usage: csp-page-report.mjs <dist directory> <Playwright JSON report>");

const browser = browserResults(reportPath);
const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "verify-csp-contract.mjs"), distDir], { encoding: "utf8" });
const preflight = stdout.split("\n");

let bad = 0;
let failedPages = 0;
for (const [path, bytes] of buildSnapshot(distDir).assets) {
  if (!documentKind(path)) continue;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const verdict = { ok: "passed", FAIL: "FAILED" };
  const line = preflight.find((entry) => entry.startsWith(`[csp-preflight] page ${path}: `));
  const row = { preflight: verdict[line?.split(": ").at(-1)] ?? UNCHECKED, browser: worst(browser.get(`${path} sha256=${sha256}`)) };
  if (!Object.values(row).every((state) => state.startsWith("passed"))) bad += 1;
  if (row.preflight === verdict.FAIL) failedPages += 1;
  console.log(`[csp-pages] ${path} sha256=${sha256.slice(0, 12)} preflight=${row.preflight} browser=${row.browser}`);
}
// The pre-flight also rejects things no single page is to blame for, such as a wrong font-src.
if (status !== 0) console.log(`[csp-pages] pre-flight FAILED (exit ${status}), ${failedPages} page(s) named\n${stderr.trimEnd()}`);
if (bad) console.log(`[csp-pages] ${bad} page(s) failed or UNCHECKED`);
if (!bad && status === 0) console.log("[csp-pages] OK, every shipped page has both results");
process.exitCode = bad || status !== 0 ? 1 : 0;
