/**
 * Retry policy for the /api/media video proxy (pure / injectable fetch so
 * this can be unit-tested with Node's test runner).
 *
 * Why retry at all: `video.twimg.com` is fronted by both Fastly and
 * Cloudflare (its CNAME flips between `dualstack.video.twitter.map.fastly.net`
 * and `video.twimg.com.cdn.cloudflare.net` depending on the resolver). When
 * a Worker subrequest resolves it to the Cloudflare side, the edge sometimes
 * fails to resolve the origin and returns — rather than throwing — an HTTP
 * 530 response whose body is `error code: 1016` (Origin DNS error). Observed
 * in prod: ~60% of subrequests to that hostname fail this way, intermittently
 * and independently per attempt, while direct browser/curl requests succeed.
 * A plain `await fetch()` names no exception to catch, so without a retry
 * keyed on the *status* the 1016 page was streamed straight to the <video>
 * element (and, worse, cache-tagged for a day).
 */

export const MAX_UPSTREAM_ATTEMPTS = 5;

/**
 * Statuses worth another attempt: the Cloudflare 530/1016 origin-DNS failure
 * and its 52x cousins, plus the usual transient 5xx/408/429 set. Everything
 * else (200/206 playback, 404 gone file, 403 rejected) is final.
 */
const RETRYABLE_STATUSES = new Set([
  408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530,
]);

export function isRetryableUpstreamStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

/** Small jitter-free backoff between attempts: 200ms, 400ms, 800ms, 1600ms. */
export function upstreamRetryDelayMs(attempt: number): number {
  return 200 * 2 ** Math.max(0, attempt);
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Fetch `url`, retrying transient upstream failures (thrown network errors
 * and retryable statuses) up to MAX_UPSTREAM_ATTEMPTS total attempts.
 *
 * Returns the last response even when its status is retryable and attempts
 * are exhausted — deciding how to present an exhausted failure is the
 * caller's job. Rethrows only when every attempt threw. A retryable
 * response's body is cancelled before the next attempt so its connection
 * is released instead of leaking until GC.
 */
export async function fetchWithRetry(
  fetcher: FetchLike,
  url: string | URL,
  init?: RequestInit,
  options: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  const sleep = options.sleep ?? defaultSleep;
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_UPSTREAM_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(upstreamRetryDelayMs(attempt - 1));
    try {
      const response = await fetcher(url, init);
      if (!isRetryableUpstreamStatus(response.status) || attempt === MAX_UPSTREAM_ATTEMPTS - 1) {
        return response;
      }
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      lastError = error;
      if (attempt === MAX_UPSTREAM_ATTEMPTS - 1) throw error;
    }
  }
  // Unreachable (the loop returns or throws on the last attempt), kept for TS.
  throw lastError;
}
