// PNG-iTXt-Provenienz (src/lib/png-text.js).
// Unabhaengige Orakel: node:zlib.crc32 (CRC-32 der Node-Laufzeit, nicht unsere
// Tabelle) und ein mit node:zlib.deflateSync gebautes, echtes 2x2-PNG.
import { describe, it, expect } from "vitest";
import zlib from "node:zlib";
import {
  crc32, isValidPngKeyword, hasPngSignature, parsePngChunks, buildITXtChunk,
  readPngITXt, insertPngITXt, spliceChunkBeforeIend, IEND_CHUNK, PNG_SIGNATURE,
  MAX_ITXT_TEXT_BYTES,
} from "../../src/lib/png-text.js";

function u32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
function chunk(type, data) {
  const t = Buffer.from(type, "latin1");
  const d = Buffer.from(data);
  return Buffer.concat([Buffer.from(u32(d.length)), t, d, Buffer.from(u32(zlib.crc32(Buffer.concat([t, d]))))]);
}
/** Echtes, dekodierbares 2x2-RGBA-PNG, unabhaengig von png-text.js gebaut. */
function makePng(extraChunks = []) {
  const ihdr = Buffer.from([...u32(2), ...u32(2), 8, 6, 0, 0, 0]);
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255]);
  return new Uint8Array(Buffer.concat([
    Buffer.from(PNG_SIGNATURE), chunk("IHDR", ihdr), ...extraChunks,
    chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]));
}
async function blobBytes(b) { return new Uint8Array(await b.arrayBuffer()); }

describe("crc32", () => {
  it("Pruefwert '123456789' = 0xCBF43926 (CRC-32/ISO-HDLC)", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("stimmt mit node:zlib.crc32 ueberein (200 Zufallspuffer, auch geteilt)", () => {
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) & 255);
    for (let n = 0; n < 200; n++) {
      const b = new Uint8Array(n * 7 + 1).map(rnd);
      const cut = Math.floor(b.length / 3);
      expect(crc32(b)).toBe(zlib.crc32(b));
      expect(crc32(b.subarray(0, cut), b.subarray(cut))).toBe(zlib.crc32(b));
    }
  });
  it("IEND-Konstante traegt den korrekten CRC", () => {
    expect(crc32(new Uint8Array(IEND_CHUNK.slice(4, 8)))).toBe(0xae426082);
  });
});

describe("isValidPngKeyword", () => {
  it.each(["golhex.snapshot", "Title", "a", "x".repeat(79), "Caf\u00e9"])("gueltig: %s", (k) => {
    expect(isValidPngKeyword(k)).toBe(true);
  });
  it.each(["", "x".repeat(80), " lead", "trail ", "two  spaces", "tab\tkey", "psi\u03c8", "nul\u0000"])(
    "ungueltig: %j", (k) => { expect(isValidPngKeyword(k)).toBe(false); });
});

describe("parsePngChunks", () => {
  it("liest ein echtes PNG: IHDR zuerst, IEND zuletzt", () => {
    const c = parsePngChunks(makePng());
    expect(c.map((x) => x.type)).toEqual(["IHDR", "IDAT", "IEND"]);
  });
  it("lehnt fremde Signatur, CRC-Fehler, Abschnitt und Daten nach IEND ab", () => {
    const png = makePng();
    const notPng = png.slice(); notPng[1] = 0x51;
    expect(() => parsePngChunks(notPng)).toThrow(/Signatur/);
    const badCrc = png.slice(); badCrc[8 + 8 + 3] ^= 1; // ein Bit in IHDR-Daten
    expect(() => parsePngChunks(badCrc)).toThrow(/CRC/);
    expect(() => parsePngChunks(png.slice(0, png.length - 5))).toThrow();
    const trailing = new Uint8Array(png.length + 1); trailing.set(png);
    expect(() => parsePngChunks(trailing)).toThrow(/nach IEND/);
    expect(() => parsePngChunks(png.subarray(0, 8))).toThrow(/IHDR/);
  });
});

