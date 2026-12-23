"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  MessageCircle,
  Repeat2,
  RotateCcw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  classifySwipe,
  clampScale,
  resolveSwipe,
  MAX_SCALE,
  MIN_SCALE,
  pinchScale,
  pointerDistance,
} from "@/lib/media-gestures";
import { mediaProxyUrl, type ProfileMediaItem } from "@/lib/profile-media";
import type { RetweeterSummary } from "@/lib/retweeters";

/**
 * Full-screen media viewer (plan step 8). Opened by clicking a media
 * cell in a feed card or a timeline grid; shows one item at a time out
 * of `items` (the profile's media list) with prev/next navigation
 * (buttons and arrow keys, Escape closes).
 *
 * Videos get native playback controls. Photos support zoom and pan:
 * double-click/tap or the +/− buttons zoom (wheel zooms at the cursor
 * extent too), and dragging pans while zoomed in. The footer shows
 * the owning tweet's likes, retweets, reply count, and posted date,
 * plus a link to the post on X.
 *
 * Mobile pass (step 11): the viewer is a swipeable carousel — one
 * finger drags the item with your finger and a flick navigates
 * (left = next, right = previous), a long downward swipe dismisses,
 * and two fingers pinch to zoom a photo (then one finger pans it).
 * Gesture math lives in lib/media-gestures.ts. Header/footer pad for
 * the device safe areas (notch/home indicator), with viewportFit
 * "cover" from the layout viewport export.
 */

let scrollLockCount = 0;
let previousOverflow = "";

/**
 * Reference-counted body scroll lock, so a viewer opened over the
 * timeline overlay (step 8) unlocks only when both layers have closed.
 */
