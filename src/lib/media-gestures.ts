/**
 * Pure gesture math for the media viewer (plan step 11: mobile viewer with
 * swipe navigation and touch zoom). Kept free of DOM/React so the swipe
 * classification and pinch scaling can be unit-tested with `node --test`
 * (see media-gestures.test.ts); media-viewer.tsx turns pointer events into
 * the deltas consumed here.
 */

/** Photo zoom limits in the viewer (1 = fit to stage). */
export const MIN_SCALE = 1;
export const MAX_SCALE = 4;

export function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

/**
 * Horizontal travel (px) before a drag counts as a swipe to prev/next.
 * Deliberately large (raised from 60 after mobile testing, then again
 * at user's request): navigation fires the moment the threshold is
 * crossed mid-drag, so a small value made casual drags flip items
 * unexpectedly and felt jittery. ~180px is close to half a phone-width
 * drag — only a committed swipe registers.
 */
export const SWIPE_THRESHOLD_PX = 180;
/** Downward travel (px) before a drag counts as swipe-down-to-close. */
export const SWIPE_DOWN_THRESHOLD_PX = 200;
/**
 * A horizontal swipe must be at least this many times longer than its
 * vertical travel. Kept low (1.15): real drags arc — a mouse drag in
 * Chrome DevTools device mode, or a thumb swipe on a phone, routinely
 * drifts down-left at a ~1.2:1 ratio and must still navigate. The
 * stricter down-swipe dominance below keeps a mostly-horizontal drag
 * from accidentally dismissing the viewer.
 */
export const SWIPE_DOMINANCE = 1.15;
/** Downward swipes must dominate by this much to dismiss (vs. navigate). */
export const SWIPE_DOWN_DOMINANCE = 1.5;
/**
 * Minimum same-direction travel for the remembered-intent fallback in
 * `resolveSwipe` (half the full swipe threshold): far enough that
 * dragging out and clearly back toward origin still cancels.
 */
export const SWIPE_INTENT_MIN_PX = 90;

export type SwipeDirection = "prev" | "next" | "down";

/**
 * Classify a completed drag from its total delta. A leftward swipe moves
 * to the next item (content follows the finger), a rightward swipe goes
 * back, and a long downward swipe dismisses the viewer. Returns null for
 * short or diagonal drags — callers snap the item back to rest.
 */
export function classifySwipe(dx: number, dy: number): SwipeDirection | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX >= SWIPE_THRESHOLD_PX && absX >= absY * SWIPE_DOMINANCE) {
    return dx < 0 ? "next" : "prev";
  }
  if (dy >= SWIPE_DOWN_THRESHOLD_PX && dy > absX * SWIPE_DOWN_DOMINANCE) {
    return "down";
  }
  return null;
}

/**
 * Resolve a released drag, with an intent fallback for arcing drags.
 * `intent` is a direction the drag classified as at some earlier point
 * (recorded by the caller on every move); real drags often start clean
 * and horizontal, then curve diagonally before release, so the final
 * delta alone would wrongly snap back. The fallback only applies when
 * the release point is still meaningfully displaced in the intent's
 * direction (≥ SWIPE_INTENT_MIN_PX), so dragging back to near origin
 * still cancels. A direct classification of the final delta always wins.
 */
export function resolveSwipe(
  dx: number,
  dy: number,
  intent: SwipeDirection | null,
): SwipeDirection | null {
  const direct = classifySwipe(dx, dy);
  if (direct) return direct;
  if (intent === "next" && dx <= -SWIPE_INTENT_MIN_PX) return "next";
  if (intent === "prev" && dx >= SWIPE_INTENT_MIN_PX) return "prev";
  if (intent === "down" && dy >= SWIPE_INTENT_MIN_PX) return "down";
  return null;
}

/** Distance between two pointers — the input to pinch scaling. */
export function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Scale for a pinch: the start scale multiplied by how much the pointer
 * spread has grown since the pinch began, clamped to the zoom limits.
 * A zero/negative start distance (degenerate first frame) keeps the
 * current scale instead of dividing by zero.
 */
export function pinchScale(
  startScale: number,
  startDistance: number,
  currentDistance: number,
): number {
  if (startDistance <= 0 || currentDistance <= 0) return clampScale(startScale);
  return clampScale(startScale * (currentDistance / startDistance));
}
