import "server-only";

import { findLatestTweet } from "@/lib/latest-tweet";
import type { ProfileMediaItem, SkippedProfileReason } from "@/lib/profile-media";
import type { RetweeterSummary } from "@/lib/retweeters";
import type { StoredProfileMedia } from "@/lib/server/profile-media-store";
import { extractMediaItems, MAX_MEDIA_PER_PROFILE } from "@/lib/server/media-extraction";
import {
  getUserTweets,
  SocialDataError,
  type SocialDataErrorKind,
  type SocialDataTweet,
} from "@/lib/server/socialdata";

// The pure helpers live in media-extraction.ts (unit-testable without the
// server-only/fetch machinery); re-exported here so existing callers —
// the sample route's clamp/shuffle imports — keep working unchanged.
export {
  clampCandidateCount,
  extractMediaItems,
  MAX_CANDIDATES,
  MAX_MEDIA_PER_PROFILE,
  shuffleProfiles,
  type ExtractMediaOptions,
} from "@/lib/server/media-extraction";

/**
 * Profile sampling and media retrieval (plan step 5).
 *
 * Draws a random batch of profiles from a stored retweeter list, fetches
 * each candidate's recent tweets via the SocialData client, and keeps the
 * image/video media (preferring videos, up to 9 per profile). Private,
 * suspended, deleted, media-less, or failing profiles are skipped and
 * sampling continues with the next candidate — one bad profile never
 * breaks the batch. Every outcome (including skips) is cached in the
 * profile-media store, so the same profile is not fetched again within
 * the TTL.
 *
 * API spend is bounded: protected profiles are skipped without an API
 * call, per-profile paging stops as soon as 9 media items are collected
 * (capped at MAX_TWEET_PAGES pages ≈ 60 posts), and candidate draws are
 * capped at MAX_CANDIDATES. Sampling itself (which candidates, in what
 * order) happens in the sample route; media is fetched per profile by
 * the users/[id]/media route so cards can render progressively.
 */

/** ~20 tweets/page, so 3 pages ≈ the most recent ~60 posts. */
export const MAX_TWEET_PAGES = 3;

/** Kinds that mean "this profile can't be sampled" rather than a global outage. */
const SKIP_KINDS: ReadonlySet<SocialDataErrorKind> = new Set([
  "forbidden",
  "not_found",
  "invalid_id",
]);

// ---------------------------------------------------------------------------
// Per-profile fetch
// ---------------------------------------------------------------------------

type FetchUserTweets = typeof getUserTweets;

/**
 * Fetch one profile's recent media and return the cache entry to store.
 * Throws SocialDataError for global failures (rate limit, balance, config)
 * and unexpected kinds; private/suspended/deleted profiles come back as a
 * "skipped" entry instead of throwing. Paging stops early once 9 media
 * items are collected.
 */
export async function fetchProfileMedia(
  user: RetweeterSummary,
  fetchTweets: FetchUserTweets = getUserTweets,
): Promise<StoredProfileMedia> {
  const base = { userId: user.id_str, fetchedAt: new Date().toISOString(), user };

  if (user.protected) {
    // Known private without an API call (step 4's list carries the flag).
    return { ...base, status: "skipped", reason: "private", media: [] };
  }

  const collected: SocialDataTweet[] = [];
  let cursor: string | undefined;
  const seenCursors = new Set<string>();

  try {
    for (let page = 1; page <= MAX_TWEET_PAGES; page++) {
      const result = await fetchTweets(user.id_str, { cursor });
      collected.push(...result.tweets);

      // Enough media already? Stop paging — the cap is 9 items per profile.
      if (extractMediaItems(collected).length >= MAX_MEDIA_PER_PROFILE) break;
      if (!result.nextCursor) break;
      if (seenCursors.has(result.nextCursor)) {
        console.error(`profile media for ${user.id_str}: cursor loop detected, stopping`);
        break;
      }
      seenCursors.add(result.nextCursor);
      cursor = result.nextCursor;
    }
  } catch (error) {
    if (error instanceof SocialDataError && SKIP_KINDS.has(error.kind)) {
      const reason = error.kind === "not_found" ? "not_found" : "private";
      return { ...base, status: "skipped", reason, media: [] };
    }
    throw error;
  }

  const media = extractMediaItems(collected);
  if (media.length === 0) {
    return { ...base, status: "empty", reason: "no_media", media: [] };
  }
  return { ...base, status: "ok", media };
}

