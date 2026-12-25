# MineDuel — Architecture Reference

Competitive 1v1 Minesweeper monorepo with server-authoritative real-time multiplayer, solo play, replays, player profiles, and Elo rankings.

## 1. Project Overview & Tech Stack

- **Monorepo**: npm workspaces (`packages/*`, `apps/*`), ESM (`"type": "module"`).
  - `@minesweeper/protocol` — frozen WebSocket & REST contract, constants, runtime validators.
  - `@minesweeper/core` — pure, dependency-free game rules, solver, PRNG, Elo, metrics, replay reconstruction.
  - `@minesweeper/client-sdk` — platform-agnostic `GameClient` (HTTP + WebSocket state store, reconnects, presence).
  - `@minesweeper/web` — vanilla TypeScript SPA (HTML template view controllers, Canvas 2D board, Web Audio API synth, single CSS file; no UI framework).
  - `@minesweeper/server` — Node.js `http` + `ws` server with zero native/DB dependencies; serves `/api/*`, `/ws`, and built web static files when `apps/web/dist` exists.
- **Runtime & Toolchain**: Node.js `>=20.0.0` (Node 22 in production), TypeScript `^5.6.3` (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`), Vite `^5.4.11` (SPA build for web, SSR bundle for server), Vitest `^2.1.8` (`environment: 'node'`, `pool: 'forks'`), `tsx ^4.19.2`, `ws ^8.18.0`.

## 2. Directory Map

### Root
- `package.json` — workspace scripts (`dev`, `dev:web`, `build`, `build:web`, `build:server`, `start`, `typecheck`, `test`, `test:watch`).
- `tsconfig.base.json` — shared strict TS compiler config and `@minesweeper/*` source path aliases.
- `tsconfig.typecheck.json` — repo-wide no-emit typecheck spanning `packages/*/src`, `apps/*/src`, and `tests`.
- `vitest.config.ts` — Vitest config resolving workspace source aliases in `node` environment.
- `FEEDBACK_NOTES.md` — personal backlog notes (do not implement items unless explicitly requested).
- `scripts/summarize-feedback.mjs` — standalone Node.js script (separate from server runtime) that reads unprocessed entries from `${DATA_DIR}/feedback.jsonl` using `${DATA_DIR}/.feedback-cursor`, summarizes them via the Gemini REST API (`GEMINI_API_KEY` from env or `.env`), and appends dated English bullet summaries to `${DATA_DIR}/feedback-summary.md` (see `.env.example`).
- `.github/workflows/deploy.yml` — push-to-`main` SSH auto-deploy workflow to the GCP VM.
- `.github/workflows/build-apk.yml` — manual `workflow_dispatch` workflow building the Capacitor Android debug APK (`app-debug.apk`).
- `mobile/` — isolated Capacitor 7 Android WebView wrapper with its own `package.json` / `package-lock.json` (kept outside root npm workspaces and `tsconfig.typecheck.json`).
- `start-local.bat`, `start-cloudflare.bat`, `start-zerotier.bat`, `cloudflared.exe` — Windows local/tunnel launch scripts.

### `packages/protocol/src/`
- `contract.ts` — single source of truth for `PROTOCOL_VERSION` (`1`), `C2S_EVENTS`, `S2C_EVENTS`, payloads, `ERROR_CODES`, `RANKED_BOARD_CONFIG` (`16×16/40`), `CUSTOM_BOARD_LIMITS`, `BOARD_PRESETS`, `SERIES_LENGTHS` (`[1, 3, 5]`), and REST DTOs.
- `validators.ts` — runtime validation for C2S payloads, custom board configs, usernames, and passwords.
- `index.ts` — barrel re-export.

### `packages/core/src/`
- `types.ts` — core board, player state, click, metric, and Elo types.
- `prng.ts` — deterministic `cyrb128` hash + `sfc32` PRNG.
- `board.ts` — classic board generation, neighbor iteration, cell index helpers.
- `floodFill.ts` — reveal & flood-fill state transitions.
- `chord.ts` — chord reveal validation and execution.
- `solver.ts` — No-Guess logical solver and generator with repair/timeout fallback.
- `penalty.ts` — linear Classic mine penalty helpers (`+5s, +10s, +15s...`).
- `metrics.ts` — 3BV, 3BV/s, and efficiency calculations.
- `elo.ts` — standard Elo calculation (`INITIAL_ELO = 1200`, `K = 32`, min `100`).
- `replay.ts` — deterministic replay board and player-state reconstruction at any offset.
- `index.ts` — barrel re-export.

### `packages/client-sdk/src/`
- `transport.ts` — `ClientSocket`, `KeyValueStorage`, `SocketFactory` interfaces and `createMemoryStorage`.
- `client.ts` — `GameClient` managing auth tokens, REST calls, WS lifecycle/backoff, `4001` duplicate-tab handling, anonymous presence sockets (`connectPresence()`), 5s `ping`/`pong` clock sync, optimistic flag reconciliation, and `ClientSnapshot` subscriptions.
- `index.ts` — barrel re-export.

### `apps/server/src/`
- `index.ts` — process entry point; auto-detects `apps/web/dist` for SPA serving and handles `SIGINT`/`SIGTERM`.
- `server.ts` — `createGameServer()` wiring `http.Server`, `WebSocketServer` (`/ws`), `WsHub`, managers, and API handler.
- `config.ts` — `createDefaultConfig()` reading `PORT`, `HOST`, `DATA_DIR` plus match, rate-limit (`60` actions/s), anomaly, and No-Guess generation defaults.
- `http/apiRouter.ts` — REST endpoints, permissive CORS headers, and static SPA fallback serving.
- `ws/wsServer.ts` — `WsHub`: WS auth (`auth.hello`), duplicate-tab `4001` replacement, deduplicated online presence count tracking/broadcast (`presence.count`), rate limiting, and C2S dispatch.
- `auth/authService.ts` — guest creation, registration/login (`scrypt` + `timingSafeEqual`), session token lookup, user updates.
- `matchmaking/queueManager.ts` — 4 pools (`ranked`/`unranked` × `no_guess`/`classic`), Bo1 matches on `RANKED_BOARD_CONFIG`, expanding MMR match window (`250ms` tick).
- `rooms/roomManager.ts` — private room codes, share paths (`/?room=CODE`), host-only live config, ready state, match start/rematch hooks.
- `game/matchManager.ts` — active match registry and recently-ended grace map.
- `game/matchSession.ts` — authoritative round/series state machine (countdown, No-Guess sudden death, Classic chase deadline, disconnect/reconnect `board.sync`, Elo & replay persistence).
- `profile/profileService.ts` — public/private profile stats, Elo history, and filtered match history.
- `storage/repository.ts` — `StorageRepository` interface, `StoredUser`/`StoredSession`, `DEFAULT_USER_SETTINGS`, `toPublicUser`.
- `storage/fileStorage.ts` — zero-dep atomic temp-file + rename JSON storage plus append-only `anomalies.jsonl`.
- `storage/memoryStorage.ts` — in-memory `StorageRepository` for tests.
- `telemetry/rateLimiter.ts` — sliding-window per-user WS action limiter.
- `telemetry/anomalyLogger.ts` — logs `RATE_LIMITED`, `ULTRA_LOW_CLICK_INTERVAL`, `HIGH_CLICK_RATE`, and `HIGH_3BV_PER_SEC`.

### `apps/web/src/`
- `main.ts` — mounts 4-slot shell (`#slot-topbar`, `#slot-error`, `#slot-main`, `#slot-modal`), URL routing, controller wiring, settings cloud hydration, presence-only fast path, and `bootstrap()`.
- `styles.css` — single flat design-system stylesheet, variables, shared minimal active-game chrome across both `classic` and `clean` themes, animations, and responsive/mobile rules.
- `adapters/browserTransport.ts` — browser `WebSocket` and `localStorage` adapters for `GameClient`.
- `audio/soundEngine.ts`, `presets.ts`, `types.ts` — procedural Web Audio API sound engine with boosted pre-gain (`SFX_OUTPUT_BOOST`), soft-limiter `DynamicsCompressorNode`, linear `0..1` master volume, cooldown gating, and presets (`off`, `mat_tok`, `thock`, `soft_drop`, `muted_retro`).
- `canvas/boardRenderer.ts`, `boardCamera.ts`, `boardColors.ts`, `boardInput.ts`, `boardTouch.ts`, `boardAnimations.ts` — Canvas 2D board renderer supporting `classic` (tiled board, subtle micro-animations) and `clean` (seamless no-grid unrevealed slab with clipped inset backing, gap-free overlapping dark-framed revealed islands, subtle centered interior divider ticks strictly between adjacent revealed cells, flat borderless/tickless flagged islands, single-color flat flag silhouette, and tactile reveal/flag/wave animations), custom unrevealed/revealed color palettes with automatic luminance-based high-contrast number derivation (`boardColors.ts`), touch chord-preview parity with desktop, smooth opening/first-tap radial reveal waves, smooth camera settle (`animateToCenter`), pan/zoom camera (plus optional Solo-only `desktopCameraControls` for wheel cursor-zoom and middle-click drag pan), input mapping, and touch tap/long-press/pinch handling.
- `settings/preferences.ts` — `localStorage` helpers for sound preset/volume, animations, input mode, left-click chord, client-side `uiTheme: 'classic' | 'clean'` (default `'classic'`, key `ms_comp_ui_theme`), and custom board colors (`ms_comp_board_color_unrevealed`, `ms_comp_board_color_revealed`).
- `solo/soloEngine.ts`, `soloStorage.ts` — client-side `@minesweeper/core` runner (with background pause/resume timer tracking and win auto-flagging) plus local + registered-user cloud sync (`ms_comp_solo_*`).
- `views/`:
  - `authBar.ts` — top bar (brand button, subtle online count indicator, `Live` pill, profile/guest/auth buttons, `Settings` toggle) and Sign In / Register modal.
  - `brandNav.ts` — pure navigation decision logic when clicking the brand logo.
  - `lobbyView.ts` — hero (signed-out), matchmaking cards, queue dock, minimal 3-element Private Room card, Solo entry, leaderboard, and recent matches.
  - `roomView.ts` — Private Room lobby with room-code badge, one-click Copy button (with `execCommand` fallback), share link, player slots, and host-only live settings.
  - `matchView.ts` — live 1v1 match layout with shared minimal play header (exit, mines + timer, opponent indicator, quick board-style & settings icons), countdown/intro/chase/outcome banners, Canvas board, centered floating `Reveal / Flag` pill, mobile Details drawer, result & Elo deltas (classic DOM IDs preserved).
  - `progressCard.ts` — opponent/self progress stats cards and status badge formatters.
  - `soloView.ts` — Solo menu, personal bests table, and local play screen with shared minimal play header (back, restart, mines + timer, quick board-style & settings icons), centered floating `Reveal / Flag` pill, PC camera controls (mouse wheel cursor-zoom and middle-click drag pan), background visibility timer pause/resume, win auto-flagging, smooth circular enter/exit and opening wave transitions, board zoom-out/center settle, compact dismissible result card, and post-game `Start new game` bar.
  - `replayView.ts` — playback controls (play/pause, speed, scrubber), reconstructed side-by-side boards, and "Play Seed" handoff.
  - `profileView.ts` — public/private player profile, scope toggle, stats cards, and filtered match history.
  - `eloChart.ts` — flat SVG Elo history line chart.
  - `settingsView.ts` — sound presets/volume/previews, board style (`classic` / `clean`), customizable unrevealed/revealed board colors with Reset controls and a live 4×4 preview canvas, animations toggle, left-click chord toggle, profile visibility toggle, Send Feedback button, and Logout.
  - `feedbackModal.ts` — flat anonymous feedback modal (1000-char textarea, inline status/errors, auto-attached `theme`/`mode`/`viewport`/`platform` context) posting to `POST /api/feedback`.
  - `animUtils.ts` — lightweight DOM micro-animation helpers (`triggerAnimClass`, `flashTextIfChanged`).
  - `format.ts` — time, queue clock, mode, reason, and HTML escaping helpers.

### `tests/` (29 test files)
- `tests/core/` (5) — board/flood-fill, chord, metrics/replay, penalty/classic, No-Guess solver.
- `tests/server/` (11 + `testHelpers.ts`) — authority/security, concurrency, leaderboard/recent, No-Guess sudden death, online presence, profiles, reconnect/rooms, solo-runs privacy, unranked/guest restrictions, user settings, WS lifecycle (`4001` & backoff).
- `tests/web/` (13) — board animations, camera, input, touch, brand nav & online indicator, match UI readability, private room UI & copy button, profile view, progress card, settings view, solo engine/storage, sound engine, UI theme & Clean island geometry (`ui-theme.test.ts`).

## 3. Architecture & Data Flow

- **Shell & Routing (`apps/web/src/main.ts`)**: Four stable slots prevent unrelated updates from tearing down active boards or modals. URL paths map directly to views: `/` (Lobby, or active Room/Match), `/?room=CODE` (auto-creates a guest session if signed out and joins on WS connect), `/solo`, `/settings`, and `/profile/:username`. Each view controller exposes `render(snap)`, `bind(root)`, and (where timers/RAFs/renderers exist) `destroy()`.
- **HTTP REST API (`apps/server/src/http/apiRouter.ts`)**:
  - `GET /api/health` (includes `activeMatches`, `activeRooms`, `onlinePlayers`)
  - `POST /api/auth/guest`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
  - `GET /api/leaderboard`, `GET /api/matches/recent`
  - `GET /api/settings`, `PATCH|PUT /api/settings`
  - `POST /api/profile/visibility`, `GET /api/profile/:usernameOrId`, `GET /api/profile/:usernameOrId/matches`
  - `GET /api/solo/runs`, `POST /api/solo/runs`, `DELETE /api/solo/runs/:runId`
  - `GET /api/replays/:replayId`, `GET /api/rooms/:roomCode`
  - `POST /api/feedback` (anonymous write-only feedback collector with trimmed `1..1000` char validation and per-IP `3/min` rate limit; no public read endpoint)
  - Static SPA fallback to `index.html` when `staticDir` is configured.
- **WebSocket (`/ws`)**:
  - Authenticated clients send `auth.hello` (with bearer token + `PROTOCOL_VERSION`) and receive `auth.ok` containing `user`, `activeRoomCode`, `activeMatchId`, `queueMode`/`queueRanked`, `serverNowMs`, and `onlineCount`.
  - `ping`/`pong` runs every 5s to maintain `serverClockOffsetMs`.
  - Opening a second tab with the same session token marks the previous socket `replaced = true` and closes it with code `4001`; `GameClient` sets `SESSION_REPLACED` and stops auto-reconnect until manual takeover.
  - Signed-out visitors in Lobby/Solo open an anonymous presence socket via `client.connectPresence()` (keeping `connectionStatus === 'DISCONNECTED'`), receiving live `presence.count` broadcasts and upgrading in-place via `auth.hello` upon sign-in.
  - `WsHub.getOnlineCount()` deduplicates connected sockets as `uniqueAuthenticatedUserIds.size + openAnonymousSockets`.
- **Mode Flows**:
  - **Lobby & Matchmaking**: Registered users can queue Ranked or Unranked (`16×16/40`, Bo1); guests are restricted to Unranked (hidden Elo matching) and Custom rooms.
  - **Private Rooms**: Unranked custom matches (`Bo1`/`Bo3`/`Bo5`, configurable board `5–40 × 5–30`). Host edits settings live inside `RoomViewController`; setting changes reset opponent ready status.
  - **Active Matches**: `match.countdown` → `match.started` → gameplay (`game.reveal`/`game.chord` strictly server-validated; `game.flag` optimistic with `board.delta`/`flag.reconcile` reconciliation; `opponent.progress` carries summary metrics only; `classic.chase` triggers when one player finishes in Classic) → `round.ended` (first moment `seed` and `mines` are revealed) → `match.ended` (updates stats/Elo/replays).
  - **Solo Mode**: Runs locally in the browser using `@minesweeper/core` (`soloEngine.ts`); stores up to 200 runs per scope in `localStorage` and syncs with `/api/solo/runs` for registered accounts.
  - **Replays**: Fetched from `/api/replays/:replayId` (or passed locally from Solo) and deterministically reconstructed client-side via `@minesweeper/core/replay.ts`.

## 4. Persistence, Environment & Production Infrastructure

### Repo Persistence & Environment Variables
- `FileStorage` (`apps/server/src/storage/fileStorage.ts`) writes JSON atomically (temp file + rename) serialized per key via promise chains:
  - `users.json`, `sessions.json`, `matches.json` (capped at 500 entries)
  - `replays/<replayId>.json`
  - `solo-runs/<userId>.json` (capped at 200 entries per user)
  - `anomalies.jsonl` (append-only JSONL)
  - `feedback.jsonl` (append-only JSONL; write-only via `POST /api/feedback`; summarized offline into `feedback-summary.md` with `.feedback-cursor` by `scripts/summarize-feedback.mjs`)
- Tests use `InMemoryStorage` (`apps/server/src/storage/memoryStorage.ts`).
- Server env vars read in `apps/server/src/config.ts`:
  - `PORT` (default `3000`)
  - `HOST` (default `0.0.0.0`)
  - `DATA_DIR` (default `data`)

### Production Infrastructure
- **Hosting**: GCP Compute Engine `e2-micro` VM (Debian 13, ~1 GB RAM + 2 GB swap).
- **Runtime & Process Manager**: Node.js 22 managed by PM2 (`pm2 restart mineduel --update-env`).
- **Reverse Proxy & Domain**: Caddy reverse-proxying the configured domain (automatic HTTPS) to `127.0.0.1:3000`.
- **Storage & Env**: local JSON persistence inside the repo's gitignored `data/` folder (`DATA_DIR=data`, preserved across deploys), with `PORT=3000` and `HOST=127.0.0.1`.
- **CI/CD**:
  - `.github/workflows/deploy.yml` triggers on every push to `main` (serialized via `concurrency: group: mineduel-deploy`, `cancel-in-progress: false`), connects over SSH using a GCP VM metadata SSH key configured in GitHub Actions secrets (`VM_HOST`, `VM_USER`, `VM_SSH_KEY`), pulls `main`, runs `npm ci` and `npm run build`, and restarts the PM2 process with `DATA_DIR`, `PORT`, and `HOST` updated (`pm2 restart mineduel --update-env`).
  - `.github/workflows/build-apk.yml` is a manual `workflow_dispatch` workflow running on `ubuntu-latest` (Node 22, Java 21, Android SDK 35 installed via `sdkmanager`), reads `APP_URL` from repository secret (or optional `app_url` workflow input override), runs `npm ci` and `npx cap sync android` inside `mobile/` followed by `./gradlew assembleDebug --no-daemon`, and uploads `app-debug.apk` as the `app-debug` workflow artifact.

## 5. UI/Design & UX Conventions

- **Palette & Visual Style** (`apps/web/src/styles.css`): flat warm dark Chess.com-inspired theme, `3px` radius, `IBM Plex Sans` + `IBM Plex Mono` (`tabular-nums`), zero gradients, glows, or drop shadows.
  - `--bg: #262522`, `--surface: #302e2b`, `--surface-hover: #3a3834`, `--surface-inset: #22211e`
  - `--accent: #81b64c` (primary/win/online dot), `--danger: #ca3431` (mines/forfeit/errors), `--info: #5c9ce6` (unranked/opponent marker), `--warn: #d6a64f` (reconnecting)
- **Shared Minimal Active-Game Chrome** (both `classic` and `clean` themes):
  - During active Solo and 1v1 matches (`.app-shell.in-match`), both themes share the same quiet single-row top play header (exit/back, restart in Solo, mines remaining + timer, opponent indicator in 1v1, quick board-style toggle, and settings icon), full-bleed `#262522` stage/viewport, and centered floating two-icon `Reveal / Flag` pill at the bottom. Classic DOM IDs remain intact.
- **`classic` vs `clean` Board Style** (`uiTheme`, client-side `localStorage` key `ms_comp_ui_theme`, default `'classic'`):
  - Toggling `uiTheme` changes **only** board rendering and animations (not surrounding app chrome):
    - `classic` — mechanical tiled cell grid with subtle micro-animations (`100ms` reveal, `110ms` flag place, `90ms` flag remove).
    - `clean` — seamless no-grid `#35332f` unrevealed slab (clipped inset backing preventing outer-corner bleed), merged `#22211e` revealed islands framed by a gap-free overlapping `#1a1917` outer border with concentric convex and concave rounded corners and diagonal kiss fillets, very thin short centered `#363532` divider ticks strictly between adjacent revealed cells, completely flat borderless/tickless `#54514b` flagged islands with a single-color flat flag silhouette, and tactile animations (`170ms` reveal pop-in, `155ms` flag pop-in/merge, `140ms` unflag, fast capped `<= 45ms` radial multi-reveal wave delay, plus smooth opening/first-tap radial waves). Both modes respect `animationsEnabled`.
- **Minimal Top Bar** (Lobby/non-match views): `.topbar-left` holds the accessible `<button id="btn-brand-home">` (no `<div>` inside `<button>`) and `#online-players-indicator` (6px circular `#81b64c` dot + `<count> online`; border/background stripped under `.app-shell.in-match`). `.topbar-right` holds only the `Live` status pill (when signed in), username/profile or auth buttons, and `Settings`. Do **not** add global Elo badges, board dimension pills, ANIM toggle, or Logout to the top bar—audio, board style, animations, left-click chord, profile visibility, and Logout live inside Settings.
- **Inline Ranked Elo**: Shown only for registered users inside Lobby mode cards and Ranked match player bars (never for guests, Unranked, or Custom matches).
- **Minimal Lobby Private Room Card**: Contains strictly 3 controls (`Create`, `ROOM CODE` input, `Join`). Board presets, custom dimensions, mode, series length, and the one-click room code Copy button live inside `RoomViewController`.
- **Mobile Play & Focus Layout** (`@media (max-width: 768px)`): `100dvh` flex layout keeping the board unobstructed between the compact top header/opponent indicator and the floating `Reveal / Flag` pill.
- **Surgical DOM Patching**: Use `authBar.patchOnlineCount`, `lobbyView.patchQueueDock`, `matchView.syncMatchState`, `settingsView.patch`, and `soloView.patchMenu` instead of full `innerHTML` re-renders during live updates.

## 6. Commands & Workflow

Run from the repo root:

| Command | Purpose |
| --- | --- |
| `npm ci` | Clean install from `package-lock.json` |
| `npm run dev` | Run server in watch mode (`tsx watch apps/server/src/index.ts`) |
| `npm run dev:web` | Run Vite web dev server (`:5173`, proxies `/api` and `/ws` to `127.0.0.1:3000`) |
| `npm run typecheck` | Run `tsc -p tsconfig.typecheck.json --noEmit` across all packages, apps, and tests |
| `npm test` | Run Vitest test suite once (`vitest run`) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run build` | Build `@minesweeper/web` (`apps/web/dist`) then `@minesweeper/server` (`apps/server/dist/index.js`) |
| `npm run build:web` / `npm run build:server` | Build an individual workspace |
| `npm start` | Run built server (`node apps/server/dist/index.js`) |

## 7. Gotchas for Agents

- **Pushing to `main` deploys live**: `.github/workflows/deploy.yml` immediately pulls, builds, and restarts PM2 on production. Always run `typecheck`, `test`, and `build` before pushing.
- **`e2-micro` memory ceiling**: Production has ~1 GB RAM + 2 GB swap. Avoid heavy dependencies, native addons, or running concurrent heavy builds on the VM.
- **Mobile Focus mode layout**: Preserve the `100dvh` flex chain in `.app-shell.in-match.focus-mode`; do not inject extra headers or fixed overlays between the top bar collapse and `REVEAL / FLAG`.
- **Clean up view resources**: Clear `setTimeout`/`setInterval`, `requestAnimationFrame`, `BoardRenderer` instances, and guard in-flight async callbacks (e.g., epoch/request ID checks) inside view `destroy()` methods.
- **Presence & modal stability**: Keep `onlineCount` out of `AuthBarController.getRenderKey()` and keep the presence-only fast path in `main.ts` so unrelated connects/disconnects never wipe open modals, room inputs, or canvases.
- **Server-authoritative secrecy**: Never leak board seeds or unrevealed mine positions before `round.ended`, and never send opponent cell coordinates in `opponent.progress`.
- **Test environment & fixtures**: Vitest runs in `node` (no jsdom). DOM controller tests use lightweight stubs. Adding fields to `ClientSnapshot` requires updating fixtures in `tests/web/*.test.ts`.
- **Strict TypeScript**: `strict`, `noUncheckedIndexedAccess`, and `noImplicitOverride` are enabled across `tsconfig.base.json`.
- **Isolated `mobile/` wrapper**: Keep Capacitor/Android dependencies inside `mobile/` with its own `package.json`; do not add them to root npm workspaces or `tsconfig.typecheck.json`.
- **Public repository hygiene**: Never commit private IPs, host URLs/domains, secrets, or sensitive host paths anywhere in code or docs. Store deployment targets in GitHub Actions secrets (`VM_HOST`, `VM_USER`, `VM_SSH_KEY`, `APP_URL`).
- **Dynamic `BoardRenderer` theme switching**: Do not overwrite `this.uiTheme` inside `BoardRenderer.render()` from `this.callbacks.getUiTheme()`; the callback is read only in the constructor so explicit `setUiTheme()` calls take effect immediately.
- **Backlog notes**: Never implement items from `FEEDBACK_NOTES.md` unless explicitly requested.

## 8. Current Status & Next Steps

### Working State
- **Production Web & Server**: Push-to-`main` deploys cleanly via `.github/workflows/deploy.yml` (GCP `e2-micro` VM metadata SSH key secrets + PM2 restart).
- **Android APK Wrapper**: Isolated Capacitor 7 WebView wrapper under `mobile/` with manual `.github/workflows/build-apk.yml` workflow producing `app-debug.apk` from the `APP_URL` repository secret.
- **Shared Minimal Active-Game Chrome**: Compact single-row top play header, full-bleed `#262522` stage/viewport, and centered floating `Reveal / Flag` pill shared across both `classic` and `clean` (Solo also enables PC wheel cursor-zoom and middle-click drag pan).
- **Clean Board Style, Custom Colors & Live Preview**: Seamless no-grid `#35332f` unrevealed slab (customizable, clipped inset backing), gap-free overlapping `#1a1917`-framed `#22211e` revealed islands (customizable) with subtle revealed-only interior divider ticks, completely flat borderless `#54514b` flagged islands with single-color flat flag silhouettes, concentric convex/concave rounded corners with diagonal kiss fillets, tactile reveal/flag/wave animations (`animationsEnabled` respected), touch chord-preview parity, boosted compressor-limited SFX, Solo/Settings transitions, automatic high-contrast digit polarity via `boardColors.ts`, and a live 4×4 preview canvas in Settings.

### Optional Next Steps
- Run a visual & touch QA pass on desktop browsers and inside the Android Capacitor WebView (`app-debug.apk`) across `classic` and `clean` themes (especially diagonal clusters, concave corners, chord waves, and `Reveal / Flag` pill spacing).
- Add Android release signing (`assembleRelease` / keystore secrets) if publishing or distributing beyond debug builds.
- Optionally sync `uiTheme` to server `UserSettings` if a future protocol/API contract update is desired (currently client-side only in `localStorage`).
