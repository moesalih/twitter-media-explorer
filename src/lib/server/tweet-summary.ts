import "server-only";

import type { TweetSummary } from "@/lib/tweet-lookup";
import { originalTweetOf } from "@/lib/server/media-extraction";
import type { SocialDataTweet } from "@/lib/server/socialdata";

/**
 * Map a raw SocialData tweet to the client-facing TweetSummary shape
 * (plan steps 3 and 9). Shared by GET /api/tweets/[id] and
 * POST /api/users/[id]/latest-tweet so a recursive search seeded from a
 * user's latest tweet renders through the exact same confirmation flow
 * as a pasted URL.
 */
export function toTweetSummary(input: SocialDataTweet): TweetSummary {
  // A retweet ID has no retweeters of its own, so a lookup of a retweet
  // canonicalizes to the original post: the preview (author, counts,
  // media, URL) and the retweeter search that follows it then all refer
  // to the original, whose retweet_count the preview displays.
  const tweet = originalTweetOf(input);
  // Extended entities carry every attached item; entities.media is the fallback.
  const mediaEntities = tweet.extended_entities?.media?.length
    ? tweet.extended_entities.media
    : (tweet.entities?.media ?? []);
  const media = mediaEntities.map((item) => {
    // For video/GIF, pick the highest-bitrate MP4 variant as the playable URL.
    const variants = (item.video_info?.variants ?? []).filter(
      (variant) => variant.content_type === "video/mp4" && variant.url,
    );
    const best = variants.reduce<(typeof variants)[number] | undefined>(
      (acc, variant) => (!acc || (variant.bitrate ?? 0) > (acc.bitrate ?? 0) ? variant : acc),
      undefined,
    );
    return {
      id_str: item.id_str,
      type: item.type,
      media_url_https: item.media_url_https,
      url: best?.url ?? item.media_url_https,
    };
  });
  return {
    id_str: tweet.id_str,
    full_text: tweet.full_text,
    tweet_created_at: tweet.tweet_created_at,
    retweet_count: tweet.retweet_count,
    favorite_count: tweet.favorite_count,
    reply_count: tweet.reply_count,
    user: {
      id_str: tweet.user.id_str,
      name: tweet.user.name,
      screen_name: tweet.user.screen_name,
      profile_image_url_https: tweet.user.profile_image_url_https,
      followers_count: tweet.user.followers_count,
      friends_count: tweet.user.friends_count,
      statuses_count: tweet.user.statuses_count,
    },
    media,
    url: `https://x.com/${tweet.user.screen_name}/status/${tweet.id_str}`,
  };
}
