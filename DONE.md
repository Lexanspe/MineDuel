# Done

Concise archive of completed feedback items and polish passes (closed-issues style). Move finished entries from [`FEEDBACK_NOTES.md`](./FEEDBACK_NOTES.md) here as short 1-line bullets.

## Completed

- [x] **Solo tap-to-reveal & first-click seed** — Started normal Solo boards blank with a subtle `Tap to reveal` prompt, deferred seed & mine generation until the first click with a guaranteed safe 3×3 opening centered on that cell, started the timer on first reveal, and kept `Replay this Seed` deterministic.
- [x] **BO3 / BO5 replay & match history** — Exposed all series `replayIds` in match history and match end summaries, and added `Game 1..N` tabs with round winner badges plus `Prev / Next` controls in `ReplayViewController` while keeping single-game records clean.
- [x] **Mobile touch hover fix & setting** — Made touch hover pan-aware (65ms delay, 8px drag/pinch cancel, steady press-and-hold without premature flicker), added a persisted **Touch Hover Highlight** toggle in Settings, and scoped CSS `:hover` to `@media (hover: hover) and (pointer: fine)`.
- [x] **Zoom support (Multiplayer & Desktop)** — Enabled desktop camera controls (mouse wheel + trackpad pinch cursor-zoom, middle-click drag pan, and zoom reset readout pill) in 1v1 multiplayer matches alongside Solo and mobile touch pinch-zoom.
- [x] **Clean theme flag, border & layer harmony** — Gave flagged cells a distinct background with a continuous revealed-color dividing border against unrevealed cells, removed outer borders on revealed cells and the dark outer board frame, and scaled Clean flag icons slightly smaller.
- [x] **Numbers & color settings** — Reduced revealed cell number sizing for cleaner breathing room and added a persisted **Number Colors** (`Colored` / `Monochrome`) setting applied immediately to boards and the 4×4 Settings preview.
- [x] **Auto-flag remaining mines on win/clear** — Converted unflagged mines to flags (animated `flag_place`, theme-matched flag icons) and zeroed the mine counter on win across Solo, 1v1, and Replay; mine icons and the "Show Mines" toggle appear only on losses.
- [x] **Pause Solo timer in background** — Paused Solo elapsed timer on `visibilitychange`/`pagehide` and resumed seamlessly on return without adding background time (multiplayer timers remain server-authoritative).
- [x] **Clean board rendering polish** — Fixed outer/inner corner bleed, switched Clean flags to single-color flat silhouettes, added minimal centered dividers strictly between adjacent revealed cells, and kept flagged cells borderless/tickless. (`db42b34`)
- [x] **Mobile number-press / chord preview highlight** — Reused desktop chord-preview highlight on touch input, clearing on release, cancel, pan, or pinch in both `classic` and `clean` themes. (`db42b34`)
- [x] **SFX loudness boost & soft limiter** — Added `SFX_OUTPUT_BOOST` pre-gain into a `DynamicsCompressorNode` soft limiter with smooth `0%–100%` master volume scaling. (`db42b34`)
- [x] **UI transitions & animations** — Added Solo circular expand/exit, Settings fade/slide, opening/first-tap radial reveal waves, end-of-game board center settle with compact dismissible result card, and post-game `Start new game` bar (`animationsEnabled` respected). (`db42b34`)
- [x] **Solo PC camera controls & custom board colors** — Added Solo-only mouse-wheel cursor zoom and middle-click drag pan, plus unrevealed/revealed color pickers with automatic high-contrast numbers and a live 4×4 preview in Settings. (`464f318`)
