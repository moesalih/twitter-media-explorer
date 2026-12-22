import { NextResponse } from "next/server";
import { SocialDataError } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { getOrFetchRetweeters } from "@/lib/server/retweeter-discovery";
import type { StoredRetweeterList } from "@/lib/server/retweeter-store";

/**
 * Retweet discovery (plan step 4).
 *
 * GET /api/tweets/<tweetId>/retweeters
 *   -> { ok: true, tweetId, source: "cache" | "api", complete, fetchedAt,
 *        total, retweeters: RetweeterSummary[] }
 * Failures: { ok: false, kind, message } with a user-facing message.
 *
 * The full retweeter list is fetched page-by-page from SocialData, deduped,
 * and stored on the backend (Cloudflare KV, 24h TTL — see
 * src/lib/server/retweeter-store.ts) via the shared discovery helper in
 * src/lib/server/retweeter-discovery.ts, so profile sampling (step 5)
 * reads the same stored list instead of re-paying for it.
 */
export const dynamic = "force-dynamic";

function listResponse(list: StoredRetweeterList, source: "cache" | "api") {
  return NextResponse.json({
    ok: true,
    tweetId: list.tweetId,
    source,
    complete: list.complete,
    fetchedAt: list.fetchedAt,
    total: list.retweeters.length,
    retweeters: list.retweeters,
  });
}

export async function GET(_request: Request, ctx: RouteContext<"/api/tweets/[id]/retweeters">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  try {
    const { list, source } = await getOrFetchRetweeters(id);
    return listResponse(list, source);
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapSocialDataError(error, {
        label: "retweeter discovery",
        forbiddenMessage:
          "That tweet is from a private or suspended account, so its retweeters can't be loaded.",
        rateLimitedMessage: "Too many lookups right now. Wait a moment and try again.",
        unavailableMessage:
          "Couldn't load that tweet's retweeters — the service is unavailable. Try again in a moment.",
      });
    }
    console.error("retweeter discovery failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while loading retweeters. Try again.",
      500,
    );
  }
}
