"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Images, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MediaThumbnail } from "@/components/media-thumbnail";
import { MediaViewer, useBodyScrollLock } from "@/components/media-viewer";
import {
  fetchProfileTimelinePageForUser,
  ProfileSamplingError,
  type ProfileMediaItem,
} from "@/lib/profile-media";
import { rememberSeenMediaIds } from "@/lib/seen-media";
import type { RetweeterSummary } from "@/lib/retweeters";

/**
 * A profile's full media timeline (plan step 8, "View More"): a
 * full-screen overlay that pages through ALL of the profile's posts
 * with media, oldest page last, via POST /api/users/[id]/timeline
 * (one SocialData page per call, server-cached per cursor). Unlike
 * the sampled feed's 9-item, video-first grid, the timeline keeps
 * recency order and keeps loading until the cursor runs out.
 * Clicking an item opens the shared media viewer over the timeline.
 *
 * Loading mirrors the feed's infinite scroll (step 7): a sentinel
 * near the bottom triggers the next page (800px root margin), a
 * "Load more" button mirrors it, and the trigger stands down while
 * an error is showing so a failed page is retried explicitly. A
 * single "load more" skips over up to MAX_EMPTY_PAGES media-less
 * pages so the button never appears to do nothing.
 *
 * The overlay's header and scrollable body are constrained to the
 * same width as the main page (`max-w-2xl` with `px-4 sm:px-6`, see
 * src/app/page.tsx), centered on wide screens.
 *
 * Shown-media deduplication (step 10) deliberately does not filter
 * this timeline: "View More" is explicit navigation to this profile's
 * *full* timeline (step 8), including items already on its feed card.
 * Items displayed here are instead recorded in the shared seen-media
 * store, so the feed won't repeat them under other profiles later in
 * the same search. Within the timeline, pages are deduped as before.
 */

const MAX_EMPTY_PAGES = 3;

