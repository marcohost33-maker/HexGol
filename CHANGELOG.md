# Changelog — GolHex

Format lose angelehnt an [Keep a Changelog](https://keepachangelog.com/).
Autoritative Version: `package.json` (`version`-Feld). Dieser Einstieg wird ab
jetzt fortgeschrieben; ältere Historie liegt als datierte Notizen in `README.md`
und `docs/` (z.B. Re-Konvergenz 2026-06-04, v31→v31.0).

## [Unreleased]

## [33.6.0] - 2026-12-23

Changes since the live build of v33.5.0 (commit 20312c6). **The same seed and settings can
evolve differently than in v33.5.0** when A5 = sym or an INT rule is active; with A1 and a
non-rectangular frame, the displayed cells and statistics change. The storage code for save
states and own presets (`savestate.js`, `presets.js`) is unchanged, and run snapshots
exported as JSON by v33.5.0 are still accepted; what they replay follows the new rules.

### Changed
- **BEHAVIOUR CHANGE — Watzlawick A5 "sym" now implements the documented rule**
  (owner decision E3, 2026-11-22; branch `vero/engine-a5-int-fixes`). With S = the largest same-coloured
  neighbour group and K = the remaining live neighbours, survival additionally requires
  `K <= S` and birth requires `S > K`; the active rule's B/S thresholds apply to the
  total neighbour count. Up to v33.5.0, "sym" replaced the threshold count with the
  same-coloured count and had no K/S condition, so the documented rule existed nowhere
  in the code. Patterns and saved states that use A5 = sym evolve differently. "komp"
  is unchanged.
- **BEHAVIOUR CHANGE — INT rules (Callahan o/m/p) classify two neighbours by their
  real angle.** The classifier read the neighbour-table index as a position around the
  cell; the table order is up-left, up-right, left, right, down-left, down-right, so e.g.
  left+right (180 deg) counted as "o". Additionally an A4 ghost neighbour now carries its
  direction: with exactly two neighbours, one of them a ghost, every INT condition used to
  block the cell. INT patterns evolve differently.
- **Stats: A1 spontaneous births are now counted in `births`** (found by Codex on
  PR #228). The simulation itself is unchanged.
- **A1 spontaneous births respect the frame.** The A1 pass did not check the domain mask,
  so with a circle, ellipse, hexagon, triangle or freeform frame cells appeared in the
  black margin for one generation; they were drawn and counted in population and
  `births`. Nothing outside the frame is born any more. Inside the frame, and with the
  box frame, every generation stays bit-identical (cell neighbours never point outside
  the frame). The Golden contracts are unaffected (no profile uses A1).
- **9-rule profile (9R-v1.2.0) evaluates R4/R5/R6 on measured data** (#228): births and
  deaths per step (R4) and the centroid of the live cells (R5/R6); where a quantity is not
  determined the rule reads "offen". The profile only observes. Its code is now loaded on
  first use as a separate chunk, which the service worker precaches.
- **9-rule profile: pausing no longer produces final verdicts** (#230); they stay
  provisional and can change after resuming.
- **Accessible names of "Fit" and "1. Figur" now start with the visible label**
  (WCAG 2.5.3, #236).
- **Dependencies and toolchain:** React 19.3.0 -> 19.3.1, Vite 8.2 -> 8.4, Vitest 4 -> 5.
  Building from source now needs Node `^22.22.2 || ^24.15.0 || >=26.0.0` (was `>=20`), and
  `npm run build` enforces a bundle-size budget (`bundle-budget.json`).
- **README:** removed the "URL parameters" section. The app does not read any URL
  parameter; the section described an earlier implementation.
- **Golden contract provenance:** the recorded `engineBlobSha` is the blob a contract was
  generated from. A new engine blob is now accepted only while the contract regenerates
  byte-for-byte (`assertProvenance()` in the three planar producers); a byte change under a
  new blob still requires a new contract version. This engine change leaves v1, v2 and
  water v1 byte-identical (none of their profiles uses A1, A5 sym or INT), so no fixture and
  no SHA-256 pin changed; golhex-3d's vendored copies stay valid.
- **License: MIT -> Apache-2.0** (2026-10-16, owner decision when the repository went
  public). `LICENSE` is the unmodified apache.org text (SHA-256 cfc7749b96f63bd3...),
  `NOTICE` names the copyright holder (Coworker Research / Coworkerz) and records that
  versions released before 2026-10-16 (through commit 6a451fd, v33.5.0) stay MIT-licensed.
  `package.json` and `CITATION.cff` declare Apache-2.0. The build emits `LICENSE` and
  `NOTICE` into `dist/`, so the deployed app carries them (Apache-2.0 section 4). The
  live build 20312c6 already contained this change; 33.6.0 is the first version number for it.

### Fixed
- **Run snapshots now record the boundary mode.** The Globalarchiv JSON export
  (`golhex.snapshot.v1`) claimed exact reproducibility but omitted `boundaryMode`
  (fixed vs. reflecting wall), which `step()` reads; a run with the reflecting wall was
  restored with the fixed wall. Old snapshots without the field load as `"null"` (fixed
  wall), which is what they were recorded with unless the user had switched.

### Added
- **Snapshot PNGs carry their run (provenance).** The 📷 image embeds a `golhex.snapshot`
  `iTXt` chunk with the run snapshot (seed, configuration, generation, app version and
  commit); "Laden" in the Globalarchiv accepts the PNG and restores the run. New pure,
  fail-closed module `src/lib/png-text.js` (CRC-32, chunk parser, iTXt build/read/insert,
  synchronous `Blob` splice so the iOS share keeps its user activation). If embedding
  fails, the image is still shared and the message says "ohne Laufdaten". Closes the
  gap the R2 report found in the published HQST images (Gen 1591/1609: no seed,
  parameters or log) for images made from now on; it does not recover those two.
- **HQST parameters single-sourced.** `HQST_PARAMS` (J = 0.15, V = 0, dt = 0.5) and
  `HQST_DIVERGENCE_BOUND` live in `src/lib/sim-core.js`; `App.tsx` and the render worker
  import them instead of repeating the literals. `hqstCnContraction(J, V, dt)` gives the
  Gershgorin bound (dt/2)(6|J| + |V|) of the Crank-Nicolson fixed-point iteration
  (0.225 today; the iteration converges below 1). This item does not touch
  `sim-engine.js`, so it leaves the Golden contracts' engine blob unchanged.
- Planar Golden Vector contract v2 (#222): a profile matrix for `golhex-3d`. No engine change.
- Planar water Golden Vector contract v1 (`contracts/golhex-planar-water-golden-v1/`,
  `scripts/generate-planar-water-golden.mjs`): two bit-exact `stepWater` profiles (edge,
  box-torus) for `golhex-3d`, each with a counterexample. Fixture strength is gated in
  `unit`: a mutation check of `stepWater` (20 of 20 non-equivalent mutants noticed) and a
  standard-library Python re-implementation that must reproduce every checkpoint, while
  all-binary32 arithmetic must not. Known blind spot, documented: fused multiply-add on
  the binary64 intermediates is not detected (`pr_nr/NR-water-golden-fma-blind-spot.md`).
  No engine change.
- Repo-Standard-14-Anschluss: `00_landkarte/`, `docs/ROADMAP.md`,
  `docs/ADR/ADR-001-*`, `inventar/`, `pr_nr/`, `todo/`, dieser Changelog
  (Content-Materialisierung Welle 1, Marco-Content-Review offen).

## [33.4.0]

- Aktuelle autoritative Version laut `package.json`.
- Kern: Hex-CA + reell-wertige Physik (Schnee/Wasser/Collatz/Genetik) + HQST
  Quanten-Tight-Binding; Single-Source-Engine `src/lib/sim-engine.js`;
  ImageData-Raster-Fast-Path; opt-in off-main-thread Worker.
- H1 „GolHex Lab"-Kern (`golhex-lab-core.js`): BigInt-Collatz, Hexprisma-FVM,
  konservative Diffusion mit fail-closed Validierung (PR #122/#124).

> Frühere Versionsstände sind in Repo-Historie (git) + Release-Notes
> (`docs/release-notes-v17.14.md`) dokumentiert; retroaktive Voll-Backfill
> dieses Changelogs ist nicht erfolgt (bewusst — kein erfundener Verlauf).
</content>
