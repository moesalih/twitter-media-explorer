import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { ProfileMediaItem, SkippedProfileReason } from "@/lib/profile-media";
import type { RetweeterSummary } from "@/lib/retweeters";

/**
 * Backend cache for sampled profiles' media (plan step 5), so the same
 * profile is not fetched from SocialData again within the TTL.
 *
 * Uses the same Cloudflare KV namespace as the retweeter store
 * (`RETWEETERS_KV`, see wrangler.jsonc) under a distinct key prefix —
 * no new binding needed. Entries expire after 24h, matching the retweeter
 * lists they were sampled from. When no KV binding is available (e.g. a
 * plain `next dev` without the Cloudflare platform), an in-process Map
 * with the same TTL is used; KV failures fall back to the Map for that
 * operation rather than failing the request, since media can always be
 * re-fetched from SocialData.
 *
 * Negative results are cached too: a profile with no media, or a private /
 * deleted account, is stored with its skip reason so later batches don't
 * pay again to rediscover that.
 */

export interface StoredProfileMedia {
  userId: string;
  /** ISO timestamp of the SocialData fetch that produced this entry. */
  fetchedAt: string;
  /**
   * "ok" — media found. "empty" — fetched fine but no image/video media in
   * the recent tweets scanned. "skipped" — private/suspended/deleted (or a
   * failed fetch); `reason` says why.
   */
  status: "ok" | "empty" | "skipped";
  reason?: SkippedProfileReason;
  user: RetweeterSummary;
  /** Up to 9 items, videos first; empty unless status is "ok". */
  media: ProfileMediaItem[];
}

const STORE_VERSION = 1;
export const PROFILE_MEDIA_TTL_SECONDS = 24 * 60 * 60;

function storageKey(userId: string): string {
  return `profile-media:v${STORE_VERSION}:${userId}`;
}

// ---------------------------------------------------------------------------
// In-memory fallback (no KV binding, or a KV read/write failed)
// ---------------------------------------------------------------------------

interface MemoryEntry {
  entry: StoredProfileMedia | StoredProfileTimelinePage;
  expiresAt: number;
}

const memoryStore = new Map<string, MemoryEntry>();

function memoryGet(key: string): StoredProfileMedia | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memoryStore.delete(key);
    return null;
  }
  return entry.entry as StoredProfileMedia;
}

function memorySet(key: string, entry: StoredProfileMedia | StoredProfileTimelinePage): void {
  memoryStore.set(key, { entry, expiresAt: Date.now() + PROFILE_MEDIA_TTL_SECONDS * 1000 });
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

function isProfileMediaItem(value: unknown): value is ProfileMediaItem {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id_str === "string" &&
    typeof candidate.tweet_id_str === "string" &&
    typeof candidate.type === "string" &&
    typeof candidate.media_url_https === "string" &&
    typeof candidate.url === "string" &&
    typeof candidate.full_text === "string" &&
    typeof candidate.tweet_created_at === "string" &&
    typeof candidate.favorite_count === "number" &&
    typeof candidate.retweet_count === "number" &&
    typeof candidate.reply_count === "number" &&
    typeof candidate.tweet_url === "string"
  );
}

function isStoredProfileMedia(value: unknown, userId: string): value is StoredProfileMedia {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.userId === userId &&
    typeof candidate.fetchedAt === "string" &&
    (candidate.status === "ok" || candidate.status === "empty" || candidate.status === "skipped") &&
    (candidate.reason === undefined ||
      candidate.reason === "private" ||
      candidate.reason === "not_found" ||
      candidate.reason === "no_media" ||
      candidate.reason === "error") &&
    isRetweeterSummary(candidate.user) &&
    candidate.user.id_str === userId &&
    Array.isArray(candidate.media) &&
    candidate.media.every(isProfileMediaItem)
  );
}

