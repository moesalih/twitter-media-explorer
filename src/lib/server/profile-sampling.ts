import "server-only";

import type { ProfileMediaItem, SkippedProfileReason } from "@/lib/profile-media";
import type { RetweeterSummary } from "@/lib/retweeters";
import type { StoredProfileMedia } from "@/lib/server/profile-media-store";
import {
  getUserTweets,
  SocialDataError,
  type SocialDataErrorKind,
  type SocialDataTweet,
} from "@/lib/server/socialdata";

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

export const MAX_MEDIA_PER_PROFILE = 9;
/** ~20 tweets/page, so 3 pages ≈ the most recent ~60 posts. */
export const MAX_TWEET_PAGES = 3;
export const MIN_CANDIDATES = 1;
export const MAX_CANDIDATES = 30;
/** ~3x the default card batch of 8, so skips rarely starve a batch. */
export const DEFAULT_CANDIDATES = 24;

/** Kinds that mean "this profile can't be sampled" rather than a global outage. */
const SKIP_KINDS: ReadonlySet<SocialDataErrorKind> = new Set([
  "forbidden",
  "not_found",
  "invalid_id",
]);

// ---------------------------------------------------------------------------
// Media extraction (pure)
// ---------------------------------------------------------------------------

function isVideoLike(type: string): boolean {
  return type === "video" || type === "animated_gif";
}

export interface ExtractMediaOptions {
  /** Max items returned. Defaults to MAX_MEDIA_PER_PROFILE. */
  limit?: number;
  /**
   * Partition videos ahead of photos (the sampled-feed order, step 5).
   * The full media timeline (step 8) passes false to keep recency order.
   */
  preferVideos?: boolean;
}

/**
 * Flatten the media attached to a list of tweets into profile media items:
 * best MP4 variant for videos/GIFs (as in the tweet-lookup route), deduped
 * by media ID, videos (and GIFs) first unless `preferVideos` is false,
 * capped at `limit` (default MAX_MEDIA_PER_PROFILE). Order within each
 * group is the tweets' recency order.
 */
export function extractMediaItems(
  tweets: SocialDataTweet[],
  options: ExtractMediaOptions = {},
): ProfileMediaItem[] {
  const items: ProfileMediaItem[] = [];
  const seenMediaIds = new Set<string>();

  for (const tweet of tweets) {
    // Extended entities carry every attached item; entities.media is the fallback.
    const mediaEntities = tweet.extended_entities?.media?.length
      ? tweet.extended_entities.media
      : (tweet.entities?.media ?? []);

    for (const item of mediaEntities) {
      if (item.type !== "photo" && !isVideoLike(item.type)) continue;
      if (item.ext_media_availability?.status === "unavailable") continue;
      if (!item.id_str || seenMediaIds.has(item.id_str)) continue;
      seenMediaIds.add(item.id_str);

      // For video/GIF, pick the highest-bitrate MP4 variant as the playable URL.
      const variants = (item.video_info?.variants ?? []).filter(
        (variant) => variant.content_type === "video/mp4" && variant.url,
      );
      const best = variants.reduce<(typeof variants)[number] | undefined>(
        (acc, variant) => (!acc || (variant.bitrate ?? 0) > (acc.bitrate ?? 0) ? variant : acc),
        undefined,
      );

      items.push({
        id_str: item.id_str,
        tweet_id_str: tweet.id_str,
        type: item.type,
        media_url_https: item.media_url_https,
        url: best?.url ?? item.media_url_https,
        full_text: tweet.full_text,
        tweet_created_at: tweet.tweet_created_at,
        favorite_count: tweet.favorite_count,
        retweet_count: tweet.retweet_count,
        reply_count: tweet.reply_count,
        tweet_url: `https://x.com/${tweet.user.screen_name}/status/${tweet.id_str}`,
      });
    }
  }

  const limit = options.limit ?? MAX_MEDIA_PER_PROFILE;
  if (options.preferVideos === false) {
    return items.slice(0, limit);
  }
  // Prefer videos: stable partition keeps recency order within each group.
  const videos = items.filter((item) => isVideoLike(item.type));
  const photos = items.filter((item) => !isVideoLike(item.type));
  return [...videos, ...photos].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Sampling (pure)
// ---------------------------------------------------------------------------

/** Fisher–Yates shuffle on a copy; `random` is injectable for tests. */
export function shuffleProfiles<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function clampCandidateCount(count: number | undefined): number {
  if (count === undefined || !Number.isFinite(count)) return DEFAULT_CANDIDATES;
  return Math.min(MAX_CANDIDATES, Math.max(MIN_CANDIDATES, Math.floor(count)));
}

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
 * Costs exactly one SocialData page (the ~20 most recent posts, no paging):
 * the newest post wins, preferring one of the user's own posts over a
 * retweet of someone else's (a retweet is only used when the whole first
 * page is retweets). Returns null when the profile has no posts at all.
 * Protected profiles throw SocialDataError "forbidden" without an API
 * call; other failures propagate like fetchProfileMedia so the route can
 * map them (rate limit, unavailable, …).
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
  const result = await fetchTweets(user.id_str, {});
  if (result.tweets.length === 0) return null;
  return result.tweets.find((tweet) => !tweet.retweeted_status) ?? result.tweets[0];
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
