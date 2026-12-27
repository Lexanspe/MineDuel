# Done

Concise archive of completed feedback items and polish passes (closed-issues style). Move finished entries from [`FEEDBACK_NOTES.md`](./FEEDBACK_NOTES.md) here as short 1-line bullets.

## Completed

- [x] **BO3/BO5 replay round selector layout** — Overrode `.filter-chip` full-width styling on `.replay-round-tab` (`width: auto; flex: 0 0 auto`), centered tabs with collapsible auto margins, and hid native horizontal scrollbars on `.replay-round-tabs`.
- [x] **Semantic online indicator color** — Decoupled topbar/play online dots, `.topbar-conn-pill.online`, and queue pulse glows from `--accent` using fixed `:root` `--online-green*` tokens outside `SITE_THEME_CSS_VARS`.
- [x] **Profile offline status color** — Replaced `.pill.online`/`.pill.offline` in `ProfileViewController` with `.profile-presence-pill` (`is-online` semantic green, `is-offline` muted neutral grey).

- [x] **Wider Replay Speed Slider (up to 10x)** — Widened `.replay-speed-slider` and switched to 13 discrete speed stops (`0.25x–10x`, index-mapped) with clean float-free labels.
- [x] **Inspect mode top speed slider** — Added `#replay-inspect-speed-slider` and live readout to `.replay-inspect-topbar`, kept synchronized with the main replay speed control across Inspect open/close.
- [x] **Replay endgame animations** — Kept replay animations active after reaching `durationMs` to play win auto-flag and loss explosion/shake/mine-sweep FX (static board in normal view, full camera settle with input lock in Inspect mode).

- [x] **Atomic `Switch Queue`** — Allowed `QueueManager.enqueue()` to silently leave an existing different pool and join the newly selected mode/tier atomically while preserving `ALREADY_IN_QUEUE` for duplicate same-pool joins.
- [x] **Crisp viewport-aware zoom rendering** — Sized interactive canvases to visible viewport dimensions × DPR (`<= 4096px`), rendered directly at `camera.zoom * fitScale` with visible-cell culling, and removed CSS transform upscaling blur up to 800%.
- [x] **Unified & split Site/Board color presets** — Added `Keep Site UI & Board Colors Synced` (default `ON`, persisted) with animated collapsible `Site UI Color` and `Board UI Color` pickers and CSS custom-property palettes across all 6 presets.
- [x] **Restored Profile open animation** — Added one-shot `shouldAnimateEnter()` / `markEnterAnimated()` tracking so opening Profile animates once without flickering on internal filter/scope updates.
- [x] **Matched Settings toggle-back transition** — Replaced the delayed `.settings-exit` stall with direct navigation so closing Settings plays the same `.view-enter` transition as switching tabs directly.
- [x] **Softened queue online glow + fade in/out** — Replaced the sharp border wave with a feathered ambient radial glow (`opacity` `420ms` fade in/out, gentle `3.2s` breathing loop) respecting `prefers-reduced-motion`.

- [x] **Session replace auto-dequeue** — Automatically dequeued replaced WebSocket sessions (`4001`) on the server and cleared displaced client queue state so ghost queue entries cannot match.
- [x] **Custom lobby reconnect unready** — Reset non-host guest ready status to `Not Ready` on disconnect, reconnect, and rejoin inside Custom Room lobbies.
- [x] **Custom room host Kick button** — Added `room.kick` protocol/server validation and a host-only `Kick` button returning removed guests to the lobby with a clear notification.
- [x] **Hover/drag highlight strict number guard** — Added `isRevealedNumberCell()` and `chordPressActive` tracking so chord/hover highlights clear immediately when dragging off revealed number cells onto empty, hidden, flagged, or invalid areas.
- [x] **Removed white ring on revealed mines** — Removed `drawDetonatedMarker` rings around `mine_hit` icons in both Classic and Clean themes while keeping the mine icon and outer red border intact.

