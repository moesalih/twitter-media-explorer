/**
 * Client-safe types and fetcher for retweet discovery (plan step 4):
 * GET /api/tweets/[id]/retweeters. Safe to import from client components —
 * the SocialData API key and the KV store stay on the server.
 */

import type { TweetLookupErrorKind } from "@/lib/tweet-lookup";

/** One retweeter, reduced to the fields the UI and sampling (step 5) need. */
export interface RetweeterSummary {
  id_str: string;
  name: string;
  screen_name: string;
  profile_image_url_https: string;
  followers_count: number;
  /** Accounts this user follows. */
  friends_count: number;
  /** Total tweet count (including retweets). */
  statuses_count: number;
  /** True for private/protected accounts (skipped during sampling). */
  protected: boolean;
  verified: boolean;
}

export interface RetweeterListResult {
  tweetId: string;
  /** "cache" when served from the backend store, "api" when freshly fetched. */
  source: "cache" | "api";
  /** False when pagination was capped or stopped early — the list may be partial. */
  complete: boolean;
  /** ISO timestamp of when the list was fetched from SocialData. */
  fetchedAt: string;
  /** Number of stored retweeters (`retweeters.length`). */
  total: number;
  retweeters: RetweeterSummary[];
}

export type RetweeterDiscoveryErrorKind = TweetLookupErrorKind;

/** A retweeter-discovery failure carrying the server's user-facing message. */
export class RetweeterDiscoveryError extends Error {
  readonly kind: RetweeterDiscoveryErrorKind;
  readonly status: number;

  constructor(kind: RetweeterDiscoveryErrorKind, message: string, status: number) {
    super(message);
    this.name = "RetweeterDiscoveryError";
    this.kind = kind;
    this.status = status;
  }
}

const FALLBACK_MESSAGES: Record<RetweeterDiscoveryErrorKind, string> = {
  invalid_id: "That doesn't look like a valid tweet ID.",
  not_found: "That tweet doesn't exist — it may have been deleted or the link is wrong.",
  forbidden:
    "That tweet is from a private or suspended account, so its retweeters can't be loaded.",
  rate_limited: "Too many lookups right now. Wait a moment and try again.",
  unavailable:
    "Couldn't load that tweet's retweeters — the service is unavailable. Try again in a moment.",
  unknown: "Something went wrong while loading retweeters. Try again.",
};

function kindFrom(status: number, kind: unknown): RetweeterDiscoveryErrorKind {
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

export async function fetchRetweeters(
  tweetId: string,
  signal?: AbortSignal,
): Promise<RetweeterListResult> {
  let response: Response;
  try {
    response = await fetch(`/api/tweets/${encodeURIComponent(tweetId)}/retweeters`, {
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new RetweeterDiscoveryError("unavailable", FALLBACK_MESSAGES.unavailable, 0);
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
    throw new RetweeterDiscoveryError(kind, message, response.status);
  }

  if (
    body === null ||
    typeof body !== "object" ||
    !("retweeters" in body) ||
    !Array.isArray((body as { retweeters: unknown }).retweeters)
  ) {
    throw new RetweeterDiscoveryError(
      "unavailable",
      FALLBACK_MESSAGES.unavailable,
      response.status,
    );
  }

  return body as unknown as RetweeterListResult;
}
