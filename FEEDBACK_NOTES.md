# Feedback Notes

> **Note:** Personal feedback backlog. Do not implement or modify any code for these items unless explicitly requested. Whenever an item in `## Queued / Next` is completed, move it to [`DONE.md`](./DONE.md) as a concise 1-line entry rather than simply deleting it.

## Queued / Next

### Batch C — P2 (Medium: Replay Polish & Endgame FX)
- **Wider Replay Speed Slider (Up to 10x):** Increase the physical width of the replay speed slider and raise the maximum speed to `10x` with clean stepped values.
- **Inspect Mode Top Speed Slider:** Add the same speed slider to the top bar when watching a replay in fullscreen `Inspect` mode.
- **Replay Endgame Animations:** Play explosion and win animations at the final tick instead of cutting off abruptly (keep the camera static in normal replay view; enable full endgame zoom/camera animation in `Inspect` mode).

### Backlog / Future
- **In-Match Chat (Beta):** Add a basic chat feature so early testing can uncover bugs and UX improvements.

## Ideas / Parked

### Classic (50/50) Penalty Alternative: Input Lockout vs. Time Penalty
- **Idea:** Replace the linear time penalty (`+5s, +10s, +15s...`) with a temporary input lockout/freeze (e.g., 5 seconds unable to click) after hitting a mine.
- **Pros:** Removes the "chase / Beat the Clock" waiting phase (first player to finish wins immediately) and simplifies the timer display to a single clock.
- **Cons / Concerns:**
  - Free think-time: players can read the board and plan moves during the freeze, potentially making it softer than an actual time penalty.
  - Even if the screen is blurred/dimmed during lockout, it can be bypassed via screenshots, recording, or DevTools since revealed cell data is already on the client.
  - Linearly scaling lockouts (`5 -> 10 -> 15 -> 20s`) would feel tedious and frustrating.
- **Status:** Parked idea — keep the current linear time penalty (`+5s, +10s, +15s...`) for now; revisit only if playtesting feedback strongly favors lockout.