- [x] **Custom board limit tooltips centered** — Centered each wheel boundary tooltip directly beneath its own `WIDTH`, `HEIGHT`, or `MINES` input inside the reserved bottom lane across Custom Room and Solo setup.
- [x] **Feedback action breadcrumbs** — Added a privacy-safe 40-event client ring buffer (views, modals, key actions, errors, network status) persisted and summarized with feedback submissions.
- [x] **Threshold-gated matchmaking ETA** — Tracked rolling per-pool wait-time medians on the server and surfaced `Est. wait` in the queue dock only when recent-match and active-player thresholds are met.
- [x] **Queue online indicator pulse** — Removed the duplicate online counter from the queue dock and added a gentle breathing pulse (`is-queued-pulse`, respecting `prefers-reduced-motion`) plus directional digit rolls on the existing online indicator while queued.

- [x] **Replay speed slider** — Replaced the 4 fixed speed buttons with a stepped `0.25x–4x` slider (`#replay-speed-slider`, `0.25x` increments) with clean float-free labels and seamless mid-playback speed changes.
- [x] **Replay Spacebar shortcut** — Added `Space` play/pause toggle across normal Replay and fullscreen Inspect views with scroll prevention and text-input/IME/modal guards.
- [x] **Replay pause icon** — Replaced the square stop indicator with matching inline SVG play triangle and two-bar pause (`||`) icons.
- [x] **Soft mid-game flood-fill reveal** — Added an outward radial `easeInOutQuad` ripple (capped `<= 400ms`, zero camera movement) for multi-cell reveals (`>= 4` cells) across Classic and Clean themes.
- [x] **Custom board scroll input** — Added mouse-wheel incrementing/decrementing with dynamic mines clamping and temporary boundary toasts on Custom Room and Solo custom Width/Height/Mines fields.

- [x] **Profile animation flicker fix** — Removed duplicate `view-enter` class inside `ProfileViewController` and added `getRenderKey`/`patch` surgical DOM updates for stats scope, Elo chart mode, and match history filters.
- [x] **Camera parameters strictly in Debug Mode** — Removed `k`/peak/duration readouts and debug hints from the user-facing Settings Camera card so all camera tuning controls live strictly inside `Debug Mode`.
- [x] **Curated color presets (PC & Mobile)** — Added 6 explicit hex `BOARD_COLOR_PRESETS` (`Default`, `Slate`, `Forest`, `Sandstone`, `Midnight`, `Parchment`) with split-tone swatches and active highlight in Settings on both desktop and mobile.
- [x] **Custom room Host / Not Ready / Ready badges** — Replaced ambiguous green `Online` pills with distinct amber `Host`, muted grey `Not Ready`, green `Ready`, and muted red `Offline` badges.
- [x] **Outer board border mine-hit shake** — Moved the mine-hit shake transform from the Canvas 2D context to the outer `.board-stage-frame` wrapper and removed conflicting CSS keyframe `transform`s.
- [x] **Feedback textarea auto-grow** — Disabled manual resize (`resize: none`) and added smooth JS height auto-grow clamped to `88–220px`.
- [x] **Default volume & Device badge polish** — Changed default sound volume from `55%` to `50%` on web/server and updated the `Touch Hover Highlight` scope tag from `Mobile` to `Device`.

- [x] **MP Forfeit button** — Replaced the active multiplayer back button with an explicit `Forfeit` button wired through the confirmation modal (`Forfeit Match?` / `Forfeit Series?`), reverting to the exit chevron once ended.
- [x] **BO3 / BO5 match-wide forfeit** — Made `handleForfeit` forfeit the entire series immediately (including during intermission), cancel `nextRoundTimer`, guard `MATCH_COUNTDOWN` against recently ended IDs, and record the opponent's win.
- [x] **Mine count bounds & 0.00s auto-draw fix** — Added shared mode-aware `getMineCountBounds` / `validateCustomBoardConfig` (5% min, 28% max No-Guess, 60% max Classic, at least 11 safe cells) enforced on protocol, server rooms/solo API, Solo setup, and Private Room setup with auto-clamping on mode switch.
- [x] **Draws end as Draw** — Ended tied Bo1 matches (and final/unwinnable tied series rounds) immediately as `DRAW` with zero auto-replay or extra round timer.
- [x] **Opponent mine hit feedback & endgame board lock** — Locked `BoardRenderer` interaction immediately on any round/match end, suppressed automatic mine flashes on the winner's board for opponent mine hit / forfeit, emphasized the green top outcome banner, and triggered the endgame camera zoom-out animation on win.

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
