import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchProfileMediaForUser,
  fetchSampleCandidates,
  ProfileSamplingError,
  type SampledProfile,
  type SkippedProfile,
} from "@/lib/profile-media";

/**
 * Feed state for sampled profiles (plan steps 5–7): loads one batch at a
 * time. A batch first draws candidate summaries from
 * POST /api/tweets/[id]/sample (fast — no media fetched), then loads each
 * candidate's media via POST /api/users/[id]/media with a small worker
 * pool, appending each card as it resolves so the feed fills in
 * progressively instead of waiting for the slowest profile. Batches stop
 * at TARGET_BATCH_SIZE profiles with media; candidates that are private,
 * deleted, media-less, or failing are recorded as skipped and the pool
 * moves on. `loadMore()` (step 7) excludes every user already shown or
 * skipped, so cards never duplicate.
 */

export type ProfileFeedStatus = "loading" | "ready" | "error";

export interface ProfileFeed {
  profiles: SampledProfile[];
  skipped: SkippedProfile[];
  status: ProfileFeedStatus;
  error: ProfileSamplingError | null;
  poolTotal: number;
  /** Retweeters minus protected accounts — the drawable pool (0 until drawn). */
  eligibleTotal: number;
  /** Last batch stopped early (attempt cap or API limit). */
  truncated: boolean;
  /** False once the eligible pool is exhausted. */
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
  retry: () => void;
}

const TARGET_BATCH_SIZE = 8;
/** ~3x the target, so skips rarely starve a batch. */
const CANDIDATES_PER_BATCH = 24;
/** Media fetches in flight at once (the browser queues the rest anyway). */
const MEDIA_CONCURRENCY = 4;

