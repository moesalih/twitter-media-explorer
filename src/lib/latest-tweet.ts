/**
 * Pick a profile's latest post for recursive search.
 *
 * Retweets are included: every downstream step unwraps a retweet to its
 * original post (`toTweetSummary` for the preview, retweeter discovery for
 * the list), so starting from a retweet still searches the original —
 * whose retweeters are what the user wants. Pure so the rule can be
 * unit-tested without SocialData.
 */
export function findLatestTweet<T>(tweets: readonly T[]): T | undefined {
  return tweets[0];
}
