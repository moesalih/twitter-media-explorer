/**
 * Parse an X/Twitter post URL into its tweet ID.
 *
 * Pure and dependency-free so the same rules run in the browser (instant
 * feedback before any request) and on the server (route validation).
 * Tweet IDs are strings — they exceed JS's safe-integer range.
 */

export type TweetUrlParseResult =
  | {
      ok: true;
      /** Numeric tweet ID as a string, e.g. "1729591119699124560". */
      tweetId: string;
      /** The username segment of the URL, e.g. "elonmusk" ("i" for i/web/status URLs). */
      username: string;
      /** Normalized https://x.com/<user>/status/<id> URL. */
      canonicalUrl: string;
    }
  | { ok: false; message: string };

const POST_HOSTS = new Set([
  "x.com",
  "twitter.com",
  "www.x.com",
  "www.twitter.com",
  "mobile.x.com",
  "mobile.twitter.com",
]);

/**
 * /<username>/status/<digits> with an optional trailing path (e.g. /photo/1),
 * plus the /i/web/status/<digits> form X uses for some share links.
 */
const POST_PATH = /^\/(?:([^/\s]+)\/status|i\/web\/status)\/(\d+)(\/.*)?$/;

export const INVALID_TWEET_URL_MESSAGE =
  "Paste a link to a post, like https://x.com/username/status/1234567890.";

export function parseTweetUrl(input: string): TweetUrlParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, message: "Enter a tweet URL to search." };
  }

  // Accept pasted URLs that lost their scheme ("x.com/user/status/123").
  const href = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ok: false, message: INVALID_TWEET_URL_MESSAGE };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, message: INVALID_TWEET_URL_MESSAGE };
  }

  if (!POST_HOSTS.has(url.hostname.toLowerCase())) {
    return { ok: false, message: INVALID_TWEET_URL_MESSAGE };
  }

  const match = POST_PATH.exec(url.pathname);
  if (!match) {
    return { ok: false, message: INVALID_TWEET_URL_MESSAGE };
  }

  const [, pathUsername, tweetId] = match;
  const username = pathUsername ?? "i";
  return {
    ok: true,
    tweetId,
    username,
    canonicalUrl: pathUsername
      ? `https://x.com/${username}/status/${tweetId}`
      : `https://x.com/i/web/status/${tweetId}`,
  };
}
