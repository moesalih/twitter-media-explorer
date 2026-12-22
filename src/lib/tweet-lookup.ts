/**
 * Client-safe types and fetcher for the tweet-confirmation endpoint
 * (GET /api/tweets/[id]). Safe to import from client components — this module
 * never touches the SocialData API key; the route handler does that.
 */

export interface TweetAuthor {
  id_str: string;
  name: string;
  screen_name: string;
  profile_image_url_https: string;
  followers_count: number;
  friends_count: number;
  statuses_count: number;
}

export interface TweetMediaItem {
  id_str: string;
  /** "photo" | "video" | "animated_gif" */
  type: string;
  /** Image URL (also the poster frame for videos). */
  media_url_https: string;
  /** Best playable MP4 URL for video/GIF media; same as media_url_https for photos. */
  url: string;
}

export interface TweetSummary {
  id_str: string;
  full_text: string;
  tweet_created_at: string;
  retweet_count: number;
  favorite_count: number;
  reply_count: number;
  user: TweetAuthor;
  /** Photos/videos attached to the tweet (empty for text-only tweets). */
  media: TweetMediaItem[];
  /** Canonical https://x.com/<user>/status/<id> URL. */
  url: string;
}

export type TweetLookupErrorKind =
  | "invalid_id"
  | "not_found"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "unknown";

/** A lookup failure carrying the server's user-facing message. */
export class TweetLookupError extends Error {
  readonly kind: TweetLookupErrorKind;
  readonly status: number;

  constructor(kind: TweetLookupErrorKind, message: string, status: number) {
    super(message);
    this.name = "TweetLookupError";
    this.kind = kind;
    this.status = status;
  }
}

const FALLBACK_MESSAGES: Record<TweetLookupErrorKind, string> = {
  invalid_id: "That doesn't look like a valid tweet ID.",
  not_found: "That tweet doesn't exist — it may have been deleted or the link is wrong.",
  forbidden: "That tweet is from a private or suspended account, so it can't be checked.",
  rate_limited: "Too many lookups right now. Wait a moment and try again.",
  unavailable: "Couldn't verify that tweet — the service is unavailable. Try again in a moment.",
  unknown: "Something went wrong while checking that tweet. Try again.",
};

function kindFrom(status: number, kind: unknown): TweetLookupErrorKind {
  if (
    kind === "invalid_id" ||
    kind === "not_found" ||
    kind === "forbidden" ||
    kind === "rate_limited" ||
    kind === "unavailable"
  ) {
    return kind;
  }
  if (status === 400) return "invalid_id";
  if (status === 404) return "not_found";
  if (status === 403) return "forbidden";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "unknown";
}

export async function fetchTweetById(tweetId: string, signal?: AbortSignal): Promise<TweetSummary> {
  let response: Response;
  try {
    response = await fetch(`/api/tweets/${encodeURIComponent(tweetId)}`, {
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new TweetLookupError("unavailable", FALLBACK_MESSAGES.unavailable, 0);
  }

  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const kindValue =
      body !== null && typeof body === "object" && "kind" in body
        ? (body as { kind: unknown }).kind
        : undefined;
    const kind = kindFrom(response.status, kindValue);
    const message =
      body !== null &&
      typeof body === "object" &&
      "message" in body &&
      typeof (body as { message: unknown }).message === "string"
        ? (body as { message: string }).message
        : FALLBACK_MESSAGES[kind];
    throw new TweetLookupError(kind, message, response.status);
  }

  if (body === null || typeof body !== "object" || !("tweet" in body)) {
    throw new TweetLookupError("unavailable", FALLBACK_MESSAGES.unavailable, response.status);
  }

  return (body as { tweet: TweetSummary }).tweet;
}