export function ProfileTimeline({
  user,
  onClose,
  onSearchFromPost,
}: {
  user: RetweeterSummary;
  onClose: () => void;
  /** Plan step 9: forwarded to the media viewer ("retweeters of this post"). */
  onSearchFromPost?: (tweetId: string, tweetUrl: string) => void;
}) {
  const [items, setItems] = useState<ProfileMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const nextCursorRef = useRef<string | null>(null);
  const seenMediaIdsRef = useRef<Set<string>>(new Set());
  const viewerIndexRef = useRef<number | null>(null);
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const loadTriggeredRef = useRef(false);

  viewerIndexRef.current = viewerIndex;

  const loadMore = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    const collected: ProfileMediaItem[] = [];
    let failure: string | null = null;
    let skippedProfile = false;
    let exhausted = false;

    try {
      for (let page = 0; page < MAX_EMPTY_PAGES; page++) {
        const result = await fetchProfileTimelinePageForUser(user, nextCursorRef.current);
        if (result.status === "skipped") {
          skippedProfile = true;
          exhausted = true;
          break;
        }
        nextCursorRef.current = result.nextCursor;
        for (const item of result.media) {
          if (seenMediaIdsRef.current.has(item.id_str)) continue;
          seenMediaIdsRef.current.add(item.id_str);
          collected.push(item);
        }
        if (result.nextCursor === null) {
          exhausted = true;
          break;
        }
        if (collected.length > 0) break;
        // Media-less page: keep paging within this load (bounded above).
      }
    } catch (cause) {
      failure =
        cause instanceof ProfileSamplingError
          ? cause.message
          : "Something went wrong while loading this timeline. Try again.";
    }

    if (collected.length > 0) {
      setItems((prev) => [...prev, ...collected]);
      // Step 10: record timeline-displayed media in the shared store so
      // the feed doesn't repeat it under another profile in this search.
      rememberSeenMediaIds(collected.map((item) => item.id_str));
    }
    if (skippedProfile) setSkipped(true);
    setHasMore(!exhausted && !skippedProfile);
    if (failure) setError(failure);
    setLoading(false);
    loadingRef.current = false;
  }, [user]);

  // Initial page on open.
  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  // Escape closes the timeline — unless the viewer is open on top of
  // it, in which case Escape closes only the viewer (its own handler).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && viewerIndexRef.current === null) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Focus the close button on open; restore focus to "View More" after.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previouslyFocused?.focus?.();
  }, []);

  useBodyScrollLock(true);

  // Infinite scroll sentinel (mirrors the feed, step 7).
  useEffect(() => {
    if (!hasMore || loading || error || skipped) return;
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;

    loadTriggeredRef.current = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (loadTriggeredRef.current) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          loadTriggeredRef.current = true;
          void loadMore();
        }
      },
      { rootMargin: "800px 0px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading, error, skipped, loadMore, items.length]);

  function openViewer(item: ProfileMediaItem) {
    const index = items.findIndex((entry) => entry.id_str === item.id_str);
    if (index >= 0) setViewerIndex(index);
  }

  const profileUrl = `https://x.com/${user.screen_name}`;

  // Portaled to <body> for the same reason as the media viewer: inside
  // the feed's `space-y-4` stack the fixed root would inherit a 16px
  // bottom margin and stop short of the viewport bottom.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Media timeline for @${user.screen_name}`}
      className="fixed inset-0 z-40 flex flex-col bg-background"
    >
      <div className="border-b border-border">
        <div className="header-safe mx-auto flex w-full max-w-2xl items-center gap-3 px-4 sm:px-6">
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-w-0 items-center gap-2.5 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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
              <span className="block truncate text-sm text-muted-foreground">
                @{user.screen_name} · media timeline
              </span>
            </span>
          </a>
          <span
            aria-live="polite"
            className="ml-auto hidden shrink-0 text-sm text-muted-foreground min-[420px]:inline"
          >
            {items.length} {items.length === 1 ? "item" : "items"} loaded
          </span>
          <Button
            ref={closeRef}
            type="button"
            variant="ghost"
            size="icon-lg"
            onClick={onClose}
            aria-label="Close timeline"
            className="shrink-0 rounded-full"
          >
            <X aria-hidden />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-safe mx-auto w-full max-w-2xl py-4">
          {skipped ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <Images className="size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">This profile&apos;s timeline can&apos;t be loaded</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                @{user.screen_name} is private, suspended, or deleted, so their media timeline
                isn&apos;t available.
              </p>
            </div>
          ) : items.length === 0 && loading ? (
            <div aria-live="polite">
              <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Loading @{user.screen_name}&apos;s media timeline…
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-hidden>
                {[0, 1, 2, 3, 4, 5].map((cell) => (
                  <div key={cell} className="aspect-square animate-pulse rounded-lg bg-muted" />
                ))}
              </div>
            </div>
          ) : items.length === 0 && !hasMore && !error ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <Images className="size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">No media in @{user.screen_name}&apos;s recent posts</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Their timeline was scanned page by page and no photos or videos were found.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
                {items.map((item) => (
                  <MediaThumbnail
                    key={item.id_str}
                    item={item}
                    ownerScreenName={user.screen_name}
                    onSelect={openViewer}
                  />
                ))}
              </div>

              <div ref={sentinelRef} aria-hidden className="h-px" />

              {loading && (
                <p
                  aria-live="polite"
                  className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground"
                >
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Loading more of @{user.screen_name}&apos;s media…
                </p>
              )}

              {error && (
                <div className="mt-4 flex flex-col items-center gap-3 text-center">
                  <p
                    role="alert"
                    className="flex max-w-md items-start gap-1.5 text-sm text-destructive"
                  >
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{error}</span>
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => void loadMore()}>
                    Try again
                  </Button>
                </div>
              )}

              {!loading && !error && hasMore && (
                <div className="mt-4 flex justify-center">
                  <Button type="button" variant="outline" onClick={() => void loadMore()}>
                    Load more media
                  </Button>
                </div>
              )}

              {!loading && !error && !hasMore && items.length > 0 && (
                <p aria-live="polite" className="mt-4 text-center text-sm text-muted-foreground">
                  You&apos;ve reached the end of @{user.screen_name}&apos;s media timeline (
                  {items.length} {items.length === 1 ? "item" : "items"}).
                </p>
              )}
            </>
          )}

          {items.length === 0 && error && !loading && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <p
                role="alert"
                className="flex max-w-md items-start gap-1.5 text-sm text-destructive"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{error}</span>
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadMore()}>
                Try again
              </Button>
            </div>
          )}
        </div>
      </div>

      {viewerIndex !== null && items[viewerIndex] && (
        <MediaViewer
          items={items}
          index={viewerIndex}
          user={user}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
          onSearchFromPost={onSearchFromPost}
        />
      )}
    </div>,
    document.body,
  );
}
