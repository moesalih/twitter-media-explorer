/**
 * Client-safe types and fetcher for profile sampling (plan step 5):
 * POST /api/tweets/[id]/sample. Safe to import from client components —
 * the SocialData API key, sampling, and the profile-media cache stay on
 * the server.
 */

import type { RetweeterSummary } from "@/lib/retweeters";
import type { TweetLookupErrorKind, TweetSummary } from "@/lib/tweet-lookup";

export type { RetweeterSummary };

/**
 * Same-origin proxy URL for a twimg video file (see /api/media): browsers
 * can't reliably play video.twimg.com cross-origin because the CDN
 * rejects their requests, so <video> elements must use this instead of
 * the raw `url`.
 */
export function mediaProxyUrl(url: string): string {
  return `/api/media?url=${encodeURIComponent(url)}`;
}

/** One media item from a sampled profile's recent tweets. */
export interface ProfileMediaItem {
  /** Media entity ID. */
  id_str: string;
  /** Tweet this media was attached to. */
  tweet_id_str: string;
  /** "photo" | "video" | "animated_gif" */
  type: string;
  /** Image URL (also the poster frame for videos). */
  media_url_https: string;
  /** Best playable MP4 URL for video/GIF media; same as media_url_https for photos. */
  url: string;
  full_text: string;
  tweet_created_at: string;
  favorite_count: number;
  retweet_count: number;
  reply_count: number;
  /** Canonical https://x.com/<user>/status/<tweet id> URL. */
  tweet_url: string;
}

/** A sampled retweeter profile with its (up to 9) recent media items. */
export interface SampledProfile {
  user: RetweeterSummary;
  /** Up to 9 items, videos first. */
  media: ProfileMediaItem[];
  /** "cache" when served from the backend profile-media store, "api" when freshly fetched. */
  source: "cache" | "api";
  /** ISO timestamp of when this profile's media was fetched from SocialData. */
  fetchedAt: string;
}

/** Why a sampled candidate did not make it into the batch. */
export type SkippedProfileReason = "private" | "not_found" | "no_media" | "error";

export interface SkippedProfile {
  user: RetweeterSummary;
  reason: SkippedProfileReason;
}

/** Candidate users drawn from a tweet's stored retweeter list (no media yet). */
export interface SampleCandidatesResult {
  tweetId: string;
  /** Candidate count asked for (clamped by the server). */
  requested: number;
  /** Size of the stored retweeter list the sample was drawn from. */
  poolTotal: number;
  /**
   * Stored retweeters minus protected accounts — the set candidates are
   * drawn from. The feed compares its shown+skipped count against this to
   * know the pool is exhausted (step 7). Absent on older responses.
   */
  eligibleTotal?: number;
  /** Shuffled, non-private, non-excluded candidates in draw order. */
  candidates: RetweeterSummary[];
}

/** One candidate's media-fetch outcome from POST /api/users/[id]/media. */
export interface ProfileMediaResult {
  user: RetweeterSummary;
  status: "ok" | "empty" | "skipped";
  reason?: SkippedProfileReason;
  /** Up to 9 items, videos first; empty unless status is "ok". */
  media: ProfileMediaItem[];
  /** "cache" when served from the backend profile-media store, "api" when freshly fetched. */
  source: "cache" | "api";
  /** ISO timestamp of when this profile's media was fetched from SocialData. */
  fetchedAt: string;
}

/** One page of a profile's full media timeline (plan step 8, "View More"). */
export interface ProfileTimelinePageResult {
  user: RetweeterSummary;
  status: "ok" | "skipped";
  reason?: SkippedProfileReason;
  /** Media from this page's posts, in recency order; may be empty even when "ok". */
  media: ProfileMediaItem[];
  /** Pass back for the next page; null when the timeline is exhausted. */
  nextCursor: string | null;
  /** "cache" when served from the backend store, "api" when freshly fetched. */
  source: "cache" | "api";
  fetchedAt: string;
}

