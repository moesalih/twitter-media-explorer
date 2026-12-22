import { NextResponse, type NextRequest } from "next/server";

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
    upstream = await fetch(target, {
      headers: range ? { Range: range } : undefined,
      redirect: "follow",
    });
  } catch (error) {
    console.error("media proxy: upstream fetch failed:", error);
    return NextResponse.json({ ok: false, message: "Couldn't load that video." }, { status: 502 });
  }

  const headers = new Headers();
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  for (const name of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Tweet videos are immutable files; let browsers/CDN reuse them.
  headers.set("cache-control", "public, max-age=86400");

  return new Response(upstream.body, { status: upstream.status, headers });
}
