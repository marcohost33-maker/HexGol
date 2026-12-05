// A1 und die Domaenenmaske: Zellen ausserhalb des Rahmens sind permanente Waende
// (buildNeighbors: "Zellen ausserhalb sind permanente Waende"). Bis v33.5.0 pruefte
// der A1-Block die Maske nicht: Spontangeburten erschienen im schwarzen Rand fuer
// genau eine Generation, wurden gezeichnet und zaehlten in births/Population.
//
// Das Paritaetsorakel in step-life.test.js ist eine KOPIE der Engine-Logik und
// trug denselben Fehler. Diese Suite prueft daher das Ergebnis selbst und haelt
// den ALTEN A1-Block als ausdrueckliche Vergleichsreferenz fest.

import { describe, it, expect } from "vitest";
import { stepLife, buildNeighbors, RMETA, INT_META, WATZ_META, PRIMARY, hash2 } from "../../src/lib/sim-engine.js";

const R = 30, C = 30, N = R * C;
const FORMEN = {
  circle: ["circle", undefined],
  "circle r=6": ["circle", { circleRadius: 6 }],
  ellipse: ["ellipse", { ellipseA: 12, ellipseB: 6 }],
  hexagon: ["hexagon", undefined],
  triangle: ["triangle", undefined],
  freeform: ["freeform", { polygon: [{ x: 10, y: 8 }, { x: 40, y: 12 }, { x: 30, y: 38 }, { x: 8, y: 30 }] }],
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Verhalten bis v33.5.0: Regelschritt ohne A1, danach der alte A1-Block OHNE Maske. */
function stepLifeAlt(g) {
  const s = stepLife({ ...g, a1: false });
  if (!g.a1) return s;
  const { col, gh, nc, ng, na, NL, a4, tick } = g;
  for (let i = 0; i < col.length; i++) {
    if (nc[i] !== 0 || ng[i] !== 0 || col[i] !== 0) continue;
    let silent = true;
    for (let k = 0; k < 6; k++) { const j = NL[i * 6 + k]; if (j < 0) continue; if (col[j] !== 0 || (a4 && gh[j])) { silent = false; break; } }
    if (silent && hash2(i, tick) < 0.012) { nc[i] = PRIMARY[Math.floor(hash2(i + 7, tick * 3 + 1) * 3)]; na[i] = 1; s.births++; }
  }
  return s;
}

/** Fortlaufender Lauf mit getauschten Puffern wie in App.tsx; liefert jede Generation. */
function lauf(fn, nb, NL, start, flags, gens) {
  let col = start.col.slice(), gh = start.gh.slice(), age = start.age.slice();
  let nc = new Uint8Array(N), ng = new Uint8Array(N), na = new Uint16Array(N);
  const spur = [];
  for (let tick = 1; tick <= gens; tick++) {
    const s = fn({
      col, gh, age, nc, ng, na, NL, dmask: nb.mask, meta: RMETA[0], colorMode: "quad",
      a1: true, a2: false, a3: false, a4: false, a5: "off", sysT: false, spN: 0, adia: false, tick, ...flags,
    });
    spur.push({ col: nc.slice(), gh: ng.slice(), age: na.slice(), births: s.births, deaths: s.deaths });
    [col, nc] = [nc, col]; [gh, ng] = [ng, gh]; [age, na] = [na, age];
  }
  return spur;
}

function startfeld(mask, seed, dichte) {
  const rnd = mulberry32(seed);
  const col = new Uint8Array(N), gh = new Uint8Array(N), age = new Uint16Array(N);
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    if (rnd() < dichte) { col[i] = 1 + Math.floor(rnd() * 12); age[i] = 1 + Math.floor(rnd() * 10); }
    else if (rnd() < 0.1) gh[i] = 1;
  }
  return { col, gh, age };
}

/** Belegte Plaetze (Farbe, Geist oder Alter) ausserhalb der Maske. */
function belegtAussen(z, mask) {
  let n = 0;
  for (let i = 0; i < N; i++) if (!mask[i] && (z.col[i] || z.gh[i] || z.age[i])) n++;
  return n;
}

/** Anzahl Zellen, in denen sich zwei Generationen unterscheiden (Farbe, Geist, Alter). */
function abweichungen(a, b) {
  let n = 0;
  for (let i = 0; i < N; i++) if (a.col[i] !== b.col[i] || a.gh[i] !== b.gh[i] || a.age[i] !== b.age[i]) n++;
  return n;
}