// ---------------------------------------------------------------------------
// Latest tweet (plan step 9, recursive search)
// ---------------------------------------------------------------------------

/**
 * Fetch a profile's most recent tweet for recursive search (step 9):
 * clicking a retweeter card starts a new search from that tweet, and the
 * client then reuses the whole existing flow (tweet lookup → retweeters →
 * sampling → feed) with the new tweet ID.
 *
 * Retweets are included (no hunting through pages for an original post):
 * `toTweetSummary` unwraps a retweet to its original, and retweeter
 * discovery does the same, so the search still starts from the post whose
 * retweeters are being explored. The first page normally answers in one
 * call; paging continues only past empty pages, capped at MAX_TWEET_PAGES.
 * Returns null when those pages contain no post at all. Protected profiles
 * throw SocialDataError "forbidden" without an API call; other failures
 * propagate like fetchProfileMedia so the route can map them (rate limit,
 * unavailable, …).
 */
export async function fetchLatestUserTweet(
  user: RetweeterSummary,
  fetchTweets: FetchUserTweets = getUserTweets,
): Promise<SocialDataTweet | null> {
  if (user.protected) {
    throw new SocialDataError(
      "forbidden",
      `Profile @${user.screen_name} is private, so their latest post can't be loaded.`,
    );
  }

  let cursor: string | undefined;
  const seenCursors = new Set<string>();

  for (let page = 1; page <= MAX_TWEET_PAGES; page++) {
    const result = await fetchTweets(user.id_str, { cursor });
    const latest = findLatestTweet(result.tweets);
    if (latest) return latest;
    if (!result.nextCursor) break;
    if (seenCursors.has(result.nextCursor)) {
      console.error(`latest tweet for ${user.id_str}: cursor loop detected, stopping`);
      break;
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Full media timeline (plan step 8, "View More")
// ---------------------------------------------------------------------------

/** One page of a profile's full media timeline (the cache-entry shape). */
export interface ProfileTimelinePage {
  userId: string;
  /** Cursor this page was fetched with (null = first page). */
  cursor: string | null;
  /** ISO timestamp of the SocialData fetch that produced this page. */
  fetchedAt: string;
  /** "ok" — page fetched (media may still be empty). "skipped" — private/suspended/deleted. */
  status: "ok" | "skipped";
  reason?: SkippedProfileReason;
  user: RetweeterSummary;
  /** Media from this page's tweets, in recency order (no video-first partition). */
  media: ProfileMediaItem[];
  /** Pass back as `cursor` for the next page; null when the timeline is exhausted. */
  nextCursor: string | null;
}

/**
 * Fetch ONE page (~20 most recent posts) of a profile's full media
 * timeline for the "View More" view (step 8). Unlike the sampled feed
 * this keeps recency order and does not stop at 9 items — the client
 * pages through with `nextCursor` until it is null. Protected profiles
 * are skipped without an API call; private/suspended/deleted profiles
 * come back as "skipped" instead of throwing. Global failures throw
 * SocialDataError like fetchProfileMedia. Callers cache each page (see
 * profile-media-store) so revisiting the timeline within the TTL does
 * not re-spend API calls.
 */
export async function fetchProfileTimelinePage(
  user: RetweeterSummary,
  cursor: string | null,
  fetchTweets: FetchUserTweets = getUserTweets,
): Promise<ProfileTimelinePage> {
  const base = { userId: user.id_str, cursor, fetchedAt: new Date().toISOString(), user };

  if (user.protected) {
    return { ...base, status: "skipped", reason: "private", media: [], nextCursor: null };
  }

  try {
    const result = await fetchTweets(user.id_str, cursor ? { cursor } : {});
    return {
      ...base,
      status: "ok",
      media: extractMediaItems(result.tweets, {
        limit: Number.POSITIVE_INFINITY,
        preferVideos: false,
      }),
      nextCursor: result.nextCursor,
    };
  } catch (error) {
    if (error instanceof SocialDataError && SKIP_KINDS.has(error.kind)) {
      const reason = error.kind === "not_found" ? "not_found" : "private";
      return { ...base, status: "skipped", reason, media: [], nextCursor: null };
    }
    throw error;
  }
}
