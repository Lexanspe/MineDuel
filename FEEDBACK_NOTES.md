# Feedback Notes

> **Note:** Personal feedback backlog. Do not implement or modify any code for these items unless explicitly requested. Whenever an item in `## Queued / Next` is completed, move it to [`DONE.md`](./DONE.md) as a concise 1-line entry rather than simply deleting it.

## Queued / Next

### Mobile Touch Hover Fix & Setting
- Fix the issue where the hover highlight disappears prematurely after a short press on mobile.
- Add a Settings toggle to enable/disable touch hover on mobile.
- Even when enabled, detect screen panning/dragging and suppress hover while moving the board.

### Zoom Support (Multiplayer & Desktop)
- Enable zoom in / zoom out during multiplayer matches and on desktop (PC), not just mobile/solo.

### BO3 / BO5 Replay & Match History
- In match history and replays for multi-game series (BO3 / BO5), make all games/rounds accessible instead of showing only the final game, with navigation to switch between them.

### In-Match Chat (Beta)
- Add a basic chat feature so early testing can uncover bugs and UX improvements.

### Solo Play: Tap-to-Reveal & First-Click Seed
- On single/solo play, use a tap-to-reveal start and generate the board seed only after the first click.
- Guarantee a safe 3×3 opening around the first clicked cell.

## Ideas / Parked

### Classic (50/50) Penalty Alternative: Input Lockout vs. Time Penalty
- **Idea:** Replace the linear time penalty (`+5s, +10s, +15s...`) with a temporary input lockout/freeze (e.g., 5 seconds unable to click) after hitting a mine.
- **Pros:** Removes the "chase / Beat the Clock" waiting phase (first player to finish wins immediately) and simplifies the timer display to a single clock.
- **Cons / Concerns:**
  - Free think-time: players can read the board and plan moves during the freeze, potentially making it softer than an actual time penalty.
  - Even if the screen is blurred/dimmed during lockout, it can be bypassed via screenshots, recording, or DevTools since revealed cell data is already on the client.
  - Linearly scaling lockouts (`5 -> 10 -> 15 -> 20s`) would feel tedious and frustrating.
- **Status:** Parked idea — keep the current linear time penalty (`+5s, +10s, +15s...`) for now; revisit only if playtesting feedback strongly favors lockout.