"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, CircleAlert, Images, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MediaThumbnail } from "@/components/media-thumbnail";
import { MediaViewer } from "@/components/media-viewer";
import { ProfileTimeline } from "@/components/profile-timeline";
import {
  fetchLatestTweetForUser,
  ProfileSamplingError,
  type RecursiveSearchHandler,
  type SampledProfile,
} from "@/lib/profile-media";
import { useProfileFeed } from "@/lib/use-profile-feed";

/**
 * Feed cards for sampled retweeter profiles (plan steps 5–7): the profiles
 * returned by POST /api/tweets/[id]/sample, each rendered as a card with
 * avatar, name/handle, follower/following/tweet counts, and a 3×3 media
 * grid (up to 9 items; videos autoplay muted, photos static). Clicking a
 * media item opens the full-screen viewer and "View More" opens the
 * profile's full media timeline (step 8; see media-viewer.tsx and
 * profile-timeline.tsx). Recursive search (step 9): each card's "Search
 * from latest post" (or the viewer's "Search retweeters of this post")
 * restarts the whole flow from a new tweet via TweetSearch.
 *
 * Infinite scroll (step 7): a sentinel at the bottom of the feed is
 * watched with IntersectionObserver (800px root margin, so the next batch
 * starts fetching before the user reaches the end). `useProfileFeed`
 * draws each batch excluding every user already shown or skipped, so
 * scrolled-in cards never duplicate earlier ones, and `hasMore` flips
 * false once the eligible retweeter pool is exhausted. The observer is
 * re-armed after every batch (profiles/isLoadingMore change), which also
 * keeps loading while the sentinel stays visible on short pages; it
 * stands down while a load-more error is showing so a failing batch is
 * retried by the user, not hammered. A "Load more" button mirrors the
 * trigger for keyboard/screen-reader users and browsers without
 * IntersectionObserver.
 *
 * Media already shown during this search is filtered out by
 * `useProfileFeed` (step 10, localStorage seen-media store); a profile
 * left with no new media counts as skipped ("already shown").
 */
