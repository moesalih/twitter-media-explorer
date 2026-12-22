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
import { mediaProxyUrl, type ProfileMediaItem } from "@/lib/profile-media";
import type { RetweeterSummary } from "@/lib/retweeters";

/**
 * Full-screen media viewer (plan step 8). Opened by clicking a media
 * cell in a feed card or a timeline grid; shows one item at a time out
 * of `items` (the profile's media list) with prev/next navigation
 * (buttons and arrow keys, Escape closes).
 *
 * Videos get native playback controls. Photos support zoom and pan:
 * double-click or the +/− buttons zoom (wheel zooms at the cursor
 * extent too), and dragging pans while zoomed in. The footer shows
 * the owning tweet's likes, retweets, reply count, and posted date,
 * plus a link to the post on X.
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

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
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
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const isPhoto = item?.type === "photo";
  const canPrev = index > 0;
  const canNext = index < items.length - 1;

  const goPrev = useCallback(() => {
    if (index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);
  const goNext = useCallback(() => {
    if (index < items.length - 1) onIndexChange(index + 1);
  }, [index, items.length, onIndexChange]);

  // Reset zoom whenever the displayed item changes.
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    dragRef.current = null;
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

  function onStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!isPhoto || scale <= MIN_SCALE) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffsetX: offset.x,
      startOffsetY: offset.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({
      x: drag.startOffsetX + (event.clientX - drag.startX),
      y: drag.startOffsetY + (event.clientY - drag.startY),
    });
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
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
      <div className="flex items-center gap-3 px-4 py-3">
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
          className="shrink-0 rounded-full text-white hover:bg-white/15 hover:text-white"
        >
          <X aria-hidden />
        </Button>
      </div>

      {/* Stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-14">
        <div
          ref={stageRef}
          className={`flex max-h-full items-center justify-center overflow-hidden ${isPhoto ? (zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in") : ""}`}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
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
          {isPhoto ? (
            // Plain <img>: media hosts (pbs.twimg.com) aren't configured
            // Next.js remote image hosts. draggable=false so a pan drag
            // doesn't turn into a native image drag.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.media_url_https}
              alt={item.full_text ? `Photo from @${user.screen_name}: ${item.full_text}` : "Photo"}
              draggable={false}
              referrerPolicy="no-referrer"
              style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
              className="max-h-full max-w-full object-contain select-none"
            />
          ) : (
            <video
              key={item.id_str}
              src={mediaProxyUrl(item.url)}
              poster={item.media_url_https}
              controls
              autoPlay
              loop
              playsInline
              aria-label={
                item.full_text ? `Video from @${user.screen_name}: ${item.full_text}` : "Video"
              }
              className="max-h-full max-w-full bg-black object-contain"
            />
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={goPrev}
          disabled={!canPrev}
          aria-label="Previous media"
          className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white disabled:opacity-30 sm:left-3"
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
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white disabled:opacity-30 sm:right-3"
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>

      {/* Footer: zoom controls (photos), metadata, post link */}
      <div className="px-4 pt-2 pb-4 sm:px-6">
        {isPhoto && (
          <div className="mb-3 flex items-center justify-center gap-1.5">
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
          </div>
        )}

        {item.full_text && (
          <p className="mx-auto mb-3 line-clamp-3 max-w-2xl text-center text-sm whitespace-pre-wrap text-white/90">
            {item.full_text}
          </p>
        )}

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
              aria-label={`Search retweeters of this post by @${user.screen_name}`}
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