export function useProfileFeed(tweetId: string): ProfileFeed {
  const [profiles, setProfiles] = useState<SampledProfile[]>([]);
  const [skipped, setSkipped] = useState<SkippedProfile[]>([]);
  const [status, setStatus] = useState<ProfileFeedStatus>("loading");
  const [error, setError] = useState<ProfileSamplingError | null>(null);
  const [poolTotal, setPoolTotal] = useState(0);
  const [eligibleTotal, setEligibleTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  // Users already shown or skipped — excluded from later batches (step 7).
  const seenIds = useRef<Set<string>>(new Set());
  // Latest-load-wins token: stale responses (e.g. the aborted first load
  // under StrictMode's double effect) are ignored instead of guarded
  // against, so a remount can never deadlock on an in-flight flag.
  const generation = useRef(0);

  const loadBatch = useCallback(
    async (mode: "initial" | "more", signal?: AbortSignal) => {
      const myGeneration = ++generation.current;
      setIsLoadingMore(true);
      const isCurrent = () => generation.current === myGeneration && !signal?.aborted;

      try {
        const draw = await fetchSampleCandidates(
          tweetId,
          { count: CANDIDATES_PER_BATCH, exclude: [...seenIds.current] },
          signal,
        );
        if (!isCurrent()) return;

        setPoolTotal(draw.poolTotal);
        if (typeof draw.eligibleTotal === "number") setEligibleTotal(draw.eligibleTotal);
        setError(null);
        setStatus("ready"); // candidates known; cards append below

        let successes = 0;
        let globalError: ProfileSamplingError | null = null;
        let nextIndex = 0;

        const worker = async () => {
          while (nextIndex < draw.candidates.length && successes < TARGET_BATCH_SIZE) {
            if (!isCurrent() || globalError) return;
            const candidate = draw.candidates[nextIndex++];

            try {
              const result = await fetchProfileMediaForUser(candidate, signal);
              if (!isCurrent()) return;
              if (result.status === "ok" && result.media.length > 0) {
                successes++;
                // Workers racing past the target overshoot by design; only
                // the first TARGET successes become cards. Overshoot stays
                // out of seenIds so the next batch can show it (it's
                // already cached server-side, so that fetch is cheap).
                if (successes > TARGET_BATCH_SIZE) continue;
                seenIds.current.add(candidate.id_str);
                setProfiles((prev) =>
                  prev.some((p) => p.user.id_str === candidate.id_str)
                    ? prev
                    : [
                        ...prev,
                        {
                          user: candidate,
                          media: result.media,
                          source: result.source,
                          fetchedAt: result.fetchedAt,
                        },
                      ],
                );
              } else {
                seenIds.current.add(candidate.id_str);
                setSkipped((prev) =>
                  prev.some((s) => s.user.id_str === candidate.id_str)
                    ? prev
                    : [
                        ...prev,
                        {
                          user: candidate,
                          reason:
                            result.status === "empty" ? "no_media" : (result.reason ?? "error"),
                        },
                      ],
                );
              }
            } catch (cause) {
              if (signal?.aborted || generation.current !== myGeneration) return;
              const samplingError =
                cause instanceof ProfileSamplingError
                  ? cause
                  : new ProfileSamplingError(
                      "unknown",
                      "Something went wrong while loading that profile's media.",
                      0,
                    );
              if (samplingError.kind === "rate_limited" || samplingError.kind === "unavailable") {
                // Global failure: stop drawing; surfaced below if the
                // batch (and feed) collected nothing.
                globalError = samplingError;
                return;
              }
              console.error(
                `profile feed: skipping @${candidate.screen_name} after failure:`,
                cause,
              );
              seenIds.current.add(candidate.id_str);
              setSkipped((prev) =>
                prev.some((s) => s.user.id_str === candidate.id_str)
                  ? prev
                  : [...prev, { user: candidate, reason: "error" as const }],
              );
            }
          }
        };

        await Promise.all(Array.from({ length: MEDIA_CONCURRENCY }, () => worker()));
        if (!isCurrent()) return;

        if (globalError && successes === 0 && mode === "initial") {
          // Nothing collected at all: surface the global failure.
          setError(globalError);
          setStatus("error");
          return;
        }

        setTruncated(Boolean(globalError));
        // Stop exactly when the eligible pool is exhausted: every eligible
        // retweeter is either shown (a profile) or skipped, i.e. in
        // seenIds. Candidates this batch drew but never processed (target
        // reached first, or a global error stopped the pool) are not in
        // seenIds, so they correctly keep `hasMore` true and can be drawn
        // again by the next batch. Fall back to the draw-size heuristic
        // when the server didn't report the eligible pool size.
        setHasMore(
          Boolean(globalError) ||
            (typeof draw.eligibleTotal === "number"
              ? seenIds.current.size < draw.eligibleTotal
              : successes >= TARGET_BATCH_SIZE || draw.candidates.length >= CANDIDATES_PER_BATCH),
        );
        if (globalError) setError(globalError);
      } catch (cause) {
        if (signal?.aborted || generation.current !== myGeneration) return;
        setError(
          cause instanceof ProfileSamplingError
            ? cause
            : new ProfileSamplingError(
                "unknown",
                "Something went wrong while sampling profiles. Try again.",
                0,
              ),
        );
        // A failed "load more" keeps the cards already on screen.
        setStatus((prev) => (mode === "more" && prev === "ready" ? "ready" : "error"));
      } finally {
        if (generation.current === myGeneration) {
          setIsLoadingMore(false);
        }
      }
    },
    [tweetId],
  );

  useEffect(() => {
    seenIds.current.clear();
    setProfiles([]);
    setSkipped([]);
    setError(null);
    setPoolTotal(0);
    setEligibleTotal(0);
    setTruncated(false);
    setHasMore(false);
    setStatus("loading");

    const controller = new AbortController();
    void loadBatch("initial", controller.signal);
    return () => controller.abort();
  }, [tweetId, loadBatch]);

  const loadMore = useCallback(() => {
    if (!hasMore || status !== "ready" || isLoadingMore) return;
    void loadBatch("more");
  }, [hasMore, status, isLoadingMore, loadBatch]);

  const retry = useCallback(() => {
    seenIds.current.clear();
    setProfiles([]);
    setSkipped([]);
    setError(null);
    setPoolTotal(0);
    setEligibleTotal(0);
    setHasMore(false);
    setStatus("loading");
    void loadBatch("initial");
  }, [loadBatch]);

  return {
    profiles,
    skipped,
    status,
    error,
    poolTotal,
    eligibleTotal,
    truncated,
    hasMore,
    isLoadingMore,
    loadMore,
    retry,
  };
}
