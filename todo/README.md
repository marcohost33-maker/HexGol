# todo/ — OFFENE_THEMEN (GolHex)

Lokaler Anschluss an das Vero-`OFFENE_THEMEN`-Board. Single-Source für
repo-lokale offene Punkte; strategische/übergreifende Themen laufen im
zentralen `OFFENE_THEMEN.md` (Vero Meta).

## Offene Themen (Stand 2026-12-17)

- **H1 Voll-Validierung** — `golhex-lab-core.js` hat interne Verifikations-Fixtures,
  aber keine vollständige Validierung (siehe `docs/H1_NUMERICAL_VERIFICATION_PLAN.md`).
- **Mobile/PWA Real-Device-Gate** — kein „läuft/validiert" ohne Beleg vom echten
  Ziel (`docs/HEXGOL_MOBILE_DEPLOY_AUDIT_2026-07-01.md`).
- **PWA network-first-Nav** — `index.html` NICHT als Offline-Shell cachen
  (bekannte NR-Klasse #126, torn shell vermeiden).
- **Geometrie/Mesh-Bridge** — validierte Export-Pipeline (ADR-001, Roadmap M3) offen.
- **Golden-Vector-Abnahme in golhex-3d** — Produzentenseite liegt vor: Life v1/v2 und
  Wasser v1 (`contracts/`). Offen ist die Konsumentenseite: `golhex-3d` muss die Fixtures
  unveraendert uebernehmen und gegen jeden Checkpoint pruefen (R03-Re-Audit 2026-11-19,
  `HEXGOL_PRODUCER_PARITY`). Bekannte Luecke des Wasser-Vertrags: FMA-Kontraktion wird
  nicht erkannt (`pr_nr/NR-water-golden-fma-blind-spot.md`). Weitere Profile (INT-Regeln, Masken/Rahmenformen, Schnee)
  erst bei Bedarf des Konsumenten.
- **Dependabot** — Stand 2026-12-17 (per GitHub-API geprueft): #223, #225, #226 gemergt;
  #198, #208 (TypeScript 7), #213, #224 geschlossen ohne Merge. Offen: #233 (testing-Gruppe),
  #238 (actions/setup-node 7.2.0), #239 (vite-Gruppe), #240 (fake-indexeddb 6.2.9) —
  in einer CI-Runde buendeln. TypeScript 7 bei Bedarf getrennt neu bewerten.
- **Liegengebliebene PRs** — #175, #178 (CSP, September) entscheiden: mergen oder schliessen.
- **Snapshot-Provenienz auf echtem iPhone** — das PNG traegt seit 2026-12-17 die Laufdaten
  (iTXt `golhex.snapshot`); Chromium-e2e belegt Einbetten + Zuruecklesen. NICHT belegt:
  Teilen-Sheet in iOS Safari auf echtem Geraet (User-Activation) und ob Messenger den
  Chunk beim Weiterleiten entfernen (dann meldet „Laden" ehrlich „keine Laufdaten").
- **HQST-Solver-Gate (v34+-Plan aus R2-Bericht)** — `hqstCnContraction(J,V,dt)` existiert
  (heute 0.225 < 1). Ein UI-Gate ist erst noetig, wenn J/V/dt einstellbar werden; dann
  dort fail-closed pruefen statt erst die Divergenz-Schranke greifen zu lassen.
- **Repo-Standard-14** — Content-Materialisierung erfolgt (Welle 1); copier-Adoption
  (`.copier-answers.yml`) + Equalita-Verifikation + Marco-Content-Review offen.

> Erledigtes wird nach `archiv/` datiert verschoben, nicht still gelöscht.
> Priorisierung: Marco-zu-bestätigen.
