# Feedback Notes

> **Note:** Personal feedback backlog. Do not implement or modify any code for these items unless explicitly requested. Whenever an item in `## Queued / Next` is completed, move it to [`DONE.md`](./DONE.md) as a concise 1-line entry rather than simply deleting it.

## Queued / Next

### Batch 2 — P1 (High: UI/UX Bugs & Settings Cleanup)
- **Profile Animation Flickering:** Fix double-triggered / flickering animations when clicking items in the Profile view.
- **Move Camera Settings to Debug Mode:** Remove user-facing camera speed / `k` value controls from standard Settings and keep them exclusively inside `Debug Mode`.
- **Color Presets (Add to PC & Curate Palette):** Add color presets to desktop/PC and replace browser-dependent colors with curated, consistent palettes.
- **Custom Room Ready / Host States:** Differentiate `Host`, `Not Ready` (neutral/muted), and `Ready` (green) instead of showing green `online`/`ready` badges for everyone.
- **Board Shake Includes Outer Border:** Apply the mine-hit shake animation to the outer board wrapper so the border shakes together with the inner grid.
- **Feedback Textarea Auto-Grow:** Disable manual resize handles (`resize: none`) on the feedback message box and auto-grow height as the user types.
- **Minor Settings Polish:** Change default volume from `55` to `50`; change the `mobile` badge/icon next to Desktop Hoverlight to `device`.

### Batch 3 — P2 (Medium: Replay & Gameplay Polish)
- **Replay Speed Slider:** Replace the 4 static replay speeds with a smooth stepped slider (e.g., `0.25x`–`4.0x` in clean increments; no messy floats like `192.31%`).
- **Replay Spacebar Shortcut:** Pressing `Space` in Replay toggles play/pause (ignoring text inputs and preventing page scroll).
- **Replay Pause Icon:** Replace the square stop icon with a standard two-bar pause icon (`||`).
- **Soft Multi-Cell Flood-Fill Reveal:** Make large mid-game flood-fill reveals animate softly (similar to the opening reveal) without moving or zooming the camera.
- **Custom Room Scroll Input:** Allow mouse-wheel incrementing/decrementing on width, height, and mine count inputs with a small temporary boundary toast/tooltip when hitting min/max limits.

### Batch 4 — P3 (Low / Infrastructure & Future-Ready)
- **Feedback Action Tracker (Breadcrumbs):** Capture a lightweight ring-buffer of recent user interactions (views, clicks, mode switches, errors) alongside device info in feedback submissions.
- **Matchmaking ETA Infrastructure:** Build backend rolling wait-time estimation per mode, but only surface ETA in the UI once active player / recent match volume crosses a minimum threshold.
- **Queue Online Counter Animation:** Add a subtle transition animation when the online player count changes while in queue.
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