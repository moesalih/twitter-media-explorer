import "server-only";

/**
 * Server-only SocialData.tools client — the app's single data-source boundary.
 *
 * Docs: https://docs.socialdata.tools/ (checked Dec 2026)
 * Base URL: https://api.socialdata.tools
 * Auth: `Authorization: Bearer <SOCIALDATA_API_KEY>` on every request.
 *
 * The API key is read here, on the server only (`server-only` import above
 * makes any client-component import a build error). Never rename this env
 * var to a `NEXT_PUBLIC_*` var and never import this module from client code.
 *
 * IDs (tweets/users) exceed JS's safe-integer range, so they are strings
 * everywhere (`id_str` in API responses) — never coerce them to `number`.
 */

const BASE_URL = "https://api.socialdata.tools";
const DEFAULT_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Types (mirrors the documented response shapes; unlisted fields are ignored)
// ---------------------------------------------------------------------------

export interface SocialDataUser {
  id_str: string;
  name: string;
  screen_name: string;
  location: string | null;
  url: string | null;
  description: string;
  /** True for private/protected accounts. */
  protected: boolean;
  verified: boolean;
  followers_count: number;
  /** Accounts this user follows. */
  friends_count: number;
  listed_count: number;
  favourites_count: number;
  /** Total tweet count (including retweets). */
  statuses_count: number;
  created_at: string;
  profile_banner_url: string | null;
  profile_image_url_https: string;
  can_dm: boolean | null;
}

export interface SocialDataMediaVariant {
  bitrate?: number;
  content_type?: string;
  url: string;
}

export interface SocialDataVideoInfo {
  aspect_ratio?: [number, number];
  duration_millis?: number;
  variants?: SocialDataMediaVariant[];
}

export interface SocialDataMediaEntity {
  id_str: string;
  media_url_https: string;
  url?: string;
  display_url?: string;
  expanded_url?: string;
  type: "photo" | "video" | "animated_gif" | string;
  indices?: [number, number];
  media_key?: string;
  ext_media_availability?: { status?: string };
  original_info?: { height?: number; width?: number; focus?: string };
  /** Present on video/GIF media in live responses (not in the minimal spec). */
  video_info?: SocialDataVideoInfo;
  sizes?: Record<string, { h: number; w: number; resize: string }>;
  source_status_id_str?: string;
}

export interface SocialDataTweetEntities {
  urls?: Array<{
    url?: string;
    expanded_url?: string;
    display_url?: string;
    indices?: [number, number];
  }>;
  user_mentions?: Array<{
    id_str: string;
    name: string;
    screen_name: string;
    indices?: [number, number];
  }>;
  hashtags?: Array<{ text: string; indices?: [number, number] }>;
  symbols?: Array<{ text: string; indices?: [number, number] }>;
  media?: SocialDataMediaEntity[];
}

export interface SocialDataTweet {
  tweet_created_at: string;
  id_str: string;
  /** Always null in current API responses; use `full_text`. */
  text: string | null;
  full_text: string;
  source: string | null;
  truncated: boolean;
  in_reply_to_status_id_str: string | null;
  in_reply_to_user_id_str: string | null;
  in_reply_to_screen_name: string | null;
  user: SocialDataUser;
  quoted_status_id_str: string | null;
  is_quote_status: boolean;
  quoted_status: SocialDataTweet | null;
  retweeted_status: SocialDataTweet | null;
  quote_count: number;
  reply_count: number;
  retweet_count: number;
  favorite_count: number;
  views_count: number | null;
  bookmark_count: number | null;
  lang: string | null;
  entities: SocialDataTweetEntities;
  /** Media may also appear here on live responses; treat as a fallback. */
  extended_entities?: { media?: SocialDataMediaEntity[] };
  is_pinned?: boolean;
}

export interface PaginatedUsers {
  users: SocialDataUser[];
  /** Pass back as `cursor` for the next page; null/absent when exhausted. */
  nextCursor: string | null;
}

export interface PaginatedTweets {
  tweets: SocialDataTweet[];
  nextCursor: string | null;
}

export interface SocialDataRequestOptions {
  /** Cursor from a previous page's `nextCursor`. Omit for the first page. */
  cursor?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type SocialDataErrorKind =
  | "missing_api_key"
  | "invalid_id"
  | "not_found"
  | "forbidden"
  | "insufficient_balance"
  | "validation"
  | "rate_limited"
  | "server"
  | "network"
  | "invalid_response"
  | "unknown";

/**
 * A SocialData failure with a stable machine-readable `kind` and the HTTP
 * `status` (null when no response was received). `message` is safe to show
 * or log — it never contains the API key.
 */
export class SocialDataError extends Error {
  readonly kind: SocialDataErrorKind;
  readonly status: number | null;

