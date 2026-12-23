import "server-only";

import type { RetweeterSummary } from "@/lib/retweeters";
import { originalTweetOf } from "@/lib/server/media-extraction";
import { getTweetById, getTweetRetweeters, type SocialDataUser } from "@/lib/server/socialdata";
import {
  getStoredRetweeters,
  storeRetweeters,
  type StoredRetweeterList,
} from "@/lib/server/retweeter-store";

/**
 * Shared retweeter discovery (plan step 4) used by both the retweeters
 * route and the profile-sampling route (step 5): serve the stored list
 * from the backend store when present, otherwise fetch it page-by-page
 * from SocialData, dedupe, and store it (Cloudflare KV, 24h TTL — see
 * retweeter-store.ts) so later calls never re-pay for the same list.
 *
 * Pagination is capped (MAX_PAGES / MAX_RETWEETERS) to bound API spend on
 * viral tweets; when a cap stops the walk, `complete` is false. If a later
 * page fails after some pages succeeded, the partial list is stored and
 * returned with `complete: false` instead of discarding pages already paid
 * for. A failure on the first page is thrown to the caller.
 */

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

export interface RetweeterDiscoveryResult {
  list: StoredRetweeterList;
  /** "cache" when served from the backend store, "api" when freshly fetched. */
  source: "cache" | "api";
}

/**
 * Resolve a tweet ID to the original post's ID when it is a retweet.
 * A retweet ID has no retweeters of its own (querying it returns an empty
 * list even though the original shows a retweet count), so discovery must
 * run against the original. On any lookup failure, fall back to the ID as
 * given and let the retweeter fetch surface the real error.
 */
async function resolveOriginalTweetId(tweetId: string): Promise<string> {
  try {
    const tweet = await getTweetById(tweetId);
    const originalId = originalTweetOf(tweet).id_str;
    return /^\d+$/.test(originalId) ? originalId : tweetId;
  } catch (error) {
    console.error(
      `retweeter discovery for ${tweetId}: could not resolve original post, using ID as given:`,
      error,
    );
    return tweetId;
  }
}

/**
 * The retweeter list for a tweet: from the store when available, freshly
 * fetched (and stored) otherwise. Throws SocialDataError when a first-page
 * fetch fails and nothing is stored.
 *
 * Retweet IDs are resolved to the original post (see above) — this covers
 * media items cached before extraction learned to carry the original ID,
 * and direct API callers. Resolution only runs on a cache miss or an empty
 * cached list (the symptom of the old retweet bug), so repeat sampling
 * against a stored list stays free of extra API calls.
 */
export async function getOrFetchRetweeters(tweetId: string): Promise<RetweeterDiscoveryResult> {
  const stored = await getStoredRetweeters(tweetId);
  if (stored && stored.retweeters.length > 0) {
    return { list: stored, source: "cache" };
  }

  const originalId = await resolveOriginalTweetId(tweetId);
  if (originalId !== tweetId) {
    const originalStored = await getStoredRetweeters(originalId);
    if (originalStored) {
      return { list: originalStored, source: "cache" };
    }
    const list = await fetchAllRetweeters(originalId);
    await storeRetweeters(list);
    return { list, source: "api" };
  }

  if (stored) {
    return { list: stored, source: "cache" };
  }
  const list = await fetchAllRetweeters(tweetId);
  await storeRetweeters(list);
  return { list, source: "api" };
}
