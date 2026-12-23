import { NextResponse } from "next/server";
import type { RetweeterSummary } from "@/lib/retweeters";
import { SocialDataError } from "@/lib/server/socialdata";
import { toTweetSummary } from "@/lib/server/tweet-summary";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { fetchLatestUserTweet } from "@/lib/server/profile-sampling";

/**
 * A profile's most recent tweet (plan step 9, recursive search).
 *
 * POST /api/users/<userId>/latest-tweet  { user: RetweeterSummary }
 *   -> { ok: true, tweet: TweetSummary }
 * Failures: { ok: false, kind, message }.
 *
 * Clicking a retweeter card's "Search from latest post" calls this
 * (see fetchLatestUserTweet; a latest-post retweet is canonicalized to
 * its original post by toTweetSummary below) and the client reuses
 * the unchanged search flow from the returned tweet ID: confirm the tweet,
 * load its retweeters, sample profiles, and render a fresh feed. Choosing
 * a specific media post in the viewer skips this endpoint entirely — the
 * media item already carries its tweet ID.
 */
export const dynamic = "force-dynamic";

function isRetweeterSummary(value: unknown): value is RetweeterSummary {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id_str === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.screen_name === "string" &&
    typeof candidate.profile_image_url_https === "string" &&
    typeof candidate.followers_count === "number" &&
    typeof candidate.friends_count === "number" &&
    typeof candidate.statuses_count === "number" &&
    typeof candidate.protected === "boolean" &&
    typeof candidate.verified === "boolean"
  );
}

export async function POST(request: Request, ctx: RouteContext<"/api/users/[id]/latest-tweet">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid user ID.", 400);
  }

  const body: unknown = await request.json().catch(() => null);
  const user =
    body !== null && typeof body === "object" && "user" in body
      ? (body as { user: unknown }).user
      : null;
  if (!isRetweeterSummary(user) || user.id_str !== id) {
    return errorResponse(
      "invalid_id",
      "Request body must include the candidate user summary for this ID.",
      400,
    );
  }

  try {
    const tweet = await fetchLatestUserTweet(user);
    if (!tweet) {
      return errorResponse(
        "not_found",
        `@${user.screen_name} has no posts to start a search from.`,
        404,
      );
    }
    return NextResponse.json({ ok: true, tweet: toTweetSummary(tweet) });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapSocialDataError(error, {
        label: "latest tweet fetch",
        forbiddenMessage: `@${user.screen_name} is private, so their latest post can't be loaded.`,
        notFoundMessage: `@${user.screen_name} couldn't be found — the account may have been deleted.`,
        rateLimitedMessage: "Too many lookups right now. Wait a moment and try again.",
        unavailableMessage:
          "Couldn't load that profile's latest post — the service is unavailable. Try again in a moment.",
      });
    }
    console.error("latest tweet fetch failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while loading that profile's latest post. Try again.",
      500,
    );
  }
}