describe("A1: ausserhalb des Rahmens wird nie eine Zelle geboren", () => {
  for (const [name, [shape, opts]] of Object.entries(FORMEN)) {
    for (const topo of ["edge", "torus"]) {
      it(`${name} | ${topo}: leeres Feld, 60 Generationen`, () => {
        const nb = buildNeighbors(R, C, shape, opts);
        const leer = { col: new Uint8Array(N), gh: new Uint8Array(N), age: new Uint16Array(N) };
        const spur = lauf(stepLife, nb, nb[topo], leer, {}, 60);
        expect(spur.reduce((n, z) => n + belegtAussen(z, nb.mask), 0)).toBe(0);
        // Positivkontrolle: innen keimt A1 weiterhin.
        expect(spur.reduce((n, z) => n + z.births, 0)).toBeGreaterThan(0);
        // Negativkontrolle: die Messung erkennt das alte Verhalten wirklich.
        const alt = lauf(stepLifeAlt, nb, nb[topo], leer, {}, 60);
        expect(alt.reduce((n, z) => n + belegtAussen(z, nb.mask), 0)).toBeGreaterThan(0);
      });
    }
  }

  it("leere Domaene (Freiform ohne Polygon): keine einzige Geburt", () => {
    const nb = buildNeighbors(R, C, "freeform", {});
    expect(nb.inCount).toBe(0);
    const leer = { col: new Uint8Array(N), gh: new Uint8Array(N), age: new Uint16Array(N) };
    expect(lauf(stepLife, nb, nb.edge, leer, {}, 60).reduce((n, z) => n + z.births, 0)).toBe(0);
  });

  it("births zaehlt nur Geburten im Rahmen (leeres Feld: births == Population)", () => {
    const nb = buildNeighbors(R, C, "triangle");
    for (let tick = 1; tick <= 60; tick++) {
      const g = {
        col: new Uint8Array(N), gh: new Uint8Array(N), age: new Uint16Array(N),
        nc: new Uint8Array(N), ng: new Uint8Array(N), na: new Uint16Array(N),
        NL: nb.edge, dmask: nb.mask, meta: RMETA[0], colorMode: "quad",
        a1: true, a2: false, a3: false, a4: false, a5: "off", sysT: false, spN: 0, adia: false, tick,
      };
      const { births } = stepLife(g);
      let innen = 0;
      for (let i = 0; i < N; i++) if (nb.mask[i] && g.nc[i]) innen++;
      expect(births).toBe(innen);
    }
  });
});

describe("A1-Maske: im Rahmen und ohne Rahmen bleibt alles bitgleich zum alten Verhalten", () => {
  const varianten = [
    { name: "B2/S34", flags: { meta: RMETA[0] } },
    { name: "INT + A4", flags: { meta: INT_META[0], a4: true } },
    { name: "Watzlawick + A3 + A4 + A5 sym", flags: { meta: WATZ_META, a3: true, a4: true, a5: "sym" } },
    { name: "A5 komp + drift + adiabatisch", flags: { a5: "komp", colorMode: "drift", adia: true } },
  ];
  for (const [name, [shape, opts]] of Object.entries({ box: ["box", undefined], ...FORMEN })) {
    for (const topo of ["edge", "torus"]) {
      for (const v of varianten) {
        it(`${name} | ${topo} | ${v.name}: 4 Seeds x 25 Generationen`, () => {
          const nb = buildNeighbors(R, C, shape, opts);
          let aussenAlt = 0, spontanInnen = 0;
          for (const [seed, dichte] of [[1, 0.3], [7, 0.03], [42, 0.1], [2026, 0]]) {
            const start = startfeld(nb.mask, seed, dichte);
            const alt = lauf(stepLifeAlt, nb, nb[topo], start, v.flags, 25);
            const neu = lauf(stepLife, nb, nb[topo], start, v.flags, 25);
            const ohneA1 = lauf(stepLife, nb, nb[topo], start, { ...v.flags, a1: false }, 25);
            for (let t = 0; t < 25; t++) {
              // Erwartung: der alte Zustand, aussen auf Wand gesetzt; births ohne Aussengeburten.
              let aussen = 0;
              for (let i = 0; i < N; i++) {
                if (nb.mask[i]) continue;
                if (alt[t].col[i]) aussen++;
                alt[t].col[i] = 0; alt[t].gh[i] = 0; alt[t].age[i] = 0;
              }
              aussenAlt += aussen;
              // Zaehlen statt toEqual: 900 Zellen x 3 Ebenen je Generation waeren langsam.
              expect(abweichungen(neu[t], alt[t]), `Seed ${seed}, Generation ${t + 1}`).toBe(0);
              expect(neu[t].births).toBe(alt[t].births - aussen);
              expect(neu[t].deaths).toBe(alt[t].deaths);
            }
            if (neu.some((z, t) => abweichungen(z, ohneA1[t]) > 0)) spontanInnen++;
          }
          // Kontrollen gegen einen leeren Vergleich: A1 hat innen gewirkt, und der
          // alte Stand hatte aussen genau dann Geburten, wenn es ein Aussen gibt.
          expect(spontanInnen).toBeGreaterThan(0);
          expect(aussenAlt > 0).toBe(shape !== "box");
        });
      }
    }
  }
});
