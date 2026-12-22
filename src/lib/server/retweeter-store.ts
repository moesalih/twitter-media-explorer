import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { RetweeterSummary } from "@/lib/retweeters";

/**
 * Temporary backend storage for retweeter lists (plan step 4), so profile
 * sampling (step 5) reads from the store instead of re-calling SocialData.
 *
 * On Cloudflare the list lives in the `RETWEETERS_KV` KV binding (see
 * wrangler.jsonc; `remote: true`, so local dev uses the real namespace too)
 * with a 24h TTL — long enough for a browsing session,
 * short enough that lists don't go stale forever. When no KV binding is
 * available (e.g. a plain `next dev` without the Cloudflare platform), an
 * in-process Map with the same TTL is used as a fallback; it only survives
 * for the life of one dev server, which is all local development needs.
 * KV failures fall back to the Map for that operation rather than failing
 * the request — the list can always be re-fetched from SocialData.
 */

export interface StoredRetweeterList {
  tweetId: string;
  /** ISO timestamp of the SocialData fetch that produced this list. */
  fetchedAt: string;
  /** False when pagination was capped/stopped early — the list may be partial. */
  complete: boolean;
  retweeters: RetweeterSummary[];
}

const STORE_VERSION = 1;
export const RETWEETER_LIST_TTL_SECONDS = 24 * 60 * 60;

function storageKey(tweetId: string): string {
  return `retweeters:v${STORE_VERSION}:${tweetId}`;
}

// ---------------------------------------------------------------------------
// In-memory fallback (no KV binding, or a KV read/write failed)
// ---------------------------------------------------------------------------

interface MemoryEntry {
  list: StoredRetweeterList;
  expiresAt: number;
}

const memoryStore = new Map<string, MemoryEntry>();

function memoryGet(key: string): StoredRetweeterList | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memoryStore.delete(key);
    return null;
  }
  return entry.list;
}

function memorySet(key: string, list: StoredRetweeterList): void {
  memoryStore.set(key, { list, expiresAt: Date.now() + RETWEETER_LIST_TTL_SECONDS * 1000 });
}

// ---------------------------------------------------------------------------
// KV access
// ---------------------------------------------------------------------------

async function getKv(): Promise<KVNamespace | undefined> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env.RETWEETERS_KV;
  } catch {
    // No Cloudflare platform in this process (plain `next dev` without the
    // OpenNext dev integration, a build-time probe, tests, …).
    return undefined;
  }
}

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

function isStoredRetweeterList(value: unknown, tweetId: string): value is StoredRetweeterList {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.tweetId === tweetId &&
    typeof candidate.fetchedAt === "string" &&
    typeof candidate.complete === "boolean" &&
    Array.isArray(candidate.retweeters) &&
    candidate.retweeters.every(isRetweeterSummary)
  );
}

/** The stored retweeter list for a tweet, or null on a miss/expired/corrupt entry. */
export async function getStoredRetweeters(tweetId: string): Promise<StoredRetweeterList | null> {
  const key = storageKey(tweetId);
  const kv = await getKv();

  if (!kv) {
    return memoryGet(key);
  }

  let raw: string | null;
  try {
    raw = await kv.get(key);
  } catch (error) {
    console.error(`retweeter store: KV read failed for ${tweetId}, using memory fallback:`, error);
    return memoryGet(key);
  }
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (isStoredRetweeterList(parsed, tweetId)) {
      return parsed;
    }
    console.error(`retweeter store: ignoring corrupt entry for tweet ${tweetId}`);
    return null;
  } catch {
    console.error(`retweeter store: ignoring non-JSON entry for tweet ${tweetId}`);
    return null;
  }
}

/** Persist a retweeter list (even an empty one, so zero-retweet tweets aren't re-fetched). */
export async function storeRetweeters(list: StoredRetweeterList): Promise<void> {
  const key = storageKey(list.tweetId);
  const kv = await getKv();

  if (!kv) {
    memorySet(key, list);
    return;
  }

  try {
    await kv.put(key, JSON.stringify(list), {
      expirationTtl: RETWEETER_LIST_TTL_SECONDS,
    });
  } catch (error) {
    console.error(
      `retweeter store: KV write failed for ${list.tweetId}, using memory fallback:`,
      error,
    );
    memorySet(key, list);
  }
}