/**
 * Where a recursive search (plan step 9) starts: the tweet whose
 * retweeters should be explored next. `tweet` is set when the card
 * already fetched the full summary (from the user's latest post), so the
 * confirmation card can render from cache while the lookup revalidates.
 */
export interface RecursiveSearchTarget {
  tweetId: string;
  /** Canonical https://x.com/<user>/status/<id> URL shown in the search input. */
  tweetUrl: string;
  tweet?: TweetSummary;
}

/** Starts a new search (step 9) — implemented once in TweetSearch. */
export type RecursiveSearchHandler = (target: RecursiveSearchTarget) => void;

export type ProfileSamplingErrorKind = TweetLookupErrorKind;

/** A profile-sampling failure carrying the server's user-facing message. */
export class ProfileSamplingError extends Error {
  readonly kind: ProfileSamplingErrorKind;
  readonly status: number;

  constructor(kind: ProfileSamplingErrorKind, message: string, status: number) {
    super(message);
    this.name = "ProfileSamplingError";
    this.kind = kind;
    this.status = status;
  }
}

const FALLBACK_MESSAGES: Record<ProfileSamplingErrorKind, string> = {
  invalid_id: "That doesn't look like a valid tweet ID.",
  not_found: "That tweet doesn't exist — it may have been deleted or the link is wrong.",
  forbidden:
    "That tweet is from a private or suspended account, so sampled profiles can't be loaded.",
  rate_limited: "Too many lookups right now. Wait a moment and try again.",
  unavailable:
    "Couldn't load sampled profiles — the service is unavailable. Try again in a moment.",
  unknown: "Something went wrong while sampling profiles. Try again.",
};

const LATEST_TWEET_FALLBACK_MESSAGES: Record<ProfileSamplingErrorKind, string> = {
  ...FALLBACK_MESSAGES,
  not_found: "That profile has no original posts to start a search from.",
  forbidden: "That profile is private, so their latest post can't be loaded.",
  unavailable:
    "Couldn't load that profile's latest post — the service is unavailable. Try again in a moment.",
  unknown: "Something went wrong while loading that profile's latest post. Try again.",
};

function kindFrom(status: number, kind: unknown): ProfileSamplingErrorKind {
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

export interface FetchSampleCandidatesOptions {
  /** Candidate count (server clamps). Defaults server-side. */
  count?: number;
  /** User IDs to exclude (e.g. profiles already shown — plan step 7). */
  exclude?: string[];
}

function throwIfErrorResponse(
  response: Response,
  body: unknown,
  fallbacks: Record<ProfileSamplingErrorKind, string> = FALLBACK_MESSAGES,
): void {
  if (response.ok) return;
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
      : fallbacks[kind];
  throw new ProfileSamplingError(kind, message, response.status);
}

async function fetchJson(
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
  fallbacks?: Record<ProfileSamplingErrorKind, string>,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new ProfileSamplingError("unavailable", (fallbacks ?? FALLBACK_MESSAGES).unavailable, 0);
  }
  const body: unknown = await response.json().catch(() => null);
  throwIfErrorResponse(response, body, fallbacks);
  return body;
}

/**
 * Draw candidate users for a tweet (summaries only, no media fetched):
 * POST /api/tweets/[id]/sample. Fast once the retweeter list is stored;
 * the caller then loads each candidate's media separately via
 * fetchProfileMediaForUser so cards can render progressively.
 *
 * POST (not GET) because `exclude` grows with every profile shown or
 * skipped during infinite scrolling (step 7) and would eventually exceed
 * URL length limits as a query string.
 */
