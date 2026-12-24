import { test, expect } from "@playwright/test";
import zlib from "node:zlib";

// v33 PR-D: Canvas-Snapshot teilen (Web Share L2 + Download-Fallback).
// Realer DOM-/Verhaltens-Kontrakt (KEINE window.telemetry-Hooks, AGENTS.md §2):
//   - 📷 oben loest 1-Tipp den Share- bzw. Download-Pfad aus (kein Zwischendialog).
//   - Download-Pfad: Browser-Download-Event, Dateiname golhex_<datum>_genN.png,
//     Inhalt ist ein non-empty PNG (Magic Bytes 89 50 4E 47).
//   - Share-Pfad: navigator.canShare/share werden GESTUBT; geprueft, dass share()
//     mit einem File-Array (PNG) im selben Klick aufgerufen wird.
//   - Keine Konsolen-/Page-Fehler im ganzen Ablauf.
// Laeuft im "mobile"-Projekt (390x844, playwright.config.ts).

// Unabhaengiger PNG-Leser fuer den Test (node:zlib.crc32 als Orakel, nicht png-text.js):
// liefert alle Chunks und prueft jeden CRC.
function pngChunks(buf: Buffer): { type: string; data: Buffer }[] {
  const out: { type: string; data: Buffer }[] = [];
  let o = 8;
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString("latin1", o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    const crc = buf.readUInt32BE(o + 8 + len);
    if (crc !== zlib.crc32(buf.subarray(o + 4, o + 8 + len))) throw new Error(`CRC falsch in ${type}`);
    out.push({ type, data });
    o += 12 + len;
  }
  return out;
}

function attachErrorGuards(page: import("@playwright/test").Page, errors: string[]) {
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
}

