/**
 * Pacing for the decorative WebGL backgrounds (Dither, the homepage laser).
 * They drift slowly, so 30 drawings a second look the same as the 144 a fast
 * monitor would ask for. And when the page can't even keep 25 frames a second,
 * they stop moving: whatever the cause, a background must not make it worse.
 * Pure - tests/ambient-frame.test.mjs.
 */
const DRAW_MS = 1000 / 30;
const MIN_FPS = 25;
const WINDOW_MS = 3000;

// One verdict for the whole page: two canvases share one graphics card.
let frames = 0;
let elapsed = 0;
let lastSeen = 0;
let tooSlow = false;

/** Call once per animation frame of each canvas; canvases in the same frame pass the same `now`. */
export function isPageTooSlow(now: number): boolean {
  const gap = now - lastSeen;
  if (tooSlow || gap === 0) return tooSlow;
  lastSeen = now;
  // A gap this long is a hidden tab, not a slow page: start counting again.
  if (gap > 1500) frames = elapsed = 0;
  else {
    frames++;
    elapsed += gap;
  }
  if (elapsed >= WINDOW_MS) {
    tooSlow = (frames * 1000) / elapsed < MIN_FPS;
    frames = elapsed = 0;
  }
  return tooSlow;
}

/** Whether to draw now; 4 ms of slack keeps a 60 Hz screen on every second frame. */
export const isDrawDue = (now: number, lastDrawn: number) => now - lastDrawn >= DRAW_MS - 4;