export function SampledProfiles({
  tweetId,
  onRecursiveSearch,
}: {
  tweetId: string;
  /** Plan step 9: clicking a card / media post starts a new search there. */
  onRecursiveSearch?: RecursiveSearchHandler;
}) {
  const feed = useProfileFeed(tweetId);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // Guards against the observer firing twice before the isLoadingMore
  // state update lands (which would restart the batch mid-flight).
  const loadTriggeredRef = useRef(false);

  const { hasMore, isLoadingMore, status, error, loadMore } = feed;
  useEffect(() => {
    if (!hasMore || isLoadingMore || status !== "ready" || error) return;
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;

    loadTriggeredRef.current = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (loadTriggeredRef.current) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          loadTriggeredRef.current = true;
          loadMore();
        }
      },
      { rootMargin: "800px 0px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // feed.profiles.length re-arms the observer after each batch appends.
  }, [hasMore, isLoadingMore, status, error, loadMore, feed.profiles.length]);

  if (feed.profiles.length === 0 && (feed.status === "loading" || feed.isLoadingMore)) {
    return (
      <section aria-live="polite" className="mt-6">
        <p className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Sampling retweeters and fetching their media…
        </p>
        <div className="space-y-4" aria-hidden>
          {[0, 1, 2].map((card) => (
            <SkeletonCard key={card} />
          ))}
        </div>
      </section>
    );
  }

  if (feed.status === "error" && feed.profiles.length === 0) {
    const message =
      feed.error?.message ?? "Something went wrong while sampling profiles. Try again.";
    return (
      <section aria-live="polite" className="mt-6">
        <p className="mb-2 text-sm font-medium text-muted-foreground">Media from retweeters</p>
        <Card>
          <CardContent className="flex flex-col items-start gap-3 pt-4 sm:flex-row sm:items-center">
            <p role="alert" className="flex flex-1 items-start gap-1.5 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{message}</span>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 shrink-0 sm:h-7"
              onClick={feed.retry}
            >
              Try again
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  const data = {
    profiles: feed.profiles,
    skipped: feed.skipped,
    poolTotal: feed.poolTotal,
    truncated: feed.truncated,
  };

  return (
    <section aria-live="polite" className="mt-6">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 className="text-sm font-medium text-muted-foreground">Media from retweeters</h2>
        <p className="text-sm text-muted-foreground">
          {data.profiles.length} {data.profiles.length === 1 ? "profile" : "profiles"} sampled from{" "}
          {data.poolTotal.toLocaleString()} retweeters
          {data.truncated ? " · stopped early (attempt cap or API limit)" : ""}
        </p>
      </div>

      {data.profiles.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
            <Images className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">No sampled profiles with media</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {feed.hasMore || feed.isLoadingMore
                ? "The retweeters sampled so far were private, deleted, or had no photos or videos in their recent posts. Still sampling the remaining retweeters…"
                : "The retweeters sampled here were private, deleted, or had no photos or videos in their recent posts. Try another tweet."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {data.profiles.map((profile) => (
            <ProfileFeedCard
              key={profile.user.id_str}
              profile={profile}
              onRecursiveSearch={onRecursiveSearch}
            />
          ))}
        </div>
      )}

      {/* Step 7 sentinel: when this approaches the viewport (800px margin)
          the observer above loads the next batch. Always rendered in the
          ready state so the effect can attach to it. */}
      <div ref={sentinelRef} aria-hidden className="h-px" />

      {feed.isLoadingMore && feed.profiles.length > 0 && (
        <div aria-live="polite" className="mt-4">
          <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Loading more profiles…
          </p>
          <div className="space-y-4" aria-hidden>
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      )}

      {!feed.isLoadingMore && feed.error && feed.status === "ready" && (
        <Card className="mt-4">
          <CardContent className="flex flex-col items-start gap-3 pt-4 sm:flex-row sm:items-center">
            <p role="alert" className="flex flex-1 items-start gap-1.5 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{feed.error.message}</span>
            </p>
            {feed.hasMore && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 shrink-0 sm:h-7"
                onClick={feed.loadMore}
              >
                Load more profiles
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {!feed.isLoadingMore && !feed.error && feed.hasMore && (
        <div className="mt-4 flex justify-center">
          <Button
            type="button"
            variant="outline"
            className="h-11 px-5 sm:h-8"
            onClick={feed.loadMore}
          >
            Load more profiles
          </Button>
        </div>
      )}

      {!feed.isLoadingMore && !feed.hasMore && feed.profiles.length > 0 && (
        <p aria-live="polite" className="mt-4 text-center text-sm text-muted-foreground">
          You&apos;ve reached the end — every eligible retweeter has been sampled (
          {data.profiles.length} shown
          {data.skipped.length > 0
            ? `, ${data.skipped.length} skipped — private, deleted, no media, or already shown`
            : ""}
          ).
        </p>
      )}

      {data.skipped.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Skipped {data.skipped.length} {data.skipped.length === 1 ? "candidate" : "candidates"}{" "}
          (private, deleted, no media, or already shown this search) while sampling.{" "}
          <span className="text-xs">
            {data.skipped.map((entry) => `@${entry.user.screen_name}`).join(", ")}
          </span>
        </p>
      )}
    </section>
  );
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function ProfileFeedCard({
  profile,
  onRecursiveSearch,
}: {
  profile: SampledProfile;
  onRecursiveSearch?: RecursiveSearchHandler;
}) {
  const { user, media } = profile;
  const profileUrl = `https://x.com/${user.screen_name}`;
  const externalProps = { target: "_blank", rel: "noopener noreferrer" } as const;
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [timelineOpen, setTimelineOpen] = useState(false);
  // Step 9: per-card "search from latest post" fetch state. A failure
  // (private, no posts, rate limited) is shown on the card itself and
  // leaves the current feed untouched.
  const [recursiveLoading, setRecursiveLoading] = useState(false);
  const [recursiveError, setRecursiveError] = useState<string | null>(null);

  async function searchFromLatestPost() {
    if (recursiveLoading || !onRecursiveSearch) return;
    setRecursiveLoading(true);
    setRecursiveError(null);
    try {
      const tweet = await fetchLatestTweetForUser(user);
      onRecursiveSearch({ tweetId: tweet.id_str, tweetUrl: tweet.url, tweet });
    } catch (cause) {
      setRecursiveError(
        cause instanceof ProfileSamplingError
          ? cause.message
          : `Something went wrong while loading @${user.screen_name}'s latest post. Try again.`,
      );
      setRecursiveLoading(false);
    }
  }

  // Step 9 from a chosen media post (viewer button): close any overlays,
  // then restart the search flow from that post's tweet.
  function searchFromMediaPost(tweetId: string, tweetUrl: string) {
    setViewerIndex(null);
    setTimelineOpen(false);
    onRecursiveSearch?.({ tweetId, tweetUrl });
  }

  return (
    <>
      <Card>
        <CardContent>
          <div className="flex items-center gap-3">
            <a
              href={profileUrl}
              {...externalProps}
              aria-label={`View ${user.name} (@${user.screen_name}) on X`}
              className="shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {/* Plain <img>: avatars come from pbs.twimg.com, which isn't a
                configured Next.js remote image host. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={user.profile_image_url_https}
                alt=""
                width={48}
                height={48}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="size-12 rounded-full object-cover"
              />
            </a>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <a
                  href={profileUrl}
                  {...externalProps}
                  className="truncate font-semibold hover:underline"
                >
                  {user.name}
                </a>
                {user.verified && (
                  <BadgeCheck className="size-4 shrink-0 text-primary" aria-label="Verified" />
                )}
              </div>
              <a
                href={profileUrl}
                {...externalProps}
                className="block truncate text-sm text-muted-foreground hover:underline"
              >
                @{user.screen_name}
              </a>
            </div>
          </div>

          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>
              <span className="font-semibold text-foreground">
                {formatCount(user.followers_count)}
              </span>{" "}
              followers
            </span>
            <span>
              <span className="font-semibold text-foreground">
                {formatCount(user.friends_count)}
              </span>{" "}
              following
            </span>
            <span>
              <span className="font-semibold text-foreground">
                {formatCount(user.statuses_count)}
              </span>{" "}
              tweets
            </span>
          </p>

          <div className="mt-3 grid grid-cols-3 gap-1.5 sm:gap-2">
            {media.slice(0, 9).map((item) => (
              <MediaThumbnail
                key={item.id_str}
                item={item}
                ownerScreenName={user.screen_name}
                onSelect={(selected) => {
                  const index = media.findIndex((entry) => entry.id_str === selected.id_str);
                  if (index >= 0) setViewerIndex(index);
                }}
              />
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {onRecursiveSearch ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 sm:h-7"
                onClick={() => void searchFromLatestPost()}
                disabled={recursiveLoading}
                aria-label={`Start a new search from @${user.screen_name}'s latest post`}
              >
                {recursiveLoading ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Search aria-hidden />
                )}
                {recursiveLoading ? "Finding latest post…" : "Search from latest post"}
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 sm:h-7"
              onClick={() => setTimelineOpen(true)}
              aria-label={`View more media from @${user.screen_name}`}
            >
              View More
            </Button>
          </div>
          {recursiveError && (
            <p role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{recursiveError}</span>
            </p>
          )}
        </CardContent>
      </Card>

      {viewerIndex !== null && media[viewerIndex] && (
        <MediaViewer
          items={media}
          index={viewerIndex}
          user={user}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
          onSearchFromPost={onRecursiveSearch ? searchFromMediaPost : undefined}
        />
      )}
      {timelineOpen && (
        <ProfileTimeline
          user={user}
          onClose={() => setTimelineOpen(false)}
          onSearchFromPost={onRecursiveSearch ? searchFromMediaPost : undefined}
        />
      )}
    </>
  );
}

function SkeletonCard() {
  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex items-center gap-3">
        <div className="size-12 shrink-0 animate-pulse rounded-full bg-muted" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-32 animate-pulse rounded bg-muted" />
          <div className="h-3 w-20 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="mt-3 h-3 w-48 animate-pulse rounded bg-muted" />
      <div className="mt-3 grid grid-cols-3 gap-1.5 sm:gap-2">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((cell) => (
          <div key={cell} className="aspect-square animate-pulse rounded-lg bg-muted" />
        ))}
      </div>
    </div>
  );
}
