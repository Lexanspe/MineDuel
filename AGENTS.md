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
   - Keep the top bar uncluttered during active matches (no global Elo badges, dimension pills, ANIM toggle, or Logout; settings and Logout live in Settings).
   - Keep the Lobby Private Room card to its 3 controls (`Create`, `ROOM CODE`, `Join`); room config lives inside the room lobby.
   - Keep mobile Focus mode unobstructed so the board fills the vertical space between the opponent bar and `REVEAL / FLAG`.
3. **Production auto-deploy**: Pushing to `main` triggers `.github/workflows/deploy.yml`, which deploys over SSH using repository secrets (`git pull`, `npm ci`, `npm run build`, and `pm2 restart mineduel --update-env`) on the live GCP `e2-micro` VM.
4. **Stay lightweight**: Production runs on a GCP `e2-micro` VM (~1 GB RAM + 2 GB swap) with local JSON persistence in the configured `DATA_DIR`. Avoid heavy dependencies, native addons, or unnecessary build tooling.
5. **Preserve correctness & lifecycle hygiene**:
   - Never leak board seeds, unrevealed mine locations, or opponent cell coordinates before `round.ended`.
   - Clean up timers, `requestAnimationFrame` loops, `BoardRenderer` instances, and stale async callbacks in view `destroy()` methods.
   - Use surgical `patch*` helpers instead of full re-renders for live updates (like `onlineCount`) so active boards, inputs, and modals stay intact.
   - Update `tests/web/*.test.ts` `ClientSnapshot` fixtures whenever adding fields to `ClientSnapshot`.
   - Do not implement items in `FEEDBACK_NOTES.md` unless explicitly requested.