test.describe("GolHex v33 Snapshot teilen (PR-D)", () => {
  test("📷 Download-Fallback: PNG-Datei mit korrektem Namen + Magic-Bytes", async ({ page }) => {
    const errors: string[] = [];
    attachErrorGuards(page, errors);

    // Web Share deaktivieren -> App muss auf den Download-Pfad fallen.
    await page.addInitScript(() => {
      // canShare existiert nicht / liefert false => kein share-Pfad.
      // @ts-expect-error Test-Stub
      delete navigator.canShare;
      // @ts-expect-error Test-Stub
      delete navigator.share;
    });

    await page.goto("/");
    await page.waitForTimeout(400);

    // Etwas auf dem Feld, damit der Snapshot Inhalt hat (deterministischer Seed).
    await page.getByRole("button", { name: "Random", exact: true }).click();
    await page.waitForTimeout(200);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("snapshot-btn").click();
    const download = await downloadPromise;

    const name = download.suggestedFilename();
    expect(name, "Dateiname golhex_<datum>_genN.png").toMatch(/^golhex_\d{4}-\d{2}-\d{2}_gen\d+\.png$/);

    // PNG Magic Bytes pruefen (89 50 4E 47 0D 0A 1A 0A).
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    const buf = Buffer.concat(chunks);
    expect(buf.length, "PNG ist non-empty").toBeGreaterThan(8);
    expect([buf[0], buf[1], buf[2], buf[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    await expect(page.getByTestId("snap-msg")).toContainText("Heruntergeladen");
    expect(errors, "keine Fehler im Download-Ablauf").toEqual([]);
  });

  test("📷 Bild traegt die Laufdaten (iTXt) und laesst sich ueber 'Laden' zurueckholen", async ({ page }) => {
    const errors: string[] = [];
    attachErrorGuards(page, errors);
    await page.addInitScript(() => {
      // @ts-expect-error Test-Stub
      delete navigator.canShare;
      // @ts-expect-error Test-Stub
      delete navigator.share;
    });
    await page.goto("/");
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Random", exact: true }).click();
    await page.waitForTimeout(200);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("snapshot-btn").click();
    const download = await downloadPromise;
    const name = download.suggestedFilename();
    const stream = await download.createReadStream();
    const parts: Buffer[] = [];
    for await (const c of stream) parts.push(c as Buffer);
    const buf = Buffer.concat(parts);

    // Struktur: gueltige CRCs, IHDR zuerst, IEND zuletzt, genau ein golhex-iTXt.
    const chunks = pngChunks(buf);
    expect(chunks[0].type).toBe("IHDR");
    expect(chunks[chunks.length - 1].type).toBe("IEND");
    const ours = chunks.filter((c) => c.type === "iTXt" && c.data.toString("latin1", 0, 16) === "golhex.snapshot\u0000");
    expect(ours, "genau ein golhex.snapshot-iTXt").toHaveLength(1);
    // keyword(15) 0 | flag 0 | method 0 | lang 0 | transl 0 | UTF-8-Text
    const d = ours[0].data;
    expect([...d.subarray(15, 20)]).toEqual([0, 0, 0, 0, 0]);
    const snap = JSON.parse(d.subarray(20).toString("utf8"));
    expect(snap.schema).toBe("golhex.snapshot.v1");
    expect(snap.config.seed).toBe(12345);
    expect(snap.config.boundaryMode, "boundaryMode ist Teil der Laufdaten").toBe("null");
    expect(typeof snap.config.simMode).toBe("string");
    expect(`gen${snap.gen}.png`, "Generation im Bild = Generation im Dateinamen").toBe(name.slice(name.indexOf("_gen") + 1));

    // Zurueckladen: Physik-Tab -> Globalarchiv -> "Laden" mit genau diesem Bild.
    await page.getByRole("button", { name: "Tab 4 Physik" }).click();
    await page.getByTestId("arch-load-input").setInputFiles({ name, mimeType: "image/png", buffer: buf });
    await expect(page.getByTestId("arch-msg")).toContainText("Aus Bild geladen (Seed 12345");

    // Gegenprobe: ein PNG OHNE Laufdaten wird ehrlich abgewiesen, nicht still geladen.
    const plain = Buffer.concat(chunks.filter((c) => c.type !== "iTXt").map((c) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(c.data.length);
      const t = Buffer.from(c.type, "latin1");
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, c.data])));
      return Buffer.concat([len, t, c.data, crc]);
    }));
    await page.getByTestId("arch-load-input").setInputFiles({
      name: "fremd.png", mimeType: "image/png", buffer: Buffer.concat([buf.subarray(0, 8), plain]),
    });
    await expect(page.getByTestId("arch-msg")).toContainText("keine GolHex-Laufdaten");

    expect(errors, "keine Fehler im Ablauf").toEqual([]);
  });

  test("📷 Share-Pfad: navigator.share wird mit PNG-File-Array aufgerufen", async ({ page }) => {
    const errors: string[] = [];
    attachErrorGuards(page, errors);

    // Web Share stubben: canShare(files)->true, share() loggt die File-Metadaten
    // in ein window-Feld, das der Test ausliest (kein echtes Share-Sheet headless).
    await page.addInitScript(() => {
      // @ts-expect-error Test-Stub-Feld
      window.__shared = null;
      // @ts-expect-error Test-Stub
      navigator.canShare = (data: { files?: File[] }) =>
        !!(data && Array.isArray(data.files) && data.files.length > 0);
      // @ts-expect-error Test-Stub
      navigator.share = async (data: { files?: File[]; title?: string; text?: string }) => {
        const f = data.files && data.files[0];
        // @ts-expect-error Test-Stub-Feld
        window.__shared = {
          count: data.files ? data.files.length : 0,
          name: f ? f.name : null,
          type: f ? f.type : null,
          size: f ? f.size : 0,
          title: data.title || null,
        };
      };
    });

    await page.goto("/");
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Random", exact: true }).click();
    await page.waitForTimeout(200);

    await page.getByTestId("snapshot-btn").click();
    await expect(page.getByTestId("snap-msg")).toContainText("Geteilt");

    const shared = await page.evaluate(() => (window as unknown as { __shared: {
      count: number; name: string; type: string; size: number; title: string;
    } | null }).__shared);
    expect(shared, "navigator.share wurde aufgerufen").not.toBeNull();
    expect(shared!.count, "ein File geteilt").toBe(1);
    expect(shared!.name, "PNG-Dateiname").toMatch(/^golhex_\d{4}-\d{2}-\d{2}_gen\d+\.png$/);
    expect(shared!.type).toBe("image/png");
    expect(shared!.size, "non-empty Bild").toBeGreaterThan(0);
    expect(shared!.title).toBe("GolHex");

    expect(errors, "keine Fehler im Share-Ablauf").toEqual([]);
  });
});
