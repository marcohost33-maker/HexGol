// HQST-Parameter: eine Quelle (sim-core.js) fuer Main-Thread und Worker, plus
// a-priori-Konvergenzgate der CN-Fixpunkt-Iteration.
// Anlass: render-worker.js rief stepHQST bis 2026-12-17 mit nackten Literalen
// (0.15, 0.0, 0.5; Schranke 1e4) auf, App.tsx mit eigenen Konstanten.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HQST_PARAMS, HQST_DIVERGENCE_BOUND, hqstCnContraction, solveCN } from "../../src/lib/sim-core.js";
import { buildNeighbors, mkHqstWork } from "../../src/lib/sim-engine.js";

const src = (p) => readFileSync(resolve(process.cwd(), "src", p), "utf8");

describe("HQST-Parameter: Single Source", () => {
  it("Werte sind eingefroren und unveraendert (J=0.15, V=0, dt=0.5, Schranke 1e4)", () => {
    expect(Object.isFrozen(HQST_PARAMS)).toBe(true);
    expect(HQST_PARAMS).toEqual({ J: 0.15, V: 0, dt: 0.5 });
    expect(HQST_DIVERGENCE_BOUND).toBe(1e4);
  });

  it("Worker und App beziehen J/V/dt und die Divergenz-Schranke aus sim-core.js", () => {
    const worker = src("worker/render-worker.js");
    const app = src("App.tsx");
    const importRe = /import\s*\{\s*HQST_PARAMS,\s*HQST_DIVERGENCE_BOUND\s*\}\s*from\s*"(\.\.\/lib|\.\/lib)\/sim-core\.js"/;
    expect(worker).toMatch(importRe);
    expect(app).toMatch(importRe);
    // Kein Rueckfall auf Literale im stepHQST-Aufruf oder in der Schranke.
    expect(worker).not.toMatch(/stepHQST\([^)]*0\.15/);
    expect(worker).not.toMatch(/maxA\s*>\s*1e4/);
    expect(app).not.toMatch(/const\s+HQST_J\s*=\s*0\.15/);
  });
});

describe("CN-Konvergenzgate a*(6|J|+|V|) < 1", () => {
  it("App-Parameter liegen mit Abstand im garantierten Bereich (0.225)", () => {
    const k = hqstCnContraction(HQST_PARAMS.J, HQST_PARAMS.V, HQST_PARAMS.dt);
    expect(k).toBeCloseTo(0.225, 12);
    expect(k).toBeLessThan(1);
  });

  function runCN(dt, J = HQST_PARAMS.J, V = HQST_PARAMS.V) {
    const R = 8, C = 8, N = R * C;
    const { torus } = buildNeighbors(R, C, "box"); // Torus: rho(H) = 6|J| exakt (k=0-Mode)
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) re[i] = 1 / Math.sqrt(N); // k=0-Mode: schlimmster Fall
    return solveCN(re, im, torus, J, V, dt, new Float32Array(N), new Float32Array(N), mkHqstWork(N));
  }

  it("unter der Schranke konvergiert solveCN (App-dt), ueber ihr nicht (Gegenprobe)", () => {
    expect(runCN(HQST_PARAMS.dt)).toBe(true);
    // dt = 4: a*6J = 2*0.9 = 1.8 >= 1 -> Fixpunktiteration divergiert fuer die k=0-Mode.
    expect(hqstCnContraction(HQST_PARAMS.J, 0, 4)).toBeGreaterThan(1);
    expect(runCN(4)).toBe(false);
  });

  it("Grenzfaelle: Vorzeichen egal, V zaehlt mit", () => {
    expect(hqstCnContraction(-0.15, 0, -0.5)).toBeCloseTo(0.225, 12);
    expect(hqstCnContraction(0, 2, 1)).toBe(1);
  });
});