export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    if (scrollLockCount === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLockCount++;
    return () => {
      scrollLockCount--;
      if (scrollLockCount <= 0) {
        scrollLockCount = 0;
        document.body.style.overflow = previousOverflow;
      }
    };
  }, [active]);
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function formatPostedDate(raw: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function MediaViewer({
  items,
  index,
  user,
  onClose,
  onIndexChange,
  onSearchFromPost,
}: {
  items: ProfileMediaItem[];
  index: number;
  user: RetweeterSummary;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  /**
   * Plan step 9 (recursive search): start a new search from this media
   * item's own post. The parent closes the viewer (and any timeline
   * overlay beneath it) and resets the feed. Omitted = button hidden.
   */
  onSearchFromPost?: (tweetId: string, tweetUrl: string) => void;
}) {
  const item = items[index];
  const closeRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Live pointers (mouse/touch) on the stage, keyed by pointerId. The
  // gesture mode is derived from the count on every event: two pointers
  // on a photo = pinch, one pointer = pan (zoomed photo) or carousel
  // swipe (everything else). `gestureRef` holds the values the current
  // one-finger gesture started from so moves are relative, not absolute.
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
    startScale: number;
    startDistance: number;
    startMidX: number;
    startMidY: number;
    /** Last direction this drag classified as mid-move (arc fallback). */
    swipeIntent: "prev" | "next" | "down" | null;
  } | null>(null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  // Finger-following translation while swiping between items (or down
  // toward dismiss); snaps back to 0 on release unless the swipe lands.
  const [swipeOffset, setSwipeOffset] = useState({ x: 0, y: 0 });
  const [mediaError, setMediaError] = useState(false);
  // The media proxy can still lose the video.twimg.com DNS lottery on a
  // cold colo (see /api/media); a fresh <video> element a moment later is a
  // new worker invocation and usually lands. Retry a few times, spaced,
  // before giving up to the error panel.
  const [mediaRetryCount, setMediaRetryCount] = useState(0);

  const isPhoto = item?.type === "photo";
  const canPrev = index > 0;
  const canNext = index < items.length - 1;

  const goPrev = useCallback(() => {
    if (index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);
  const goNext = useCallback(() => {
    if (index < items.length - 1) onIndexChange(index + 1);
  }, [index, items.length, onIndexChange]);

  // Autoplay with sound is refused by browsers without enough engagement
  // with the origin (the click that opened the viewer doesn't always
  // count, and a slow 4K download outlives transient activation). The
  // `autoPlay` attribute can't recover from that refusal, so drive play()
  // explicitly: try with sound, and on refusal fall back to muted playback
  // — the native controls let the viewer unmute from there.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || isPhoto) return;
    video.play().catch(() => {
      video.muted = true;
      video.play().catch(() => {
        // Still refused (data saver etc.) — poster + controls remain.
      });
    });
  }, [isPhoto, item?.id_str, item?.url, mediaRetryCount]);

  // Reset zoom, swipe, and load-error state whenever the item changes.
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setSwipeOffset({ x: 0, y: 0 });
    setMediaError(false);
    setMediaRetryCount(0);
    pointersRef.current.clear();
    gestureRef.current = null;
  }, [item?.id_str]);

  // Focus the close button on open and restore focus to the trigger on
  // close; Esc/arrows are handled here (the timeline overlay defers to
  // the viewer while it is open — see ProfileTimeline).
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft") {
        goPrev();
      } else if (event.key === "ArrowRight") {
        goNext();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [goNext, goPrev, onClose]);

  // Wheel zoom must preventDefault to stop the page zooming/scrolling;
  // React's onWheel is passive on the root, so attach natively.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !isPhoto) return;
    const onWheel = (event: Event) => {
      if (!(event instanceof globalThis.WheelEvent)) return;
      event.preventDefault();
      setScale((prev) => clampScale(prev * Math.exp(-event.deltaY * 0.0015)));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [isPhoto, item?.id_str]);

  // Keep the pan within reach when zooming back out.
  useEffect(() => {
    if (scale <= MIN_SCALE) setOffset({ x: 0, y: 0 });
  }, [scale]);

  useBodyScrollLock(true);

  if (!item) return null;

  const profileUrl = `https://x.com/${user.screen_name}`;
  const zoomed = scale > MIN_SCALE;

  function pointerList(): { x: number; y: number }[] {
    return [...pointersRef.current.values()];
  }

  function onStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Touch pointers are implicitly captured to their target, so only a
    // mouse drag needs explicit capture — and never steal a press that
    // started on a <video>'s own surface/controls, or taps there would
    // stop reaching the native controls.
    if (event.pointerType === "mouse" && !(event.target instanceof HTMLVideoElement)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const points = pointerList();
    if (points.length === 2 && isPhoto) {
      // Second finger down: (re)base a pinch from the current spread.
      const [a, b] = points;
      gestureRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startOffsetX: offset.x,
        startOffsetY: offset.y,
        startScale: scale,
        startDistance: pointerDistance(a, b),
        startMidX: (a.x + b.x) / 2,
        startMidY: (a.y + b.y) / 2,
        swipeIntent: null,
      };
      setSwipeOffset({ x: 0, y: 0 });
    } else if (points.length === 1) {
      gestureRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startOffsetX: offset.x,
        startOffsetY: offset.y,
        startScale: scale,
        startDistance: 0,
        startMidX: event.clientX,
        startMidY: event.clientY,
        swipeIntent: null,
      };
    }
  }

  function onStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = gestureRef.current;
    if (!gesture) return;
    const points = pointerList();

    if (points.length === 2 && isPhoto) {
      const [a, b] = points;
      setScale(pinchScale(gesture.startScale, gesture.startDistance, pointerDistance(a, b)));
      setOffset({
        x: gesture.startOffsetX + ((a.x + b.x) / 2 - gesture.startMidX),
        y: gesture.startOffsetY + ((a.y + b.y) / 2 - gesture.startMidY),
      });
      return;
    }
    if (points.length !== 1) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (isPhoto && gesture.startScale > MIN_SCALE) {
      // Zoomed photo: one finger pans (previous behaviour, now also touch).
      setOffset({ x: gesture.startOffsetX + dx, y: gesture.startOffsetY + dy });
    } else {
      // Carousel swipe: the item follows the finger until release.
      // Remember any mid-drag classification: real drags arc, so the
      // release point alone may not classify even though the gesture
      // clearly meant "next" halfway through (see resolveSwipe).
      // And navigate prev/next the moment the threshold is crossed,
      // rather than waiting for release: in Chrome DevTools device
      // mode a mouse drag is translated to touch and the browser can
      // cancel the gesture (pointercancel) or the release can land
      // after the item has arced away — acting on the crossing makes
      // the swipe land regardless. Swipe-down-to-close stays
      // release-based (it needs the finger-following travel to read
      // as a deliberate dismiss). After navigating, the item-change
      // effect clears the live pointers, so one drag = one step.
      setSwipeOffset({ x: dx, y: dy });
      const intent = classifySwipe(dx, dy);
      if (intent) gesture.swipeIntent = intent;
      if (intent === "next" && canNext) {
        goNext();
        return;
      }
      if (intent === "prev" && canPrev) {
        goPrev();
        return;
      }
    }
  }

  function endPointer(event: PointerEvent<HTMLDivElement>) {
    const wasTracked = pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    if (!wasTracked || !gesture) return;
    const remaining = pointerList();

    if (remaining.length === 1) {
      // A finger lifted mid-pinch: rebase the one-finger gesture at the
      // remaining finger so pan/swipe continues without a jump.
      const [point] = remaining;
      gestureRef.current = {
        startX: point.x,
        startY: point.y,
        startOffsetX: offset.x,
        startOffsetY: offset.y,
        startScale: scale,
        startDistance: 0,
        startMidX: point.x,
        startMidY: point.y,
        swipeIntent: null,
      };
      return;
    }
    if (remaining.length > 0) return;

    gestureRef.current = null;
    if (isPhoto && gesture.startScale > MIN_SCALE) return; // that was a pan
    if (gesture.startDistance > 0) return; // that was a pinch, not a swipe
    const direction = resolveSwipe(
      event.clientX - gesture.startX,
      event.clientY - gesture.startY,
      gesture.swipeIntent,
    );
    setSwipeOffset({ x: 0, y: 0 });
    if (direction === "next") goNext();
    else if (direction === "prev") goPrev();
    else if (direction === "down") onClose();
  }

  // Portaled to <body>: rendered inside the feed's `space-y-4` stack,
  // the fixed root would inherit that stack's 16px bottom margin and
  // end short of the viewport, leaving a strip of the page visible
  // along the bottom edge. The backdrop is fully opaque for the same
  // reason — nothing from the page behind may show through.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Media viewer — ${isPhoto ? "photo" : "video"} from @${user.screen_name}`}
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Header: author + close */}
      <div className="header-safe flex items-center gap-3 px-4 sm:px-6">
        <a
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-w-0 items-center gap-2.5 rounded-full focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none"
        >
          {/* Plain <img>: avatars come from pbs.twimg.com. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={user.profile_image_url_https}
            alt=""
            width={40}
            height={40}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-10 shrink-0 rounded-full object-cover"
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{user.name}</span>
            <span className="block truncate text-sm text-white/70">@{user.screen_name}</span>
          </span>
        </a>
        <span className="ml-auto shrink-0 text-sm text-white/70" aria-live="polite">
          {index + 1} / {items.length}
        </span>
        <Button
          ref={closeRef}
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={onClose}
          aria-label="Close viewer"
          className="size-11 shrink-0 rounded-full text-white hover:bg-white/15 hover:text-white sm:size-9"
        >
          <X aria-hidden />
        </Button>
      </div>

      {/* Stage. touch-none hands every touch on the media to the pointer
          handlers above (swipe / pinch / pan) instead of the browser
          scrolling or page-zooming the gesture away. For photos the
          stage and its transformed wrapper fill the whole stage area
          (the <img> letterboxes inside via object-contain, so at scale 1
          it renders at exactly the fitted size it did when shrink-wrapped),
          which means zooming scales past the fitted image rect and is
          clipped only at the stage edges — the zoomed photo takes the
          full viewport instead of staying boxed at its fitted size.
          Videos keep the shrink-wrapped stage so the native controls
          sit at the video's own bottom edge, not the stage's. */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-14">
        <div
          ref={stageRef}
          className={`flex touch-none items-center justify-center overflow-hidden ${isPhoto ? `h-full w-full ${zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}` : "max-h-full"}`}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onDoubleClick={
            isPhoto
              ? () => {
                  if (zoomed) {
                    setScale(MIN_SCALE);
                    setOffset({ x: 0, y: 0 });
                  } else {
                    setScale(2);
                  }
                }
              : undefined
          }
        >
          {mediaError ? (
            <div className="flex max-w-sm flex-col items-center gap-2 px-4 text-center">
              <p className="font-medium">Couldn&apos;t load this media</p>
              <p className="text-sm text-white/70">
                The file may have been removed or the connection failed. You can still open the
                original post on X.
              </p>
              <a
                href={item.tweet_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 flex items-center gap-1 font-medium text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none"
              >
                View post on X
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </div>
          ) : (
            <div
              className={`flex touch-none items-center justify-center will-change-transform ${isPhoto ? "h-full w-full" : "max-h-full"}`}
              style={{
                transform: `translate(${offset.x + swipeOffset.x}px, ${offset.y + swipeOffset.y}px)${isPhoto ? ` scale(${scale})` : ""}`,
              }}
            >
              {isPhoto ? (
                // Plain <img>: media hosts (pbs.twimg.com) aren't configured
                // Next.js remote image hosts. draggable=false so a pan drag
                // doesn't turn into a native image drag.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.media_url_https}
                  alt={
                    item.full_text ? `Photo from @${user.screen_name}: ${item.full_text}` : "Photo"
                  }
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setMediaError(true)}
                  className="h-full w-full touch-none object-contain select-none"
                />
              ) : (
                <video
                  ref={videoRef}
                  key={`${item.id_str}:${mediaRetryCount}`}
                  src={mediaProxyUrl(item.url)}
                  poster={item.media_url_https}
                  controls
                  autoPlay
                  loop
                  playsInline
                  onError={() => {
                    if (mediaRetryCount < 3) {
                      setTimeout(
                        () => setMediaRetryCount((count) => count + 1),
                        1000 * (mediaRetryCount + 1),
                      );
                    } else {
                      setMediaError(true);
                    }
                  }}
                  aria-label={
                    item.full_text ? `Video from @${user.screen_name}: ${item.full_text}` : "Video"
                  }
                  className="max-h-full max-w-full touch-none bg-black object-contain"
                />
              )}
            </div>
          )}
        </div>

        {/* Carousel dots (step 11): at-a-glance position for short lists;
            the header counter covers longer timelines. */}
        {items.length > 1 && items.length <= 12 && (
          <div aria-hidden className="absolute bottom-1 left-1/2 flex -translate-x-1/2 gap-1.5">
            {items.map((entry, entryIndex) => (
              <span
                key={entry.id_str}
                className={`size-1.5 rounded-full transition-opacity ${
                  entryIndex === index ? "bg-white" : "bg-white/40"
                }`}
              />
            ))}
          </div>
        )}
      </div>

      {/* Prev/next arrows: siblings of the stage, centered on the whole
          dialog (the fixed root is their containing block) rather than
          on the stage. The stage's height depends on the footer below
          it, so centering here keeps the arrows at the same vertical
          position no matter what a given item's footer contains. */}
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        onClick={goPrev}
        disabled={!canPrev}
        aria-label="Previous media"
        className="absolute top-1/2 left-2 z-10 size-11 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white disabled:opacity-30 sm:left-3 sm:size-9"
      >
        <ChevronLeft aria-hidden />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        onClick={goNext}
        disabled={!canNext}
        aria-label="Next media"
        className="absolute top-1/2 right-2 z-10 size-11 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white disabled:opacity-30 sm:right-3 sm:size-9"
      >
        <ChevronRight aria-hidden />
      </Button>

      {/* Footer: zoom controls (photos), metadata, post link. The zoom
          row and the description below occupy fixed-height slots on
          every item (see comments there), so the footer — and therefore
          the stage whose height it squeezes — is the same height for
          every item and the media doesn't resize between items. */}
      <div className="footer-safe max-h-[45dvh] overflow-y-auto px-4 pt-2 sm:px-6">
        {/* Fixed-height slot (h-7 = the sm buttons' height): always
            rendered, holding the zoom controls on photos and the mobile
            swipe hint (or nothing) on videos, so switching between a
            photo and a video doesn't change the footer height. */}
        <div className="mb-3 flex h-7 items-center justify-center gap-1.5">
          {isPhoto ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setScale((prev) => clampScale(prev / 1.5))}
                disabled={scale <= MIN_SCALE}
                aria-label="Zoom out"
                className="rounded-full text-white hover:bg-white/15 hover:text-white"
              >
                <ZoomOut aria-hidden />
              </Button>
              <button
                type="button"
                onClick={() => {
                  setScale(MIN_SCALE);
                  setOffset({ x: 0, y: 0 });
                }}
                aria-label="Reset zoom"
                className="min-w-14 text-center text-sm text-white/80 tabular-nums hover:text-white focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none"
              >
                {Math.round(scale * 100)}%
              </button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setScale((prev) => clampScale(prev * 1.5))}
                disabled={scale >= MAX_SCALE}
                aria-label="Zoom in"
                className="rounded-full text-white hover:bg-white/15 hover:text-white"
              >
                <ZoomIn aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setScale(MIN_SCALE);
                  setOffset({ x: 0, y: 0 });
                }}
                disabled={!zoomed}
                aria-label="Reset zoom and center"
                className="rounded-full text-white hover:bg-white/15 hover:text-white"
              >
                <RotateCcw aria-hidden />
              </Button>
              <span className="ml-2 hidden text-xs text-white/60 sm:inline">
                Scroll or double-click to zoom · drag to pan
              </span>
              <span className="ml-2 text-xs text-white/60 sm:hidden">
                Pinch or double-tap to zoom · swipe to browse
              </span>
            </>
          ) : items.length > 1 ? (
            <p className="text-center text-xs text-white/60 sm:hidden">
              Swipe left/right to browse · swipe down to close
            </p>
          ) : null}
        </div>

        {/* Fixed height = exactly the 3 lines line-clamp-3 can show
            (leading-5 × 3), always rendered even when the post has no
            text or a one-liner, so the description's length can't grow
            or shrink the footer between items. */}
        <p className="mx-auto mb-3 h-[3.75rem] max-w-2xl line-clamp-3 text-center text-sm leading-5 whitespace-pre-wrap text-white/90">
          {item.full_text}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-sm text-white/80">
          <time dateTime={item.tweet_created_at} className="flex items-center gap-1.5">
            {formatPostedDate(item.tweet_created_at)}
          </time>
          <span
            className="flex items-center gap-1.5"
            aria-label={`${formatCount(item.favorite_count)} likes`}
          >
            <Heart className="size-4" aria-hidden />
            {formatCount(item.favorite_count)} likes
          </span>
          <span
            className="flex items-center gap-1.5"
            aria-label={`${formatCount(item.retweet_count)} retweets`}
          >
            <Repeat2 className="size-4" aria-hidden />
            {formatCount(item.retweet_count)} retweets
          </span>
          <span
            className="flex items-center gap-1.5"
            aria-label={`${formatCount(item.reply_count)} replies`}
          >
            <MessageCircle className="size-4" aria-hidden />
            {formatCount(item.reply_count)} replies
          </span>
          <a
            href={item.tweet_url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 font-medium text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none"
          >
            View post on X
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
          {onSearchFromPost && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onSearchFromPost(item.tweet_id_str, item.tweet_url);
                onClose();
              }}
              aria-label="Search retweeters of this post"
              className="rounded-full border-white/40 bg-transparent text-white hover:bg-white/15 hover:text-white"
            >
              <Search aria-hidden />
              Search retweeters of this post
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
