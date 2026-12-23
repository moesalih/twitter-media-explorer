"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, CircleAlert, Loader2, Repeat2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SampledProfiles } from "@/components/sampled-profiles";
import { fetchRetweeters, RetweeterDiscoveryError, type RetweeterSummary } from "@/lib/retweeters";
import type { RecursiveSearchHandler } from "@/lib/profile-media";

/**
 * Retweeters for the confirmed tweet (plan step 4): shows the stored list
 * returned by GET /api/tweets/[id]/retweeters, an empty state when nobody
 * retweeted the tweet, and a retryable error state. Sampling profiles from
 * this list is step 5; feed cards are step 6. The brief only requires
 * fetching and storing this list for sampling, not displaying it, so the
 * preview (first 50 rows) stays collapsed by default — the media feed below
 * is the page's content and shouldn't sit under a nested scroll box.
 */
const VISIBLE_LIMIT = 50;

export function RetweeterList({
  tweetId,
  onRecursiveSearch,
}: {
  tweetId: string;
  /** Plan step 9: start a new search from a retweeter card / media post. */
  onRecursiveSearch?: RecursiveSearchHandler;
}) {
  const retweetersQuery = useQuery({
    queryKey: ["retweeters", tweetId],
    queryFn: ({ signal }) => fetchRetweeters(tweetId, signal),
  });
  const [isListOpen, setIsListOpen] = useState(false);

  if (retweetersQuery.isPending) {
    return (
      <section aria-live="polite" className="mt-6">
        <p className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Finding retweeters…
        </p>
        <div className="space-y-2" aria-hidden>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3 rounded-xl border border-border p-3">
              <div className="size-10 shrink-0 animate-pulse rounded-full bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 animate-pulse rounded bg-muted" />
                <div className="h-3 w-20 animate-pulse rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (retweetersQuery.error) {
    const message =
      retweetersQuery.error instanceof RetweeterDiscoveryError
        ? retweetersQuery.error.message
        : "Something went wrong while loading retweeters. Try again.";
    return (
      <section aria-live="polite" className="mt-6">
        <p className="mb-2 text-sm font-medium text-muted-foreground">Retweeters</p>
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
              onClick={() => void retweetersQuery.refetch()}
              disabled={retweetersQuery.isFetching}
            >
              {retweetersQuery.isFetching ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Try again
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  const data = retweetersQuery.data;

  if (data.retweeters.length === 0) {
    return (
      <section aria-live="polite" className="mt-6">
        <p className="mb-2 text-sm font-medium text-muted-foreground">Retweeters</p>
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
            <Repeat2 className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">No retweeters yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Nobody has retweeted this tweet, so there&apos;s no one to explore. Try a tweet with
              retweets.
            </p>
          </CardContent>
        </Card>
      </section>
    );
  }

  const visible = data.retweeters.slice(0, VISIBLE_LIMIT);
  const hiddenCount = data.retweeters.length - visible.length;

  return (
    <section aria-live="polite" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium text-muted-foreground">Retweeters</span>
          <span className="text-muted-foreground">
            {data.total.toLocaleString()} {data.total === 1 ? "person" : "people"} retweeted this
            tweet
            {data.source === "cache" ? " · saved list" : ""}
          </span>
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={isListOpen}
          onClick={() => setIsListOpen((open) => !open)}
        >
          {isListOpen ? "Hide list" : "Show list"}
          <ChevronDown
            aria-hidden
            className={`transition-transform ${isListOpen ? "rotate-180" : ""}`}
          />
        </Button>
      </div>
      {isListOpen && (
        <>
          {/* py-0: Card pads itself vertically by --card-spacing, which
              would leave empty bands above the first row and below the last;
              the rows carry their own py-3. */}
          <Card className="py-0">
            <CardContent className="divide-y divide-border px-0 py-0">
              <ul className="max-h-96 divide-y divide-border overflow-y-auto">
                {visible.map((user) => (
                  <RetweeterRow key={user.id_str} user={user} />
                ))}
              </ul>
              {hiddenCount > 0 && (
                <p className="px-4 py-3 text-sm text-muted-foreground">
                  …and {hiddenCount.toLocaleString()} more stored
                  {!data.complete ? " (list capped — showing the first pages fetched)" : ""}.
                </p>
              )}
              {hiddenCount === 0 && !data.complete && (
                <p className="px-4 py-3 text-sm text-muted-foreground">
                  Showing the first {data.total.toLocaleString()} retweeters (list capped).
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Sampling (step 5) renders only after the stored list has loaded,
          so this query and the sample route never race to fetch it. */}
      <SampledProfiles tweetId={tweetId} onRecursiveSearch={onRecursiveSearch} />
    </section>
  );
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function RetweeterRow({ user }: { user: RetweeterSummary }) {
  const profileUrl = `https://x.com/${user.screen_name}`;
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      {/* Plain <img>: avatars come from pbs.twimg.com, which isn't a
          configured Next.js remote image host. */}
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
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate font-medium hover:underline"
          >
            {user.name}
          </a>
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate text-sm text-muted-foreground hover:underline"
          >
            @{user.screen_name}
          </a>
          {user.protected && <Badge variant="secondary">Private</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {formatCount(user.followers_count)} followers · {formatCount(user.statuses_count)} tweets
        </p>
      </div>
    </li>
  );
}
