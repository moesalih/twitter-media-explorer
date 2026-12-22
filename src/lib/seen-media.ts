/**
 * Shown-media deduplication for one search (plan step 10).
 *
 * The same media ID can surface under several sampled profiles — most
 * often when two retweeters recently posted/retweeted a tweet carrying
 * the same photo or video. To keep it from reappearing during a search,
 * every media ID actually displayed in the feed is remembered in
 * `localStorage`, and later profiles have those items filtered out.
 * Starting a new search (see TweetSearch.startSearch) clears the store,
 * so the next search can show the same media again.
 *
 * Storage is a single key holding a JSON array of media ID strings in
 * display order. It is capped (oldest IDs dropped first) so a long
 * scroll session can't grow it without bound or blow the localStorage
 * quota. Every access is guarded: in non-browser environments, with
 * unavailable/throwing storage (private mode, quota), or on a corrupt
 * stored value, the helpers degrade to an in-memory/empty set instead
 * of breaking the feed — deduplication is a nicety, never load-bearing.
 *
 * Client-safe: importable from any component, and the storage backend
 * is injectable so the logic is unit-testable without a browser.
 */

export const SEEN_MEDIA_STORAGE_KEY = "twitter-media-explorer:seen-media:v1";

/** Hard cap on remembered IDs; the oldest are pruned beyond this. */
export const MAX_SEEN_MEDIA_IDS = 5000;

/** The slice of the Web Storage API this module needs. */
export interface SeenMediaStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The browser's localStorage, or null when unavailable (server render,
 * denied access). Access itself can throw in some browsers, hence the
 * try/catch around the `window.localStorage` read.
 */
export function defaultSeenMediaStorage(): SeenMediaStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Explicit argument wins; `undefined` means "use the default storage". */
function resolveStorage(storage?: SeenMediaStorage | null): SeenMediaStorage | null {
  return storage === undefined ? defaultSeenMediaStorage() : storage;
}

function isMediaId(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

/** Drop the oldest IDs (Set iteration is insertion-ordered) beyond the cap. */
function trimToCap(ids: Set<string>): void {
  while (ids.size > MAX_SEEN_MEDIA_IDS) {
    const oldest = ids.values().next().value;
    if (oldest === undefined) break;
    ids.delete(oldest);
  }
}

/**
 * Load the remembered media IDs for the current search. A missing,
 * corrupt, or malformed stored value yields an empty set.
 */
export function loadSeenMediaIds(storage?: SeenMediaStorage | null): Set<string> {
  const resolved = resolveStorage(storage);
  if (!resolved) return new Set();

  let raw: string | null;
  try {
    raw = resolved.getItem(SEEN_MEDIA_STORAGE_KEY);
  } catch {
    return new Set();
  }
  if (!raw) return new Set();

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const ids = new Set<string>();
    for (const entry of parsed) {
      if (isMediaId(entry)) ids.add(entry);
    }
    trimToCap(ids);
    return ids;
  } catch {
    return new Set();
  }
}

/**
 * Persist the remembered IDs (oldest-first pruning applies to the set
 * itself). Storage failures are swallowed — the caller keeps working
 * with its in-memory set.
 */
export function saveSeenMediaIds(
  ids: ReadonlySet<string>,
  storage?: SeenMediaStorage | null,
): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  const trimmed = new Set(ids);
  trimToCap(trimmed);
  try {
    resolved.setItem(SEEN_MEDIA_STORAGE_KEY, JSON.stringify([...trimmed]));
  } catch {
    // Quota exceeded, private mode, … — dedup degrades gracefully.
  }
}

/** Clear the store. Called when a new search starts (plan step 10). */
export function resetSeenMediaIds(storage?: SeenMediaStorage | null): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  try {
    resolved.removeItem(SEEN_MEDIA_STORAGE_KEY);
  } catch {
    // Nothing sensible to do — loadSeenMediaIds will fail soft as well.
  }
}

/** Union `source` into `target` (returns the target for convenience). */
export function mergeSeenMediaIds(target: Set<string>, source: ReadonlySet<string>): Set<string> {
  for (const id of source) target.add(id);
  trimToCap(target);
  return target;
}

/**
 * Items of `media` whose IDs are not in `seen`, also dropping repeats
 * within the list itself. Pure: `seen` is not modified — call
 * `rememberSeenMediaIds` for the items that actually get displayed.
 */
export function filterUnseenMedia<T extends { id_str: string }>(
  media: readonly T[],
  seen: ReadonlySet<string>,
): T[] {
  const fresh: T[] = [];
  const inList = new Set<string>();
  for (const item of media) {
    if (!isMediaId(item.id_str) || seen.has(item.id_str) || inList.has(item.id_str)) continue;
    inList.add(item.id_str);
    fresh.push(item);
  }
  return fresh;
}

/**
 * Mark media IDs as shown: merge storage + `ids` into a set, persist
 * it, and return it. For callers (the View More timeline) that display
 * items without holding a long-lived in-memory set of their own.
 */
export function rememberSeenMediaIds(
  ids: Iterable<string>,
  storage?: SeenMediaStorage | null,
): Set<string> {
  const seen = loadSeenMediaIds(storage);
  for (const id of ids) {
    if (isMediaId(id)) seen.add(id);
  }
  trimToCap(seen);
  saveSeenMediaIds(seen, storage);
  return seen;
}
