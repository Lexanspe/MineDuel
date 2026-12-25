# Feedback Notes

> **Note:** Personal feedback backlog. Do not implement or modify any code for these items unless explicitly requested.

### Classic (50/50) Penalty Alternative: Input Lockout vs. Time Penalty
- **Idea:** Replace the linear time penalty (`+5s, +10s, +15s...`) with a temporary input lockout/freeze (e.g., 5 seconds unable to click) after hitting a mine.
- **Pros:** Removes the "chase / Beat the Clock" waiting phase (first player to finish wins immediately) and simplifies the timer display to a single clock.
- **Cons / Concerns:**
  - Free think-time: players can read the board and plan moves during the freeze, potentially making it softer than an actual time penalty.
  - Even if the screen is blurred/dimmed during lockout, it can be bypassed via screenshots, recording, or DevTools since revealed cell data is already on the client.
  - Linearly scaling lockouts (`5 -> 10 -> 15 -> 20s`) would feel tedious and frustrating.
- **Status:** Keep the current linear time penalty (`+5s, +10s, +15s...`) for now; revisit only if playtesting feedback strongly favors lockout.

### Mobile Number-Press / Chord Preview Highlight Missing
- **Issue:** Pressing/holding a revealed number cell already highlights its adjacent unrevealed neighbors on desktop, but this preview highlight does not trigger on mobile touch input.
- **Goal:** Reuse the exact existing desktop press-highlight/chord-preview behavior on touch (`touchstart`/`pointerdown`, cleared on release/cancel/pan/pinch) for both `classic` and `clean` themes.
- **Status:** Backlog (beta-tester feedback); not yet implemented.

### Sound Effects (SFX) Too Quiet on Mobile
- **Issue:** Even with in-app volume set to 100% and phone volume turned up, SFX are barely audible over background music.
- **Goal:** Significantly boost master/per-effect output gain with a `DynamicsCompressorNode` (or soft limiter) to prevent clipping on multi-cell reveals/chords.
- **Status:** Backlog (beta-tester feedback); not yet implemented.