  constructor(kind: SocialDataErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "SocialDataError";
    this.kind = kind;
    this.status = status;
  }
}

function kindForStatus(status: number): SocialDataErrorKind {
  switch (status) {
    case 401:
    case 403:
      return "forbidden";
    case 402:
      return "insufficient_balance";
    case 404:
      return "not_found";
    case 422:
      return "validation";
    case 429:
      return "rate_limited";
    default:
      return status >= 500 ? "server" : "unknown";
  }
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function getApiKey(): string {
  // Server-only env var (see .env.example). Throws before any request is
  // made so a misconfigured deploy fails loudly instead of with a 401.
  const key = process.env.SOCIALDATA_API_KEY?.trim();
  if (!key) {
    throw new SocialDataError(
      "missing_api_key",
      "SOCIALDATA_API_KEY is not set on the server. Copy .env.example to .env.local and add a key from https://socialdata.tools/app/api-keys",
    );
  }
  return key;
}

function assertNumericId(id: string, label: string): string {
  const trimmed = id?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    throw new SocialDataError(
      "invalid_id",
      `${label} must be a numeric string ID, got: ${JSON.stringify(id)}`,
    );
  }
  return trimmed;
}

async function requestJson<T>(
  path: string,
  { cursor, signal, timeoutMs }: SocialDataRequestOptions = {},
): Promise<T> {
  const url = new URL(path, BASE_URL);
  if (cursor) {
    // next_cursor values can contain characters that must be URL-encoded.
    url.searchParams.set("cursor", cursor);
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const combined =
    signal && "any" in AbortSignal
      ? AbortSignal.any([signal, timeoutSignal])
      : (signal ?? timeoutSignal);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${getApiKey()}`,
        Accept: "application/json",
      },
      signal: combined,
      // Live data only; callers layer their own caching (plan step 4/5).
      cache: "no-store",
    });
  } catch (cause) {
    if (signal?.aborted) {
      throw cause;
    }
    const isTimeout = cause instanceof Error && cause.name === "TimeoutError";
    throw new SocialDataError(
      "network",
      isTimeout
        ? `SocialData request timed out after ${timeoutMs ?? DEFAULT_TIMEOUT_MS}ms`
        : `SocialData request failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }

  // Error bodies are documented as { "status": "error", "message": "..." }.
  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      body !== null &&
      typeof body === "object" &&
      "message" in body &&
      typeof (body as { message: unknown }).message === "string"
        ? (body as { message: string }).message
        : `SocialData request failed with HTTP ${response.status}`;
    throw new SocialDataError(kindForStatus(response.status), message, response.status);
  }

  if (body === null || typeof body !== "object") {
    throw new SocialDataError(
      "invalid_response",
      `SocialData returned a non-JSON or empty response for ${path}`,
      response.status,
    );
  }

  return body as T;
}

function nextCursorOf(body: { next_cursor?: unknown }): string | null {
  return typeof body.next_cursor === "string" && body.next_cursor.length > 0
    ? body.next_cursor
    : null;
}

// ---------------------------------------------------------------------------
// Endpoints — the only three this app needs (plan step 1)
// ---------------------------------------------------------------------------

/**
 * Fetch one tweet by ID.
 * GET /twitter/tweets/{id}
 * Throws SocialDataError: not_found (404), forbidden (403, private author),
 * insufficient_balance (402), rate_limited (429), server (5xx).
 */
export async function getTweetById(
  tweetId: string,
  options?: SocialDataRequestOptions,
): Promise<SocialDataTweet> {
  const id = assertNumericId(tweetId, "Tweet ID");
  return requestJson<SocialDataTweet>(`/twitter/tweets/${id}`, options);
}

/**
 * One page (~20) of users who retweeted a tweet, most recent first.
 * GET /twitter/tweets/{tweet_id}/retweeted_by?cursor={cursor}
 */
export async function getTweetRetweeters(
  tweetId: string,
  options?: SocialDataRequestOptions,
): Promise<PaginatedUsers> {
  const id = assertNumericId(tweetId, "Tweet ID");
  const body = await requestJson<{
    users?: SocialDataUser[];
    next_cursor?: string | null;
  }>(`/twitter/tweets/${id}/retweeted_by`, options);
  return {
    users: Array.isArray(body.users) ? body.users : [],
    nextCursor: nextCursorOf(body),
  };
}

/**
 * One page (~20) of a user's own tweets (posts only, no replies).
 * GET /twitter/user/{user_id}/tweets?cursor={cursor}
 * Fails for protected accounts — callers should skip those profiles.
 * Pass `includeReplies: true` for tweets-and-replies instead.
 */
export async function getUserTweets(
  userId: string,
  options?: SocialDataRequestOptions & { includeReplies?: boolean },
): Promise<PaginatedTweets> {
  const id = assertNumericId(userId, "User ID");
  const segment = options?.includeReplies ? "tweets-and-replies" : "tweets";
  const body = await requestJson<{
    tweets?: SocialDataTweet[];
    next_cursor?: string | null;
  }>(`/twitter/user/${id}/${segment}`, options);
  return {
    tweets: Array.isArray(body.tweets) ? body.tweets : [],
    nextCursor: nextCursorOf(body),
  };
}
