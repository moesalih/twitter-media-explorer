import { NextResponse } from "next/server";
import { getTweetById, SocialDataError } from "@/lib/server/socialdata";
import { toTweetSummary } from "@/lib/server/tweet-summary";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";

/**
 * Confirm a tweet exists (plan step 3) before any search work starts.
 *
 * GET /api/tweets/<tweetId> -> { ok: true, tweet: TweetSummary }
 * Failures: { ok: false, kind, message } with a user-facing message.
 * All SocialData access goes through the server-only client in
 * src/lib/server/socialdata.ts; the API key never leaves the server.
 */
export const dynamic = "force-dynamic";

function mapTweetLookupError(error: SocialDataError): Response {
  return mapSocialDataError(error, {
    label: "tweet lookup",
    forbiddenMessage: "That tweet is from a private or suspended account, so it can't be checked.",
  });
}

export async function GET(_request: Request, ctx: RouteContext<"/api/tweets/[id]">) {
  const { id } = await ctx.params;

  // The client already parsed the URL; re-validate the ID shape here so the
  // endpoint is safe to call directly.
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  try {
    const tweet = await getTweetById(id);
    return NextResponse.json({ ok: true, tweet: toTweetSummary(tweet) });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapTweetLookupError(error);
    }
    console.error("tweet lookup failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while checking that tweet. Try again.",
      500,
    );
  }
}
