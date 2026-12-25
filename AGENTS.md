# AGENTS.md

Entry point for AI coding agents working in this repository.

## Start Here
Read [`ARCHITECTURE.md`](./ARCHITECTURE.md) before making any changes. It covers the monorepo layout, data flow, persistence, production infrastructure, UI conventions, commands, and gotchas.

## Non-Negotiable Rules
1. **Verify before finishing**: Always run and pass all three commands before concluding or pushing:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
2. **Match the theme & keep UI minimal**: Stay faithful to the flat `#262522` / `#302e2b` / `#81b64c` palette (`#ca3431` danger, `#5c9ce6` info, `#d6a64f` warn; zero gradients/glows/shadows).
   - Both `classic` (default) and `clean` share the same minimal active-game chrome (compact single-row top play header, full-bleed `#262522` board stage, and centered floating bottom `Reveal / Flag` pill). Toggling `uiTheme` changes only board rendering and animations (`classic` tiled board vs `clean` seamless no-grid slab with gap-free overlapping dark-framed revealed islands, subtle centered interior divider ticks strictly between adjacent revealed cells, completely flat borderless/tickless flagged islands with single-color flat flag silhouettes, and tactile animations).
   - Keep the top bar uncluttered during active matches (no global Elo badges, dimension pills, ANIM toggle, or Logout; settings and Logout live in Settings).
   - Keep the Lobby Private Room card to its 3 controls (`Create`, `ROOM CODE`, `Join`); room config lives inside the room lobby.
   - Keep mobile play unobstructed so the board fills the vertical space between the header/opponent indicator and the floating `Reveal / Flag` pill.
3. **CI/CD & public-repo hygiene**:
   - Pushing to `main` triggers `.github/workflows/deploy.yml`, which deploys over SSH using a GCP VM metadata SSH key stored in GitHub Actions secrets (`VM_HOST`, `VM_USER`, `VM_SSH_KEY`) to run `git pull`, `npm ci`, `npm run build`, and `pm2 restart mineduel --update-env`.
   - `.github/workflows/build-apk.yml` is a manual `workflow_dispatch` workflow that builds the Capacitor Android debug APK (`app-debug.apk`) using the `APP_URL` repository secret (or optional input override).
   - Never commit private IPs, host URLs, secrets, or sensitive host paths (this repository is public).
4. **Stay lightweight & isolated**: Production runs on a GCP `e2-micro` VM (~1 GB RAM + 2 GB swap) with local JSON persistence in the configured `DATA_DIR`. Avoid heavy dependencies, native addons, or unnecessary build tooling. Keep `mobile/` isolated with its own `package.json` outside root npm workspaces and `tsconfig.typecheck.json`.
5. **Preserve correctness & lifecycle hygiene**:
   - Never leak board seeds, unrevealed mine locations, or opponent cell coordinates before `round.ended`.
   - Clean up timers, `requestAnimationFrame` loops, `BoardRenderer` instances, and stale async callbacks in view `destroy()` methods.
   - Use surgical `patch*` helpers instead of full re-renders for live updates (like `onlineCount`) so active boards, inputs, and modals stay intact.
   - Do not overwrite `this.uiTheme` or `this.boardColors` inside `BoardRenderer.render()`; `setUiTheme()` and `setBoardColors()` must re-render immediately.
   - Desktop PC camera controls (wheel cursor-zoom and middle-click drag pan) are currently scoped to Solo (`desktopCameraControls: true`); leave `matchView.ts` untouched unless explicitly requested.
   - Board colors (`unrevealed` / `revealed`) live in `localStorage` and are configured inside Settings alongside a live 4×4 preview (keep the active gameplay header free of color pickers).
   - Update `tests/web/*.test.ts` `ClientSnapshot` fixtures whenever adding fields to `ClientSnapshot`.
   - Do not implement items in `FEEDBACK_NOTES.md` unless explicitly requested; when a requested item in `## Queued / Next` is completed, move it to `DONE.md` as a short 1-line `- [x]` entry rather than simply deleting it.
