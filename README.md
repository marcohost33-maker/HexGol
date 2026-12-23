# GolHex

**Game of Life on a real hexagonal grid — plus a real-valued physics layer and a small quantum simulation.**

[![zizmor](https://github.com/marcohost33-maker/HexGol/actions/workflows/zizmor.yml/badge.svg)](https://github.com/marcohost33-maker/HexGol/actions/workflows/zizmor.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Tests run as required checks on every pull request: `unit` (Vitest plus production build) and
`e2e` (Playwright visual and DOM tests). Branch protection on `main` requires both, admins included.

**Live:** <https://golhex.pages.dev> — runs in the browser, installable as a PWA, no account, no tracking.
The deployed version and commit are listed in [`/version.json`](https://golhex.pages.dev/version.json). Deploys are
triggered by hand, so the live site can trail `main`; what changed per version is in [CHANGELOG.md](CHANGELOG.md).

<p align="center">
  <img src="docs/images/golhex-evolved.png" alt="GolHex desktop view: a hexagonal Game of Life field after 25 generations, with colour tabs, population graph and playback controls" width="760">
</p>

## What it is

GolHex is a Carter-Bays **hex-topology cellular automaton** (Hexagonal Game of Life) in a single React app with a Canvas2D render path:

- **16 classic hex birth/survival rules** (`B2/S34` … `B1/S245`), plus INT and formula rules.
- **Real-valued physics modes:** snow, water, Collatz, genetics.
- **HQST:** a norm-conserving quantum tight-binding simulation (Crank-Nicolson), unit-tested in `src/lib/sim-core.js`.
- **Frames and topology:** rectangle, circle, hexagon, triangle; torus where it is well defined.
- **Mobile-first controls:** touch and trackpad gestures, undo/redo, save states, snapshot and video export, colour-blind-safe palette.
- **Grid sizes** up to 5XL (250 000 cells), with an opt-in off-main-thread worker for large grids.

<p align="center">
  <img src="docs/images/golhex-mobile.png" alt="GolHex on a phone-sized screen" width="260">
</p>

### Snapshot images carry their run

The 📷 snapshot PNG embeds the run that produced it: an uncompressed `iTXt` chunk
(keyword `golhex.snapshot`, schema `golhex.snapshot.v1`, see the W3C PNG 3rd edition)
holds seed, rule, simulation mode, frame, boundary mode, solver and the generation the
image shows. **Tab 4 Physik → Globalarchiv → "Laden"** accepts such a PNG as well as the
JSON export and restores the configuration; "Neu initialisieren" and running to the
recorded generation then reproduces the image. This holds only for runs **without manual
edits after seeding** (drawing, stamps), and a PNG without the chunk (older snapshots,
foreign images, images re-encoded by a messenger that strips metadata) is rejected with a
message, never loaded silently. The chunk is spliced into the blob synchronously, so the
iOS Safari share sheet keeps its user activation.

## Status

Research prototype and hobby-research app. It runs, it is unit- and e2e-tested, and it is used interactively. It is **not** a validated scientific instrument: nothing here has been peer-reviewed or externally reproduced, and performance numbers are indicative.

Non-goals: no universal physics solver, CAD/FEM or digital-twin replacement; no heavy runtime dependencies (bundle size is a tracked property).

The feature history (v29–v34, design notes, measurements) lives in [`docs/ENGINEERING_LOG.md`](docs/ENGINEERING_LOG.md); the roadmap in [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Rules

Three rule families, all defined in `src/lib/sim-engine.js` (not inline in
`src/App.tsx`):

- **16 totalistic hex birth/survival rules** — `H:B2/S34` … `H:B1/S245`
  (`RULES`, `sim-engine.js:114-123`).
- **4 isotropic non-totalistic (INT) rules** — `INT H:B2o/S2` … `INT H:B2om/S2`
  (`INT_RULES`, `sim-engine.js:143-148`); at exactly 2 neighbours the *arrangement*
  (ortho / meta / para) decides.
- **One Watzlawick "communication band" rule** — `WATZ_RULE = B2,3 / S1-5`
  (`sim-engine.js:159`). It is **not** a 17th entry of the rule dropdown: it is a
  separate `watzOnly` toggle that replaces the selected rule's metadata
  (`src/App.tsx:1167`).

The Watzlawick layer maps Paul Watzlawick's pragmatic axioms of communication onto
the cell transition. Axioms A1–A4 (silence, relationship-over-content, punctuation
via cell age, analog "ghost" state) act on the transition; **A5** (symmetric vs.
complementary) is a separate opt-in mode with two settings. **sym** is the documented
rule of `docs/watzlawick-rule.md`: with S = the largest same-coloured neighbour group
and K = the remaining live neighbours, survival additionally requires K <= S and
birth requires S > K. The birth/survival thresholds still apply to the total
neighbour count. This is a behaviour change: up to v33.5.0, sym only counted
same-coloured neighbours. **komp** counts only differently-coloured neighbours
(unchanged). See `stepLife` in `sim-engine.js`.

The canonical axiom registry is
[`src/lib/watzlawick-axioms.js`](src/lib/watzlawick-axioms.js). `WATZLAWICK_AXIOMS`
exports all five and types the difference between them: A1-A4 carry
`control: { kind: "boolean" }`, A5 carries
`control: { kind: "mode", options: ["off", "sym", "komp"] }`.

The separate `AXIOMS` array in `sim-engine.js:185-190` is the **UI adapter for the
four Boolean toggles** and holds only a1-a4 on purpose. It is not a second axiom
list: the registry *derives* those four from it instead of restating their labels,
so there is one source and not two. `tests/unit/watzlawick-axioms.test.js` goes red
if the two drift apart, if the exported list is not exactly A1-A5, or if A5 is ever
remodelled as a fifth Boolean -- that last one is issue #147, closed by commit
b855a45.

Full derivation: [`docs/watzlawick-rule.md`](docs/watzlawick-rule.md).

### 9-rule semantic profile (observes only)

An optional checker (`src/lib/nine-rules.js`, spec `9R-v1.2.0`) evaluates nine
rules (R1 Ist … R9 Lebt) against the **population trace**; it never changes the
simulation. The GolHex adapter (`src/lib/golhex-nine-rules-adapter.js`) decides
what each rule measures:

- R1/R2/R3/R7/R8/R9 — population count over time (R9 is a MODEL/PROXY "CA-Life").
- **R4 Unterscheidet** — did the last step treat cells with the same prior state
  differently (some survive and some die, or some empty cells are born and
  others not)? Derived from births/deaths/domain size per sample — only while the
  field is exactly the one that step produced; after painting, Random, Load, Undo
  etc. the sample stays *offen* until the next step. While A1 is active R4 is
  *offen* too: random spontaneous births cannot be told apart from rule births.
- **R5 Richtung / R6 Bewegt** — the (fractional) centroid of the live cells, a
  derived summary quantity. Defined on edge topology; on the rectangular torus
  and on circle + torus (antipodal rim, RP2) only for a localized population
  (RP2 also within a fixed work budget per sample, so large populations stay
  *offen* instead of blocking the UI).
  Elsewhere the rules report *offen* (UNKNOWN). R5 reports a direction only for a
  displacement along a hex axis with a unique shortest path that does not cross
  the RP2 seam (RP2 is non-orientable).

Without measured data a rule reports *offen* / *n. a.*, never pass/fail. In the
OffscreenCanvas worker mode the main thread records no samples, so the trace
does not advance there.

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # static bundle in dist/
npm run preview      # serve dist/ on http://localhost:4173
```

## Testing

```bash
npm test             # unit tests (Vitest)
npm run test:watch   # vitest in watch mode
npm run test:e2e     # Playwright + visual baselines
```

The Playwright run starts the production preview automatically. It has two
projects: **`chromium`** (desktop, 1280×800 — functional + visual baselines) and
**`mobile`** (390×844 — the AP-4 one-page layout proof, `mobile-onepage.spec.ts`).
Run one with `npm run test:e2e -- --project=mobile`.

## Project layout

```
index.html         - Vite entry (loads /src/main.jsx)
src/
  App.tsx          - main React component (4577 lines, measured 2026-09-12)
  main.jsx         - React root mount
  worker/          - OffscreenCanvas render worker
  lib/             - 21 modules; the pure, unit-tested ones are listed below
  lib/sim-engine.js- rule tables (RULES / INT_RULES / WATZ_RULE), grid sizes, cell caps, step kernel
  lib/sim-core.js  - pure HQST core (applyH, solveCN — Crank-Nicolson) + HQST_PARAMS, the single source of J/V/dt for App and worker; unit-tested
  lib/png-text.js  - pure PNG chunk reader/writer: CRC-32, fail-closed parser, iTXt build/read/insert, synchronous Blob splice; unit-tested
  lib/hex-geom.js  - pure hex cube-coord geometry (oddRToCube/cubeToOddR/hexDist/CUBE_DIRS); unit-tested
  lib/popgraph.js  - pure population-sparkline ring buffer + path scaling (push/reset/buildPaths); unit-tested
  lib/presets.js   - pure pattern-gallery: built-in seeds (verified alive), serialize/validate (fail-closed), localStorage persistence, thumbnail sampling; unit-tested
  lib/snapshot.js  - pure share/download dispatcher + filename/watermark builders (Web Share L2 + <a download>); unit-tested
  lib/recorder.js  - pure recorder state machine + codec negotiation + mockable captureStream/MediaRecorder controller (Feature 2 video); unit-tested
  (further modules: cell-style, golhex-lab-core, golhex-nine-rules-adapter,
   hex-render, hexforge-2d, nine-rules, raster-render, savestate, ui-gestures,
   worker-support, watzlawick-axioms, typography, ConwayIntro.jsx, Splash.jsx)
tests/
  unit/            - Vitest: sim-core.test.js (CN norm conservation + convergence flag),
                     hex-geom.test.js (hexagon frame == mask, centered-hex number)
  e2e/             - Playwright smoke + visual baselines (life random, XXL circle frame)
.github/
  workflows/
    unit-tests.yml         - Vitest on push/PR
    visual-regression.yml  - Playwright on push/PR
    update-snapshots.yml   - manual baseline refresh
  dependabot.yml           - weekly npm + actions update PRs
docs/
  release-notes-v17.14.md  - this version's hardening list
  watzlawick-rule.md       - WZL formula-rule: Watzlawick's 5 axioms -> cell rule
```

## URL parameters

| Parameter | Purpose                                      |
|-----------|----------------------------------------------|
| `?seed=N` | set the deterministic randomize() seed       |
| `#g=N`    | initial grid size index (0 = S … 7 = 5XL 500x500) |
| `#r=N`    | initial rule index                           |
| `#p=Name` | initial pattern (e.g. `Block`, `Pentagon`)   |
| `#w=0/1`  | wrap (`1`) or edge-clamp (`0`) topology      |
| `#m=circ` | color mix mode (`circ` or `maj`)             |
| `#d=N`    | density preset (0..4)                        |
| `#s=N`    | seed (also persisted in the URL hash)        |

## Hardware notes

- Cells render as sprite hexagons when on-screen radius >= 4 device-px,
  otherwise fall back to a stamp-mode `Uint32Array` blit.
- Sprite cache is LRU-capped at 10 entries; stamp cache at 8.
- Quiescent-row pre-scan skips inert rows during step. The scratch buffer
  is kept across calls (NR-G56) to avoid 240 GC-eligible allocations / sec
  on XXL at MAX speed.
- Dirty-bbox tracking lets the render path clip to the affected screen
  region when paint coverage is below 60%, with full-frame fallback above
  that or after viewport changes.

## Contributing

Issues and pull requests are welcome. The shared
[contributing guide](https://github.com/marcohost33-maker/.github/blob/main/CONTRIBUTING.md) and
[code of conduct](https://github.com/marcohost33-maker/.github/blob/main/CODE_OF_CONDUCT.md) apply;
security reports go through [SECURITY.md](SECURITY.md). Agent and maintainer conventions are in
[AGENTS.md](AGENTS.md).

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Versions released before 2026-10-16 (through v33.5.0) were published under MIT and remain available under it.