export async function fetchSampleCandidates(
  tweetId: string,
  options?: FetchSampleCandidatesOptions,
  signal?: AbortSignal,
): Promise<SampleCandidatesResult> {
  const exclude = options?.exclude?.filter((id) => /^\d+$/.test(id)) ?? [];
  const payload: { count?: number; exclude?: string[] } = {};
  if (options?.count !== undefined) {
    payload.count = options.count;
  }
  if (exclude.length > 0) {
    payload.exclude = exclude;
  }

  const body = await fetchJson(
    `/api/tweets/${encodeURIComponent(tweetId)}/sample`,
    { method: "POST", body: JSON.stringify(payload) },
    signal,
  );
  if (
    body === null ||
    typeof body !== "object" ||
    !("candidates" in body) ||
    !Array.isArray((body as { candidates: unknown }).candidates)
  ) {
    throw new ProfileSamplingError("unavailable", FALLBACK_MESSAGES.unavailable, 0);
  }
  return body as unknown as SampleCandidatesResult;
}

/**
 * Fetch one candidate's media (server-cached): POST /api/users/[id]/media.
 * Throws ProfileSamplingError on request/global failures; a private,
 * deleted, or media-less profile comes back as a non-"ok" result instead.
 */
export async function fetchProfileMediaForUser(
  user: RetweeterSummary,
  signal?: AbortSignal,
): Promise<ProfileMediaResult> {
  const body = await fetchJson(
    `/api/users/${encodeURIComponent(user.id_str)}/media`,
    { method: "POST", body: JSON.stringify({ user }) },
    signal,
  );
  if (
    body === null ||
    typeof body !== "object" ||
    !("media" in body) ||
    !Array.isArray((body as { media: unknown }).media)
  ) {
    throw new ProfileSamplingError("unavailable", FALLBACK_MESSAGES.unavailable, 0);
  }
  return body as unknown as ProfileMediaResult;
}

/**
 * Fetch one page of a profile's full media timeline (plan step 8):
 * POST /api/users/[id]/timeline. Pass the previous page's `nextCursor`
 * for the next page (null/omitted for the first). Pages are server-cached
 * per cursor. Throws ProfileSamplingError on request/global failures; a
 * private/deleted profile comes back as a "skipped" result.
 */
export async function fetchProfileTimelinePageForUser(
  user: RetweeterSummary,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<ProfileTimelinePageResult> {
  const body = await fetchJson(
    `/api/users/${encodeURIComponent(user.id_str)}/timeline`,
    { method: "POST", body: JSON.stringify({ user, cursor }) },
    signal,
  );
  if (
    body === null ||
    typeof body !== "object" ||
    !("media" in body) ||
    !Array.isArray((body as { media: unknown }).media)
  ) {
    throw new ProfileSamplingError("unavailable", FALLBACK_MESSAGES.unavailable, 0);
  }
  const result = body as unknown as ProfileTimelinePageResult;
  return { ...result, nextCursor: result.nextCursor ?? null };
}

/**
 * Fetch a profile's most recent tweet (plan step 9, recursive search):
 * POST /api/users/[id]/latest-tweet. Returns the same TweetSummary shape
 * as GET /api/tweets/[id], so the caller can seed the tweet query cache
 * and restart the existing search flow from `tweet.id_str`. Throws
 * ProfileSamplingError (with a latest-post-specific fallback message)
 * when the profile is private/deleted, has no original posts, or the request fails.
 */
export async function fetchLatestTweetForUser(
  user: RetweeterSummary,
  signal?: AbortSignal,
): Promise<TweetSummary> {
  const body = await fetchJson(
    `/api/users/${encodeURIComponent(user.id_str)}/latest-tweet`,
    { method: "POST", body: JSON.stringify({ user }) },
    signal,
    LATEST_TWEET_FALLBACK_MESSAGES,
  );
  if (body === null || typeof body !== "object" || !("tweet" in body)) {
    throw new ProfileSamplingError("unavailable", LATEST_TWEET_FALLBACK_MESSAGES.unavailable, 0);
  }
  return (body as { tweet: TweetSummary }).tweet;
}
