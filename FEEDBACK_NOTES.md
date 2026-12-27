# Feedback Notes

> **Note:** Personal feedback backlog. Do not implement or modify any code for these items unless explicitly requested. Whenever an item in `## Queued / Next` is completed, move it to [`DONE.md`](./DONE.md) as a concise 1-line entry rather than simply deleting it.

## Queued / Next

### Batch B — P1 (High: Render Quality, Theme System & Transition Polish)
- **Sharp High-Zoom Rendering:** Eliminate blurriness when zooming in (Solo, MP, Replay Inspect) by rendering crisply at the active zoom/DPR scale.
- **Unified Color Picker + Split Site/Board Colors:** Make the main color preset control both Site UI and Board UI by default, with a toggle underneath ("Keep Site UI & Board Colors Synced"). Turning it off animates open separate **Site UI** and **Board UI** pickers, both pre-selected to the currently active color.
- **Restore Profile Open Animation:** Bring back the smooth entrance animation when opening the Profile view without re-triggering or flickering on internal clicks.
- **Settings Re-Click Transition:** Clicking the Settings icon again to return to the previous tab should play the same crisp tab-switch entrance animation as clicking that tab directly.
- **Softer Queue Online Indicator + Fade In/Out:** Soften the harsh/sharp queue animation on the top-left online indicator and add smooth fade-in/fade-out transitions when entering and leaving the queue.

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