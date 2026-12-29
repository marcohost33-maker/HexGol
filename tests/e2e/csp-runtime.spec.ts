import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { buildSnapshot, documentKind, knownContentType, PRODUCTION_ORIGIN } from "../../scripts/serve-dist-with-headers.mjs";
import { corpus, OK_SCRIPT, pageHtml, productionCsp } from "../csp-corpus.mjs";

// CSP acceptance oracle (#176): Chromium decides, not a re-implementation of CSP.
//
// Pages are opened under the real origin https://golhex.pages.dev so that 'self' means what
// it means live. Nothing leaves the machine: every request is intercepted, own paths are
// answered by the header server from playwright.config.ts (bytes and headers of dist/),
// foreign hosts get an empty stub.
//
// Violations are collected twice, as `securitypolicyviolation` events of every frame and as
// console messages. After each page a sentinel violation has to arrive on both channels;
// without it, "zero violations" could also mean that nobody was listening.
//
// Scope: what a page does on load. See docs/security/CSP_RUNTIME_ORACLE.md.

const SENTINEL = "https://csp-sentinel.invalid/";
const CONTROL = "/__csp/";

type Control = { content: string | Buffer; csp?: string };

async function openUnderProductionCsp(page: Page, baseURL: string, path: string, control?: Control) {
  const events: string[] = [];
  const messages: string[] = [];
  const foreign: string[] = [];

  await page.exposeBinding("__cspReport", (_source, violation: string) => events.push(violation));
  await page.addInitScript(() => {
    addEventListener("securitypolicyviolation", (event) => {
      (globalThis as unknown as { __cspReport(v: string): void }).__cspReport(`${event.effectiveDirective} ${event.blockedURI}`);
    }, true);
  });
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) messages.push(message.text());
  });

  await page.context().route(() => true, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== PRODUCTION_ORIGIN) {
      foreign.push(url.href);
      await route.fulfill({ status: 200, body: "" });
      return;
    }
    const isControl = control && (url.pathname === path || url.pathname === OK_SCRIPT);
    const response = await route.fetch({ url: new URL(isControl ? "/" : url.pathname, baseURL).href });
    if (!isControl) {
      await route.fulfill({ response });
      return;
    }
    const isScript = url.pathname === OK_SCRIPT;
    const headers = { ...response.headers(), "content-type": knownContentType(url.pathname)! };
    if (control.csp) headers["content-security-policy"] = control.csp;
    await route.fulfill({ response, headers, body: isScript ? "top.__ran=(top.__ran||0)+1" : control.content });
  });

  const response = await page.goto(PRODUCTION_ORIGIN + path, { waitUntil: "networkidle" });

  return {
    response,
    events,
    foreign,
    async settle() {
      // An image, because img-src is the same in every corpus policy ('strict-dynamic' would
      // let a script through) and because it needs no <head>, which SVG pages do not have.
      await page.evaluate((src) => { new Image().src = src; }, SENTINEL);
      const arrived = (list: string[]) => list.some((entry) => entry.includes(SENTINEL));
      await expect.poll(() => ({ sentinelEvent: arrived(events), sentinelMessage: arrived(messages) }))
        .toEqual({ sentinelEvent: true, sentinelMessage: true });
      const real = (list: string[]) => list.filter((entry) => !entry.includes(SENTINEL));
      return { events: real(events), messages: real(messages) };
    },
  };
}

test.describe("production CSP runtime oracle (#176)", () => {
  // Service workers would bypass the interception; the last test covers them.
  test.describe("under the production origin", () => {
    test.use({ serviceWorkers: "block" });

    const { assets } = buildSnapshot("dist");
    const pages = [...assets.keys()].filter(documentKind);

    for (const path of pages) {
      // The annotation ties the result to these bytes; scripts/csp-page-report.mjs reads it.
      const annotation = { type: "csp-page", description: `${path} sha256=${createHash("sha256").update(assets.get(path)!).digest("hex")}` };
      test(`shipped page ${path} causes no violation`, { annotation }, async ({ page, baseURL }) => {
        const opened = await openUnderProductionCsp(page, baseURL!, `/${path}`);
        expect(opened.response?.headers()["content-security-policy"]).toBe(productionCsp);
        expect(await opened.response?.text(), "server delivers another build").toBe(assets.get(path)!.toString("utf8"));
        // Swallowed markup or a dead bundle must not pass as "nothing was blocked".
        if (path === "index.html") await expect(page.locator("#root")).not.toBeEmpty();
        expect(await opened.settle()).toEqual({ events: [], messages: [] });
        expect(opened.foreign).toEqual([]);
      });
    }

    for (const { name, body, file = "page.html", raw = pageHtml(body), blocked, csp, click, ran, loads } of corpus) {
      test(`control: ${name} -> ${blocked ?? "clean"}`, async ({ page, baseURL }) => {
        const opened = await openUnderProductionCsp(page, baseURL!, CONTROL + file, { content: raw, csp });
        if (click) await page.click(click);
        if (blocked) await expect.poll(() => opened.events.map((entry) => entry.split(" ")[0])).toContain(blocked);
        const { events, messages } = await opened.settle();
        expect(messages.length > 0, messages.join("\n")).toBe(blocked !== null);
        if (!blocked) expect(events).toEqual([]);
        expect(opened.foreign, "requested foreign addresses").toEqual(loads ?? []);
        expect(await page.evaluate(() => (globalThis as { __ran?: number }).__ran ?? 0)).toBe(ran ?? 0);
      });
    }
  });

  test("the service worker activates under the production headers", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const worker = await page.evaluate(async () => {
      const timeout = new Promise<null>((done) => setTimeout(() => done(null), 10_000));
      const registration = await Promise.race([navigator.serviceWorker.ready, timeout]);
      return registration && { state: registration.active?.state, url: registration.active?.scriptURL };
    });
    expect(worker, "service worker did not become ready").toEqual({ state: "activated", url: expect.stringMatching(/\/sw\.js$/) });
    const script = await page.request.get("/sw.js");
    expect(script.headers()["content-security-policy"]).toBe(productionCsp);
  });
});
