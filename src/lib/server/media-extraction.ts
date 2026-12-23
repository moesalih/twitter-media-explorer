import type { ProfileMediaItem } from "@/lib/profile-media";
import type { SocialDataTweet } from "@/lib/server/socialdata";

/**
 * Pure media extraction and sampling helpers (plan step 5).
 *
 * Split out of `profile-sampling.ts` (which owns the SocialData fetches)
 * so these functions can be unit-tested directly with Node's test runner:
 * this module has no `server-only` import and no runtime imports — the
 * SocialData types above are type-only and erased at runtime. Nothing
 * here makes a request or touches the API key; `profile-sampling.ts`
 * re-exports these helpers so existing callers are unchanged.
 */

export const MAX_MEDIA_PER_PROFILE = 9;
export const MIN_CANDIDATES = 1;
export const MAX_CANDIDATES = 30;
/** ~3x the default card batch of 8, so skips rarely starve a batch. */
export const DEFAULT_CANDIDATES = 24;

// ---------------------------------------------------------------------------
// Media extraction (pure)
// ---------------------------------------------------------------------------

/**
 * The original post behind a tweet: a retweet ID has no retweeter list of
 * its own, so anything that needs "the post this media belongs to" (search
 * target, counts, canonical URL) must unwrap `retweeted_status` first.
 * Descends nested retweets defensively (guarding against a self-referencing
 * payload) and returns the tweet unchanged when it is not a retweet.
 */
export function originalTweetOf(tweet: SocialDataTweet): SocialDataTweet {
  let current = tweet;
  const seen = new Set<string>([current.id_str]);
  while (current.retweeted_status && !seen.has(current.retweeted_status.id_str)) {
    current = current.retweeted_status;
    seen.add(current.id_str);
  }
  return current;
}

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
    // A retweet's media, text, and counts are the original post's, and the
    // item must carry the ORIGINAL tweet's ID/URL: a retweet ID has no
    // retweeter list, so "search retweeters of this post" from the viewer
    // would otherwise search the retweet and come back empty even though
    // the preview shows the original's retweet count.
    const original = originalTweetOf(tweet);
    // Extended entities carry every attached item; entities.media is the
    // fallback. Media normally lives on the original post; if a payload
    // flattens it onto the outer retweet instead, fall back to that.
    const mediaEntities = original.extended_entities?.media?.length
      ? original.extended_entities.media
      : original.entities?.media?.length
        ? original.entities.media
        : tweet.extended_entities?.media?.length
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
        tweet_id_str: original.id_str,
        type: item.type,
        media_url_https: item.media_url_https,
        url: best?.url ?? item.media_url_https,
        full_text: original.full_text,
        tweet_created_at: original.tweet_created_at,
        favorite_count: original.favorite_count,
        retweet_count: original.retweet_count,
        reply_count: original.reply_count,
        tweet_url: `https://x.com/${original.user.screen_name}/status/${original.id_str}`,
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
