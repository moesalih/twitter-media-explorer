import { NextResponse } from "next/server";
import type { RetweeterSummary } from "@/lib/retweeters";
import { SocialDataError } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { fetchProfileMedia } from "@/lib/server/profile-sampling";
import { getStoredProfileMedia, storeProfileMedia } from "@/lib/server/profile-media-store";

/**
 * Per-profile media (plan step 5, split for progressive loading).
 *
 * POST /api/users/<userId>/media  { user: RetweeterSummary }
 *   -> { ok: true, user, status: "ok" | "empty" | "skipped", reason?,
 *        media: ProfileMediaItem[], source: "cache" | "api", fetchedAt }
 * Failures: { ok: false, kind, message }.
 *
 * The client draws candidates from /api/tweets/[id]/sample and calls
 * this once per candidate, rendering each card as its media resolves.
 * Results (including private/no-media outcomes) are served from /
 * written to the profile-media store, so a profile is fetched from
 * SocialData at most once per TTL. Global upstream failures (rate
 * limit, balance, config) are returned as errors so the client can
 * stop drawing more candidates; private/deleted/media-less profiles
 * come back as non-"ok" results for the client to skip and continue.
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

export async function POST(request: Request, ctx: RouteContext<"/api/users/[id]/media">) {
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
    const cached = await getStoredProfileMedia(id);
    if (cached) {
      return NextResponse.json({
        ok: true,
        user: cached.user,
        status: cached.status,
        reason: cached.reason,
        media: cached.media,
        source: "cache",
        fetchedAt: cached.fetchedAt,
      });
    }

    const entry = await fetchProfileMedia(user);
    await storeProfileMedia(entry);
    return NextResponse.json({
      ok: true,
      user: entry.user,
      status: entry.status,
      reason: entry.reason,
      media: entry.media,
      source: "api",
      fetchedAt: entry.fetchedAt,
    });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapSocialDataError(error, {
        label: "profile media fetch",
        forbiddenMessage: "That profile is private or suspended, so its media can't be loaded.",
        rateLimitedMessage: "Too many profile lookups right now. Wait a moment and try again.",
        unavailableMessage:
          "Couldn't load that profile's media — the service is unavailable. Try again in a moment.",
      });
    }
    console.error("profile media fetch failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while loading that profile's media. Try again.",
      500,
    );
  }
}
