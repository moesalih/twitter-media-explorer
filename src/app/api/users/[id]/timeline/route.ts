import { NextResponse } from "next/server";
import type { RetweeterSummary } from "@/lib/retweeters";
import { SocialDataError } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import { fetchProfileTimelinePage } from "@/lib/server/profile-sampling";
import {
  getStoredProfileTimelinePage,
  storeProfileTimelinePage,
} from "@/lib/server/profile-media-store";

/**
 * One page of a profile's full media timeline (plan step 8, "View More").
 *
 * POST /api/users/<userId>/timeline  { user: RetweeterSummary, cursor?: string | null }
 *   -> { ok: true, user, status: "ok" | "skipped", reason?,
 *        media: ProfileMediaItem[], nextCursor: string | null,
 *        source: "cache" | "api", fetchedAt }
 * Failures: { ok: false, kind, message }.
 *
 * One SocialData page (~20 posts) per call, media in recency order;
 * the client pages with `nextCursor` until it is null. Each page is
 * cached (per user + cursor, same KV/TTL as the sampled media store),
 * so reopening "View More" within the TTL spends no API calls.
 * Private/deleted profiles come back as a "skipped" result, global
 * upstream failures as errors.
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

export async function POST(request: Request, ctx: RouteContext<"/api/users/[id]/timeline">) {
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
      "Request body must include the profile user summary for this ID.",
      400,
    );
  }
  const rawCursor =
    body !== null && typeof body === "object" && "cursor" in body
      ? (body as { cursor: unknown }).cursor
      : null;
  if (rawCursor !== null && rawCursor !== undefined && typeof rawCursor !== "string") {
    return errorResponse("invalid_id", "Timeline cursor must be a string.", 400);
  }
  const cursor = typeof rawCursor === "string" && rawCursor.length > 0 ? rawCursor : null;

  try {
    const cached = await getStoredProfileTimelinePage(id, cursor);
    if (cached) {
      return NextResponse.json({
        ok: true,
        user: cached.user,
        status: cached.status,
        reason: cached.reason,
        media: cached.media,
        nextCursor: cached.nextCursor,
        source: "cache",
        fetchedAt: cached.fetchedAt,
      });
    }

    const page = await fetchProfileTimelinePage(user, cursor);
    await storeProfileTimelinePage(page);
    return NextResponse.json({
      ok: true,
      user: page.user,
      status: page.status,
      reason: page.reason,
      media: page.media,
      nextCursor: page.nextCursor,
      source: "api",
      fetchedAt: page.fetchedAt,
    });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapSocialDataError(error, {
        label: "profile timeline fetch",
        forbiddenMessage: "That profile is private or suspended, so its timeline can't be loaded.",
        rateLimitedMessage: "Too many profile lookups right now. Wait a moment and try again.",
        unavailableMessage:
          "Couldn't load that profile's timeline — the service is unavailable. Try again in a moment.",
      });
    }
    console.error("profile timeline fetch failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while loading that profile's timeline. Try again.",
      500,
    );
  }
}