/** The cached profile-media entry for a user, or null on a miss/expired/corrupt entry. */
export async function getStoredProfileMedia(userId: string): Promise<StoredProfileMedia | null> {
  const key = storageKey(userId);
  const kv = await getKv();

  if (!kv) {
    return memoryGet(key);
  }

  let raw: string | null;
  try {
    raw = await kv.get(key);
  } catch (error) {
    console.error(
      `profile media store: KV read failed for ${userId}, using memory fallback:`,
      error,
    );
    return memoryGet(key);
  }
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (isStoredProfileMedia(parsed, userId)) {
      return parsed;
    }
    console.error(`profile media store: ignoring corrupt entry for user ${userId}`);
    return null;
  } catch {
    console.error(`profile media store: ignoring non-JSON entry for user ${userId}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Full media timeline pages (plan step 8, "View More")
// ---------------------------------------------------------------------------

export interface StoredProfileTimelinePage {
  userId: string;
  /** Cursor this page was fetched with (null = first page). */
  cursor: string | null;
  fetchedAt: string;
  status: "ok" | "skipped";
  reason?: SkippedProfileReason;
  user: RetweeterSummary;
  media: ProfileMediaItem[];
  nextCursor: string | null;
}

const TIMELINE_STORE_VERSION = 1;

/** Short digest of a cursor so timeline page keys stay bounded/safe for KV. */
function cursorDigest(cursor: string | null): string {
  const value = cursor ?? "";
  // FNV-1a (32-bit) — a cache-key digest, not a security hash.
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${value.length}:${(hash >>> 0).toString(16)}`;
}

function timelineStorageKey(userId: string, cursor: string | null): string {
  return `profile-timeline:v${TIMELINE_STORE_VERSION}:${userId}:${cursorDigest(cursor)}`;
}

function isStoredTimelinePage(
  value: unknown,
  userId: string,
  cursor: string | null,
): value is StoredProfileTimelinePage {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.userId === userId &&
    candidate.cursor === cursor &&
    typeof candidate.fetchedAt === "string" &&
    (candidate.status === "ok" || candidate.status === "skipped") &&
    (candidate.reason === undefined ||
      candidate.reason === "private" ||
      candidate.reason === "not_found" ||
      candidate.reason === "no_media" ||
      candidate.reason === "error") &&
    isRetweeterSummary(candidate.user) &&
    candidate.user.id_str === userId &&
    Array.isArray(candidate.media) &&
    candidate.media.every(isProfileMediaItem) &&
    (candidate.nextCursor === null || typeof candidate.nextCursor === "string")
  );
}

/** The cached timeline page for (user, cursor), or null on a miss/corrupt entry. */
export async function getStoredProfileTimelinePage(
  userId: string,
  cursor: string | null,
): Promise<StoredProfileTimelinePage | null> {
  const key = timelineStorageKey(userId, cursor);
  const kv = await getKv();

  if (!kv) {
    const entry: unknown = memoryGet(key);
    return entry && isStoredTimelinePage(entry, userId, cursor) ? entry : null;
  }

  let raw: string | null;
  try {
    raw = await kv.get(key);
  } catch (error) {
    console.error(
      `profile timeline store: KV read failed for ${userId}, using memory fallback:`,
      error,
    );
    const entry: unknown = memoryGet(key);
    return entry && isStoredTimelinePage(entry, userId, cursor) ? entry : null;
  }
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (isStoredTimelinePage(parsed, userId, cursor)) {
      return parsed;
    }
    console.error(`profile timeline store: ignoring corrupt entry for user ${userId}`);
    return null;
  } catch {
    console.error(`profile timeline store: ignoring non-JSON entry for user ${userId}`);
    return null;
  }
}

/** Persist one timeline page (including skipped results). */
export async function storeProfileTimelinePage(entry: StoredProfileTimelinePage): Promise<void> {
  const key = timelineStorageKey(entry.userId, entry.cursor);
  const kv = await getKv();

  if (!kv) {
    memorySet(key, entry);
    return;
  }

  try {
    await kv.put(key, JSON.stringify(entry), {
      expirationTtl: PROFILE_MEDIA_TTL_SECONDS,
    });
  } catch (error) {
    console.error(
      `profile timeline store: KV write failed for ${entry.userId}, using memory fallback:`,
      error,
    );
    memorySet(key, entry);
  }
}

/** Persist a profile-media entry (including empty/skipped results). */
export async function storeProfileMedia(entry: StoredProfileMedia): Promise<void> {
  const key = storageKey(entry.userId);
  const kv = await getKv();

  if (!kv) {
    memorySet(key, entry);
    return;
  }

  try {
    await kv.put(key, JSON.stringify(entry), {
      expirationTtl: PROFILE_MEDIA_TTL_SECONDS,
    });
  } catch (error) {
    console.error(
      `profile media store: KV write failed for ${entry.userId}, using memory fallback:`,
      error,
    );
    memorySet(key, entry);
  }
}
