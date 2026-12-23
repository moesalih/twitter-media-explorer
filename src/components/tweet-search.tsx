"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ExternalLink, Heart, Loader2, Repeat2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RetweeterList } from "@/components/retweeter-list";
import { resetSeenMediaIds } from "@/lib/seen-media";
import { parseTweetUrl } from "@/lib/tweet-url";
import { mediaProxyUrl, type RecursiveSearchTarget } from "@/lib/profile-media";
import { fetchTweetById, TweetLookupError } from "@/lib/tweet-lookup";
import type { TweetSummary } from "@/lib/tweet-lookup";

/**
 * Home-page tweet search (plan steps 2–4): paste an x.com/twitter.com post
 * URL, validate it, confirm the tweet exists via /api/tweets/[id], then load
 * its stored retweeter list via /api/tweets/[id]/retweeters.
 *
 * Recursive search (step 9) reuses this exact flow: a retweeter card (or a
 * media post chosen in the viewer) hands a new target to `startSearch`,
 * which swaps the submitted tweet ID, puts the target's canonical URL in
 * the input, bumps `searchEpoch` so the retweeter list / feed remount and
 * clear, and scrolls back to the top. When the target came from a card's
 * "latest post" fetch, the full TweetSummary is already in hand and seeds
 * the ["tweet", id] query cache so the "Tweet found" card renders while
 * the lookup revalidates in the background.
 *
 * `startSearch` is also where the shown-media store is reset (step 10):
 * every new search — form submit or recursive — clears the localStorage
 * seen-media set, so media hidden as "already shown" in the previous
 * search can appear again. An invalid URL never reaches `startSearch`,
 * so a typo doesn't wipe the current search's dedup state.
 */
export function TweetSearch() {
  const [url, setUrl] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  // Bumped on every search start (form or recursive) so RetweeterList
  // remounts — clearing the feed — even when the new target is the same
  // tweet ID as the current one.
  const [searchEpoch, setSearchEpoch] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const tweetQuery = useQuery({
    queryKey: ["tweet", submittedId],
    queryFn: ({ signal }) => fetchTweetById(submittedId as string, signal),
    enabled: submittedId !== null,
  });

  const startSearch = useCallback(
    (target: RecursiveSearchTarget, options?: { scrollToTop?: boolean }) => {
      setInputError(null);
      // Step 10: a new search starts with a clean shown-media store.
      resetSeenMediaIds();
      setSearchEpoch((epoch) => epoch + 1);
      if (target.tweet) {
        queryClient.setQueryData<TweetSummary>(["tweet", target.tweet.id_str], target.tweet);
      }
      setSubmittedId(target.tweetId);
      setUrl(target.tweetUrl);
      if (options?.scrollToTop) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        inputRef.current?.focus({ preventScroll: true });
      }
    },
    [queryClient],
  );

  // Recursive entry point handed to the feed cards / media viewer.
  const onRecursiveSearch = useCallback(
    (target: RecursiveSearchTarget) => startSearch(target, { scrollToTop: true }),
    [startSearch],
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseTweetUrl(url);
    if (!parsed.ok) {
      setInputError(parsed.message);
      setSubmittedId(null);
      return;
    }
    const isSameTweet = parsed.tweetId === submittedId;
    startSearch({ tweetId: parsed.tweetId, tweetUrl: parsed.canonicalUrl });
    if (isSameTweet) {
      // Same tweet submitted again (e.g. after a not-found error): the query
      // is disabled-by-identity, so refetch explicitly. The epoch bump above
      // already remounted (cleared) the feed.
      void tweetQuery.refetch();
    }
  }

  const lookupError =
    tweetQuery.error instanceof TweetLookupError
      ? tweetQuery.error.message
      : tweetQuery.error
        ? "Something went wrong while checking that tweet. Try again."
        : null;

  const showError = inputError ?? (submittedId !== null ? lookupError : null);
  const isChecking = tweetQuery.isFetching;

  return (
    <div className="w-full">
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="tweet-url" className="text-sm font-medium">
          Tweet URL
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Input
            ref={inputRef}
            id="tweet-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://x.com/username/status/1234567890"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              if (inputError) setInputError(null);
            }}
            aria-invalid={showError !== null}
            aria-describedby={showError ? "tweet-url-error" : "tweet-url-hint"}
            className="h-11 text-base sm:flex-1"
          />
          <Button type="submit" size="lg" className="h-11 shrink-0 px-5" disabled={isChecking}>
            {isChecking ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
            {isChecking ? "Checking…" : "Search"}
          </Button>
        </div>
        {showError ? (
          <p
            id="tweet-url-error"
            role="alert"
            className="mt-2 flex items-start gap-1.5 text-sm text-destructive"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{showError}</span>
          </p>
        ) : (
          <p id="tweet-url-hint" className="mt-2 text-sm text-muted-foreground">
            Paste a post link from x.com or twitter.com.
          </p>
        )}
      </form>

      {isChecking && (
        <p
          aria-live="polite"
          className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Checking that tweet…
        </p>
      )}

      {/* No submittedId === data.id_str guard: the lookup canonicalizes a
          retweet URL to the original post, so data.id_str may differ from
          the submitted ID — the list below must run against that original. */}
      {!isChecking && tweetQuery.data && (
        <>
          <ConfirmedTweet tweet={tweetQuery.data} />
          <RetweeterList
            key={`${tweetQuery.data.id_str}:${searchEpoch}`}
            tweetId={tweetQuery.data.id_str}
            onRecursiveSearch={onRecursiveSearch}
          />
        </>
      )}
    </div>
  );
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function ConfirmedTweet({ tweet }: { tweet: TweetSummary }) {
  const profileUrl = `https://x.com/${tweet.user.screen_name}`;
  return (
    <section aria-live="polite" className="mt-6">
      <p className="mb-2 text-sm font-medium text-muted-foreground">Tweet found</p>
      <Card>
        <CardContent className="flex gap-3">
          {/* Plain <img>: avatars come from pbs.twimg.com, which isn't a
              configured Next.js remote image host. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={tweet.user.profile_image_url_https}
            alt=""
            width={48}
            height={48}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-12 shrink-0 rounded-full object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <a
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold hover:underline"
              >
                {tweet.user.name}
              </a>
              <a
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-muted-foreground hover:underline"
              >
                @{tweet.user.screen_name}
              </a>
              <span className="text-sm text-muted-foreground">
                · {formatDate(tweet.tweet_created_at)}
              </span>
            </div>
            <p className="mt-1 text-sm whitespace-pre-wrap">{tweet.full_text}</p>
            {tweet.media.length > 0 && (
              <div
                className={`mt-3 grid gap-2 ${tweet.media.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}
              >
                {tweet.media.map((item) =>
                  item.type === "photo" ? (
                    // Plain <img>: media hosts (pbs.twimg.com) aren't configured
                    // Next.js remote image hosts.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={item.id_str}
                      src={item.media_url_https}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-64 w-full rounded-xl border border-border object-cover sm:h-80"
                    />
                  ) : (
                    <video
                      key={item.id_str}
                      src={mediaProxyUrl(item.url)}
                      poster={item.media_url_https}
                      controls
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      className="h-64 w-full rounded-xl border border-border bg-black object-contain sm:h-80"
                    />
                  ),
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Repeat2 className="size-4" aria-hidden />
                {formatCount(tweet.retweet_count)}
                <span className="sr-only">retweets</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Heart className="size-4" aria-hidden />
                {formatCount(tweet.favorite_count)}
                <span className="sr-only">likes</span>
              </span>
              <a
                href={tweet.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-1 font-medium text-foreground hover:underline"
              >
                View on X
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
