import { NextResponse, type NextRequest } from "next/server";
import { SocialDataError } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { getOrFetchRetweeters } from "@/lib/server/retweeter-discovery";
import { clampCandidateCount, shuffleProfiles } from "@/lib/server/profile-sampling";

/**
 * Candidate sampling (plan step 5, split for progressive loading).
 *
 * GET  /api/tweets/<tweetId>/sample?count=24&exclude=<userId>,<userId>
 * POST /api/tweets/<tweetId>/sample  { count?, exclude?: string[] }
 *   -> { ok: true, tweetId, requested, poolTotal, eligibleTotal,
 *        candidates: RetweeterSummary[] }
 * Failures: { ok: false, kind, message } with a user-facing message.
 *
 * Returns ONLY the shuffled candidate summaries (protected and excluded
 * users filtered out) — no media is fetched here, so this responds as
 * soon as the stored retweeter list is available. The client then loads
 * each candidate's media separately via POST /api/users/[id]/media and
 * renders each card as it resolves; `exclude` lists user IDs never to
 * draw again (plan step 7 infinite scroll).
 *
 * The POST form exists because `exclude` grows by one ID per profile
 * shown or skipped: as a GET query string it eventually exceeds URL
 * length limits on long feeds. GET is kept for compatibility.
 *
 * `eligibleTotal` is the pool size with protected accounts removed (the
 * set candidates are drawn from). Once the client has seen that many
 * users (shown + skipped) the pool is exhausted and scrolling stops —
 * the client compares it against its seen set instead of guessing from
 * how many candidates a draw happened to return.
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

interface SampleRequest {
  requested: number;
  excludeIds: Set<string>;
}

function parseCountParam(raw: string | null): SampleRequest["requested"] | Response {
  if (raw === null) return clampCandidateCount(undefined);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return errorResponse("invalid_id", "The count parameter must be a number.", 400);
  }
  return clampCandidateCount(parsed);
}

function parseExcludeList(values: Iterable<unknown>): Set<string> {
  const ids = new Set<string>();
  for (const value of values) {
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      ids.add(value.trim());
    }
  }
  return ids;
}

async function sampleCandidates(
  id: string,
  { requested, excludeIds }: SampleRequest,
): Promise<Response> {
  try {
    const { list } = await getOrFetchRetweeters(id);
    const eligibleTotal = list.retweeters.filter((user) => !user.protected).length;
    const eligible = list.retweeters.filter(
      (user) => !user.protected && !excludeIds.has(user.id_str),
    );
    const candidates = shuffleProfiles(eligible).slice(0, requested);

    return NextResponse.json({
      ok: true,
      // The canonical (original) post the list actually came from: a
      // retweet ID resolves to its original in getOrFetchRetweeters.
      tweetId: list.tweetId,
      requested,
      poolTotal: list.retweeters.length,
      eligibleTotal,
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

export async function GET(request: NextRequest, ctx: RouteContext<"/api/tweets/[id]/sample">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  const requested = parseCountParam(request.nextUrl.searchParams.get("count"));
  if (requested instanceof Response) return requested;

  const excludeIds = parseExcludeList(
    (request.nextUrl.searchParams.get("exclude") ?? "").split(","),
  );

  return sampleCandidates(id, { requested, excludeIds });
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/tweets/[id]/sample">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  const body: unknown = await request.json().catch(() => null);
  const fields = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};

  let requested = clampCandidateCount(undefined);
  if (fields.count !== undefined) {
    if (typeof fields.count !== "number" || !Number.isFinite(fields.count)) {
      return errorResponse("invalid_id", "The count field must be a number.", 400);
    }
    requested = clampCandidateCount(fields.count);
  }

  const excludeIds = parseExcludeList(Array.isArray(fields.exclude) ? fields.exclude : []);

  return sampleCandidates(id, { requested, excludeIds });
}
