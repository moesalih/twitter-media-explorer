import { NextResponse } from "next/server";
import type { RetweeterSummary } from "@/lib/retweeters";
import { getTweetRetweeters, SocialDataError, type SocialDataUser } from "@/lib/server/socialdata";
import { errorResponse, mapSocialDataError } from "@/lib/server/api-errors";
import {
  getStoredRetweeters,
  storeRetweeters,
  type StoredRetweeterList,
} from "@/lib/server/retweeter-store";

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
 * src/lib/server/retweeter-store.ts) so later sampling (step 5) never
 * re-pays for the same list. Repeat calls within the TTL are served from
 * the store with `source: "cache"`. An empty list is stored too, so a tweet
 * with no retweeters isn't re-fetched on every view.
 *
 * Pagination is capped (MAX_PAGES / MAX_RETWEETERS) to bound API spend on
 * viral tweets; when a cap stops the walk, `complete` is false. If a later
 * page fails after some pages succeeded, the partial list is stored and
 * returned with `complete: false` instead of discarding pages already paid
 * for. A failure on the first page is returned as an error.
 */
export const dynamic = "force-dynamic";

const MAX_PAGES = 25;
const MAX_RETWEETERS = 500;

function toRetweeterSummary(user: SocialDataUser): RetweeterSummary {
  return {
    id_str: user.id_str,
    name: user.name,
    screen_name: user.screen_name,
    profile_image_url_https: user.profile_image_url_https,
    followers_count: user.followers_count,
    friends_count: user.friends_count,
    statuses_count: user.statuses_count,
    protected: user.protected,
    verified: user.verified,
  };
}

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

async function fetchAllRetweeters(tweetId: string): Promise<StoredRetweeterList> {
  const retweeters: RetweeterSummary[] = [];
  const seenUserIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let complete = true;

  for (let page = 1; page <= MAX_PAGES; page++) {
    let result;
    try {
      result = await getTweetRetweeters(tweetId, { cursor });
    } catch (error) {
      if (retweeters.length === 0) {
        // Nothing fetched yet — surface the failure to the caller.
        throw error;
      }
      // Pages already fetched are paid for; keep them as a partial list.
      console.error(
        `retweeter discovery for ${tweetId}: page ${page} failed after ${retweeters.length} users, keeping partial list:`,
        error,
      );
      complete = false;
      break;
    }

    for (const user of result.users) {
      if (!seenUserIds.has(user.id_str)) {
        seenUserIds.add(user.id_str);
        retweeters.push(toRetweeterSummary(user));
      }
      if (retweeters.length >= MAX_RETWEETERS) break;
    }
    if (retweeters.length >= MAX_RETWEETERS) {
      complete = false;
      break;
    }

    if (!result.nextCursor) break; // API exhausted — list is complete.
    if (seenCursors.has(result.nextCursor)) {
      // Defensive: a looping cursor would otherwise burn API credits.
      console.error(`retweeter discovery for ${tweetId}: cursor loop detected, stopping`);
      complete = false;
      break;
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
    if (page === MAX_PAGES) complete = false; // hit the page cap with more to come
  }

  return {
    tweetId,
    fetchedAt: new Date().toISOString(),
    complete,
    retweeters,
  };
}

export async function GET(_request: Request, ctx: RouteContext<"/api/tweets/[id]/retweeters">) {
  const { id } = await ctx.params;

  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  const stored = await getStoredRetweeters(id);
  if (stored) {
    return listResponse(stored, "cache");
  }

  try {
    const list = await fetchAllRetweeters(id);
    await storeRetweeters(list);
    return listResponse(list, "api");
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
