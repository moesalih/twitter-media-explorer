import { NextResponse, type NextRequest } from "next/server";
import { fetchWithRetry, isRetryableUpstreamStatus } from "@/lib/server/media-proxy";

/**
 * Same-origin video proxy for twimg MP4s.
 *
 * Browsers can't reliably play video.twimg.com files cross-origin:
 * Chromium media requests still carry a Referer the CDN rejects with 403
 * (verified: `Referer: http://localhost:3000/` → 403, no Referer → 206)
 * even with `referrerPolicy="no-referrer"` on the <video> element. The
 * server fetch below sends no Referer, so the CDN serves the file, and
 * the response is streamed back same-origin where playback works.
 *
 * Only `https://video.twimg.com/` URLs are proxied — this is not a
 * general-purpose fetcher. Client `Range` requests are forwarded so
 * seeking/preload behave as they would upstream.
 *
 * Transient upstream failures are retried (see lib/server/media-proxy) and
 * successful upstream files are colo-cached: the CDN hostname flips between
 * Fastly and Cloudflare fronting, and the Cloudflare-side resolution
 * intermittently fails from Workers with a *returned* HTTP 530
 * `error code: 1016` (Origin DNS error) rather than a thrown error — ~60% of
 * subrequests in prod, in time-clustered windows per colo. Pass-through of
 * that page (cache-tagged for a day, no less) is what made some videos
 * refuse to autoplay and show "error code: 1016" when the proxy URL was
 * opened directly. Caching the upstream file at the colo means one good
 * resolution serves later requests without re-resolving; retries cover the
 * gaps, and an exhausted retryable failure becomes our own uncached 502.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");
  if (!rawUrl) {
    return NextResponse.json({ ok: false, message: "Missing url parameter." }, { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid url parameter." }, { status: 400 });
  }
  if (target.protocol !== "https:" || target.hostname !== "video.twimg.com") {
    return NextResponse.json(
      { ok: false, message: "Only video.twimg.com URLs can be proxied." },
      { status: 400 },
    );
  }

  const range = request.headers.get("range");
  let upstream: Response;
  try {
    upstream = await fetchWithRetry(fetch, target, {
      headers: range ? { Range: range } : undefined,
      redirect: "follow",
      // Let the colo cache the (immutable) upstream file: one successful
      // resolution then serves later subrequests from cache instead of
      // re-resolving video.twimg.com through the flaky CNAME flip.
      cf: { cacheEverything: true, cacheTtl: 86400 },
    } as RequestInit);
  } catch (error) {
    console.error("media proxy: upstream fetch failed:", error);
    return NextResponse.json(
      { ok: false, message: "Couldn't load that video." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }

  // Attempts exhausted on a transient failure (e.g. Cloudflare's 530/1016
  // page): don't stream that text page to the <video> element as if it were
  // the MP4 — and never cache it, or one bad resolution poisons the video
  // for a day. A clean 502 lets the element surface its error state while
  // the next play/visit retries upstream fresh.
  if (isRetryableUpstreamStatus(upstream.status)) {
    console.error(`media proxy: upstream still failing after retries: HTTP ${upstream.status}`);
    await upstream.body?.cancel().catch(() => {});
    return NextResponse.json(
      { ok: false, message: "Couldn't load that video." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }

  const headers = new Headers();
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  for (const name of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Tweet videos are immutable files; let browsers/CDN reuse a *successful*
  // response. Failures (404 etc.) stay uncached so a transient miss cannot
  // stick to a still-playable video.
  headers.set(
    "cache-control",
    upstream.status === 200 || upstream.status === 206 ? "public, max-age=86400" : "no-store",
  );

  return new Response(upstream.body, { status: upstream.status, headers });
}
