import { NextResponse, type NextRequest } from "next/server";
import { SocialDataError } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { getOrFetchRetweeters } from "@/lib/server/retweeter-discovery";
import { clampCandidateCount, shuffleProfiles } from "@/lib/server/profile-sampling";

/**
 * Candidate sampling (plan step 5, split for progressive loading).
 *
 * GET /api/tweets/<tweetId>/sample?count=24&exclude=<userId>,<userId>
 *   -> { ok: true, tweetId, requested, poolTotal, candidates: RetweeterSummary[] }
 * Failures: { ok: false, kind, message } with a user-facing message.
 *
 * Returns ONLY the shuffled candidate summaries (protected and excluded
 * users filtered out) — no media is fetched here, so this responds as
 * soon as the stored retweeter list is available. The client then loads
 * each candidate's media separately via POST /api/users/[id]/media and
 * renders each card as it resolves; `exclude` lists user IDs never to
 * draw again (plan step 7).
 */
export const dynamic = "force-dynamic";

function samplingError(error: SocialDataError): Response {
  return mapSocialDataError(error, {
    label: "profile sampling",
    forbiddenMessage:
      "That tweet is from a private or suspended account, so sampled profiles can't be loaded.",
    rateLimitedMessage: "Too many profile lookups right now. Wait a moment and try again.",
    unavailableMessage:
      "Couldn't load sampled candidates — the service is unavailable. Try again in a moment.",
  });
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/tweets/[id]/sample">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  const countParam = request.nextUrl.searchParams.get("count");
  let requested = clampCandidateCount(undefined);
  if (countParam !== null) {
    const parsed = Number(countParam);
    if (!Number.isFinite(parsed)) {
      return errorResponse("invalid_id", "The count parameter must be a number.", 400);
    }
    requested = clampCandidateCount(parsed);
  }

  const excludeIds = new Set(
    (request.nextUrl.searchParams.get("exclude") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => /^\d+$/.test(value)),
  );

  try {
    const { list } = await getOrFetchRetweeters(id);
    const eligible = list.retweeters.filter(
      (user) => !user.protected && !excludeIds.has(user.id_str),
    );
    const candidates = shuffleProfiles(eligible).slice(0, requested);

    return NextResponse.json({
      ok: true,
      tweetId: id,
      requested,
      poolTotal: list.retweeters.length,
      candidates,
    });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return samplingError(error);
    }
    console.error("candidate sampling failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while sampling profiles. Try again.",
      500,
    );
  }
}
