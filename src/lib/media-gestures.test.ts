/**
 * Unit tests for the media-viewer gesture math (plan step 11). Run with
 * `pnpm test` (Node's built-in test runner; no extra framework).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  clampScale,
  classifySwipe,
  MAX_SCALE,
  MIN_SCALE,
  pinchScale,
  pointerDistance,
  resolveSwipe,
  SWIPE_DOWN_THRESHOLD_PX,
  SWIPE_THRESHOLD_PX,
} from "./media-gestures.ts";

describe("classifySwipe", () => {
  test("swiping left goes to the next item, right goes to the previous", () => {
    assert.equal(classifySwipe(-SWIPE_THRESHOLD_PX, 0), "next");
    assert.equal(classifySwipe(-200, 40), "next");
    assert.equal(classifySwipe(SWIPE_THRESHOLD_PX, 0), "prev");
    assert.equal(classifySwipe(180, -30), "prev");
  });

  test("a long downward swipe dismisses the viewer", () => {
    assert.equal(classifySwipe(0, SWIPE_DOWN_THRESHOLD_PX), "down");
    assert.equal(classifySwipe(40, 250), "down");
  });

  test("casual short drags do not register (threshold raised against jitter)", () => {
    // A ~90px drag flipped items under the old 60px threshold; it must
    // now snap back, horizontally and (at 150px) downward alike. Even a
    // 150px horizontal drag — past the earlier 120px threshold — is not
    // enough anymore.
    assert.equal(classifySwipe(-90, 0), null);
    assert.equal(classifySwipe(90, 10), null);
    assert.equal(classifySwipe(-150, 0), null);
    assert.equal(classifySwipe(0, 150), null);
    // The arcing-drag intent fallback keeps the same raised bar (half
    // the full threshold), so releasing at -60px no longer navigates.
    assert.equal(resolveSwipe(-60, 120, "next"), null);
    assert.equal(resolveSwipe(-100, 120, "next"), "next");
  });

  test("short drags and upward swipes are not swipes", () => {
    assert.equal(classifySwipe(-(SWIPE_THRESHOLD_PX - 1), 0), null);
    assert.equal(classifySwipe(0, SWIPE_DOWN_THRESHOLD_PX - 1), null);
    assert.equal(classifySwipe(0, -300), null);
    assert.equal(classifySwipe(0, 0), null);
  });

  test("diagonal drags need a dominant axis", () => {
    // Mostly vertical with slight horizontal drift: must not flip items.
    assert.equal(classifySwipe(-80, 70), null);
    // Mostly horizontal diagonal still counts.
    assert.equal(classifySwipe(-220, 80), "next");
  });
});

describe("resolveSwipe (arcing drags)", () => {
  test("a diagonal release still navigates on remembered intent", () => {
    // A release deeper into the arc (dx=-130, dy=+120, ratio 1.08) no
    // longer classifies on its own — but the drag passed through a clean
    // horizontal zone mid-move, which the caller recorded as intent.
    assert.equal(classifySwipe(-130, 120), null);
    assert.equal(resolveSwipe(-130, 120, "next"), "next");
    assert.equal(resolveSwipe(130, 120, "prev"), "prev");
  });

  test("a direct classification always wins over intent", () => {
    assert.equal(resolveSwipe(-220, 10, "prev"), "next");
    assert.equal(resolveSwipe(0, 250, "next"), "down");
  });

  test("dragging back toward origin cancels despite earlier intent", () => {
    assert.equal(resolveSwipe(-10, 5, "next"), null);
    assert.equal(resolveSwipe(15, 40, "prev"), null);
    assert.equal(resolveSwipe(-10, 20, "down"), null);
  });

  test("intent in the wrong direction does not navigate", () => {
    assert.equal(resolveSwipe(-130, 120, "prev"), null);
    assert.equal(resolveSwipe(-130, 120, null), null);
  });

  test("moderately diagonal releases classify directly", () => {
    assert.equal(classifySwipe(-200, 110), "next");
    assert.equal(classifySwipe(190, -90), "prev");
  });
});

describe("pinch zoom", () => {
  test("pointerDistance is the straight-line spread", () => {
    assert.equal(pointerDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
    assert.equal(pointerDistance({ x: 5, y: 5 }, { x: 5, y: 5 }), 0);
  });

  test("scale follows the spread ratio, clamped to the zoom limits", () => {
    assert.equal(pinchScale(1, 100, 200), 2);
    assert.equal(pinchScale(2, 200, 100), 1);
    assert.equal(pinchScale(1, 100, 1000), MAX_SCALE);
    assert.equal(pinchScale(2, 200, 10), MIN_SCALE);
  });

  test("a degenerate start distance keeps the current scale", () => {
    assert.equal(pinchScale(1.5, 0, 120), 1.5);
    assert.equal(pinchScale(1.5, 100, 0), 1.5);
  });

  test("clampScale bounds zoom", () => {
    assert.equal(clampScale(0.2), MIN_SCALE);
    assert.equal(clampScale(99), MAX_SCALE);
    assert.equal(clampScale(2), 2);
  });
});
