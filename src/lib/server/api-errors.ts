import "server-only";

import { NextResponse } from "next/server";
import type { TweetLookupErrorKind } from "@/lib/tweet-lookup";
import { SocialDataError, type SocialDataErrorKind } from "@/lib/server/socialdata";

/**
 * Shared SocialData → HTTP error mapping for the /api/tweets routes.
 * Turns a SocialDataError into the routes' `{ ok: false, kind, message }`
 * shape with a user-facing message; upstream detail is logged, not echoed.
 */

export function errorResponse(kind: TweetLookupErrorKind, message: string, status: number) {
  return NextResponse.json({ ok: false, kind, message }, { status });
}

export function mapSocialDataError(
  error: SocialDataError,
  options: {
    /** Short label for server logs, e.g. "tweet lookup". */
    label: string;
    /** Message for a private/suspended-account (403) failure. */
    forbiddenMessage: string;
    /** Message for a missing/deleted (404) failure. */
    notFoundMessage?: string;
    /** Message for rate limiting (429). */
    rateLimitedMessage?: string;
    /** Message for unconfigured/unavailable service (402/500/other). */
    unavailableMessage?: string;
  },
): Response {
  const byKind: Partial<
    Record<SocialDataErrorKind, { kind: TweetLookupErrorKind; message: string; status: number }>
  > = {
    invalid_id: {
      kind: "invalid_id",
      message: "That doesn't look like a valid tweet ID.",
      status: 400,
    },
    not_found: {
      kind: "not_found",
      message:
        options.notFoundMessage ??
        "That tweet doesn't exist — it may have been deleted or the link is wrong.",
      status: 404,
    },
    forbidden: {
      kind: "forbidden",
      message: options.forbiddenMessage,
      status: 403,
    },
    rate_limited: {
      kind: "rate_limited",
      message:
        options.rateLimitedMessage ?? "Too many lookups right now. Wait a moment and try again.",
      status: 429,
    },
    missing_api_key: {
      kind: "unavailable",
      message: options.unavailableMessage ?? "Tweet lookup isn't configured on the server yet.",
      status: 500,
    },
    insufficient_balance: {
      kind: "unavailable",
      message:
        options.unavailableMessage ?? "Tweet lookup is temporarily unavailable. Try again later.",
      status: 502,
    },
  };

  const mapped = byKind[error.kind];
  if (mapped) {
    return errorResponse(mapped.kind, mapped.message, mapped.status);
  }
  // validation / server / network / invalid_response / unknown: don't echo
  // upstream detail to the browser, but log it server-side for debugging.
  console.error(
    `${options.label} failed (${error.kind}, HTTP ${error.status ?? "none"}): ${error.message}`,
  );
  return errorResponse(
    "unavailable",
    options.unavailableMessage ??
      "Couldn't verify that tweet — the service is unavailable. Try again in a moment.",
    502,
  );
}
