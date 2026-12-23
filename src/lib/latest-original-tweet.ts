/**
 * Pick a profile's latest original post for recursive search.
 *
 * Retweets are ignored: a retweet ID has no retweeter list of its own, and
 * "search from this user's latest post" should start from something they
 * actually wrote. Pure so the rule can be unit-tested without SocialData.
 */

export function findLatestOriginalTweet<T extends { retweeted_status?: unknown }>(
  tweets: readonly T[],
): T | undefined {
  return tweets.find((tweet) => !tweet.retweeted_status);
}
