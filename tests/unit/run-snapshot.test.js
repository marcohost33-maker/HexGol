// Lauf-Schnappschuss golhex.snapshot.v1 (snapshot.js): eine Quelle fuer JSON-Export
// und PNG-Provenienz. Roundtrip durch ein echtes PNG ueber png-text.js.
import { describe, it, expect } from "vitest";
import zlib from "node:zlib";
import {
  makeRunSnapshot, parseRunSnapshot, RUN_SNAPSHOT_SCHEMA, RUN_SNAPSHOT_PNG_KEYWORD,
} from "../../src/lib/snapshot.js";
import { buildITXtChunk, spliceChunkBeforeIend, readPngITXt, isValidPngKeyword } from "../../src/lib/png-text.js";

const CONFIG = {
  simMode: "rval", rvalRule: "hqst", ruleIdx: 0, ruleSrc: "tot", watzOnly: false,
  ax: { a1: false }, a5: "off", colorMode: "quad", torusOn: false, boundaryMode: "adiabatic",
  frameShape: "circle", openSys: false, sysTheory: false, sysSetpoint: 0.5, solverId: "cn",
  sizeIdx: 3, circleRadius: 40, ellipseA: 30, ellipseB: 20, polygon: [], seed: 12345,
};

describe("makeRunSnapshot", () => {
  it("traegt Schema, Konfiguration (inkl. boundaryMode), Generation, Regel und Herkunft", () => {
    const s = makeRunSnapshot({ config: CONFIG, gen: 1609.7, ruleLabel: " HQST ", app: { version: "33.5.0", commit: "8948701" }, created: "2026-12-17T00:00:00.000Z" });
    expect(s.schema).toBe(RUN_SNAPSHOT_SCHEMA);
    expect(s.config).toEqual(CONFIG);
    expect(s.config).not.toBe(CONFIG); // Kopie, kein Alias auf React-State
    expect(s.config.boundaryMode).toBe("adiabatic");
    expect(s.gen).toBe(1609);
    expect(s.ruleLabel).toBe("HQST");
    expect(s.app).toEqual({ version: "33.5.0", commit: "8948701" });
    expect(s.created).toBe("2026-12-17T00:00:00.000Z");
    expect(s.replay).toMatch(/ohne manuelle Eingriffe/);
  });
  it("laesst ungueltige/fehlende Generation und leere Herkunft weg", () => {
    const s = makeRunSnapshot({ config: CONFIG, gen: -1 });
    expect("gen" in s).toBe(false);
    expect("app" in s).toBe(false);
    expect(() => makeRunSnapshot({})).toThrow(/config/);
  });
});

describe("parseRunSnapshot", () => {
  it("v1-Huelle -> config + gen + app", () => {
    const r = parseRunSnapshot(makeRunSnapshot({ config: CONFIG, gen: 42, app: { version: "x" } }));
    expect(r.config).toEqual(CONFIG);
    expect(r.gen).toBe(42);
    expect(r.app).toEqual({ version: "x", commit: null });
  });
  it("Altbestand: nackte Konfiguration ohne Schema wird akzeptiert", () => {
    expect(parseRunSnapshot({ seed: 7, simMode: "life" }).config.seed).toBe(7);
  });
  it("fail-closed: fremdes Schema, fehlende config, Nicht-Objekte, beliebiges JSON", () => {
    expect(() => parseRunSnapshot({ schema: "liouscope.timeseries.v1", config: CONFIG })).toThrow(/Schema/);
    expect(() => parseRunSnapshot({ schema: RUN_SNAPSHOT_SCHEMA })).toThrow(/config/);
    expect(() => parseRunSnapshot({ schema: RUN_SNAPSHOT_SCHEMA, config: [1] })).toThrow(/config/);
    expect(() => parseRunSnapshot(null)).toThrow();
    expect(() => parseRunSnapshot([CONFIG])).toThrow();
    expect(() => parseRunSnapshot({ foo: 1 })).toThrow(/keine GolHex/);
  });
});

describe("Bild als Reproduktionsbeleg (PNG-Roundtrip)", () => {
  function u32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  function chunk(type, data) {
    const t = Buffer.from(type, "latin1"); const d = Buffer.from(data);
    return Buffer.concat([Buffer.from(u32(d.length)), t, d, Buffer.from(u32(zlib.crc32(Buffer.concat([t, d]))))]);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.from([...u32(1), ...u32(1), 8, 0, 0, 0, 0])),
    chunk("IDAT", zlib.deflateSync(Buffer.from([0, 128]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);

  it("Keyword ist ein gueltiges PNG-Keyword", () => {
    expect(isValidPngKeyword(RUN_SNAPSHOT_PNG_KEYWORD)).toBe(true);
  });

  it("App-Pfad: Snapshot -> iTXt -> Blob-Splice -> Lesen -> parse liefert dieselbe Konfiguration", async () => {
    const snap = makeRunSnapshot({ config: CONFIG, gen: 1591, ruleLabel: "HQST" });
    const blob = spliceChunkBeforeIend(new Blob([png], { type: "image/png" }), buildITXtChunk(RUN_SNAPSHOT_PNG_KEYWORD, JSON.stringify(snap)));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const back = parseRunSnapshot(JSON.parse(readPngITXt(bytes, RUN_SNAPSHOT_PNG_KEYWORD)));
    expect(back.config).toEqual(CONFIG);
    expect(back.gen).toBe(1591);
  });
});