describe("iTXt schreiben und lesen", () => {
  const KW = "golhex.snapshot";
  const TEXT = JSON.stringify({ schema: "golhex.snapshot.v1", config: { seed: 12345, rule: "B2/S34 \u00e4\u00f6\u00fc \u03c8" }, gen: 1609 });

  it("buildITXtChunk erzeugt einen Chunk mit gueltigem CRC (Orakel node:zlib)", () => {
    const c = buildITXtChunk(KW, TEXT);
    const len = (c[0] << 24 | c[1] << 16 | c[2] << 8 | c[3]) >>> 0;
    expect(c.length).toBe(12 + len);
    expect(String.fromCharCode(...c.subarray(4, 8))).toBe("iTXt");
    const crc = (c[8 + len] << 24 | c[9 + len] << 16 | c[10 + len] << 8 | c[11 + len]) >>> 0;
    expect(crc).toBe(zlib.crc32(c.subarray(4, 8 + len)));
    // Layout: keyword 0 flag=0 method=0 lang="" 0 transl="" 0 text
    const d = c.subarray(8, 8 + len);
    expect(Buffer.from(d.subarray(0, KW.length)).toString("latin1")).toBe(KW);
    expect([...d.subarray(KW.length, KW.length + 5)]).toEqual([0, 0, 0, 0, 0]);
    expect(Buffer.from(d.subarray(KW.length + 5)).toString("utf8")).toBe(TEXT);
  });

  it("Roundtrip ueber insertPngITXt: Unicode bleibt exakt, PNG bleibt gueltig", () => {
    const out = insertPngITXt(makePng(), KW, TEXT);
    expect(parsePngChunks(out).map((x) => x.type)).toEqual(["IHDR", "IDAT", "iTXt", "IEND"]);
    expect(readPngITXt(out, KW)).toBe(TEXT);
    expect(readPngITXt(out, "anderes.keyword")).toBeNull();
  });

  it("ersetzt einen vorhandenen Eintrag statt ihn zu verdoppeln; fremde Text-Chunks bleiben", () => {
    const foreign = chunk("tEXt", Buffer.from("Software\u0000Test", "latin1"));
    const once = insertPngITXt(makePng([foreign]), KW, "alt");
    const twice = insertPngITXt(once, KW, "neu");
    const types = parsePngChunks(twice).map((x) => x.type);
    expect(types.filter((t) => t === "iTXt")).toHaveLength(1);
    expect(types).toContain("tEXt");
    expect(readPngITXt(twice, KW)).toBe("neu");
  });

  it("Eingabe wird nicht veraendert", () => {
    const png = makePng(); const copy = png.slice();
    insertPngITXt(png, KW, TEXT);
    expect(png).toEqual(copy);
  });

  it("Blob-Splice (synchroner Klickpfad) ergibt dieselben Bytes wie die Byte-Variante", async () => {
    const png = makePng();
    const spliced = spliceChunkBeforeIend(new Blob([png], { type: "image/png" }), buildITXtChunk(KW, TEXT));
    expect(spliced.type).toBe("image/png");
    const bytes = await blobBytes(spliced);
    expect(bytes).toEqual(insertPngITXt(png, KW, TEXT));
    expect(readPngITXt(bytes, KW)).toBe(TEXT);
  });

  it("fail-closed: komprimierter Chunk, ungueltiges UTF-8, NUL, Ueberlaenge, falsches Keyword", () => {
    const zData = Buffer.concat([Buffer.from(KW, "latin1"), Buffer.from([0, 1, 0, 0, 0]), zlib.deflateSync(Buffer.from("x"))]);
    expect(() => readPngITXt(makePng([chunk("iTXt", zData)]), KW)).toThrow(/komprimiert/);
    const badUtf = Buffer.concat([Buffer.from(KW, "latin1"), Buffer.from([0, 0, 0, 0, 0, 0xc3, 0x28])]);
    expect(() => readPngITXt(makePng([chunk("iTXt", badUtf)]), KW)).toThrow();
    expect(() => buildITXtChunk(KW, "a\u0000b")).toThrow(/NUL/);
    expect(() => buildITXtChunk(KW, "x".repeat(MAX_ITXT_TEXT_BYTES + 1))).toThrow(/gross/);
    expect(() => buildITXtChunk(" bad", "x")).toThrow(/Keyword/);
    expect(() => spliceChunkBeforeIend(new Blob([new Uint8Array(4)]), buildITXtChunk(KW, "x"))).toThrow();
  });

  it("hasPngSignature", () => {
    expect(hasPngSignature(makePng())).toBe(true);
    expect(hasPngSignature(new TextEncoder().encode('{"schema":1}'))).toBe(false);
    expect(hasPngSignature(null)).toBe(false);
  });
});
