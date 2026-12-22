import { NextResponse } from "next/server";
import { getTweetById, SocialDataError } from "@/lib/server/socialdata";

/**
 * Step-1 smoke test (plan.md): fetch one known tweet by ID via the
 * server-only SocialData client. Local/development only — returns 404 in
 * production so this debugging endpoint never ships.
 *
 * Usage: GET /api/socialdata/test-tweet?id=1729591119699124560
 * (defaults to that tweet — the ID used in the SocialData docs examples)
 */
export const dynamic = "force-dynamic";

const DEFAULT_TWEET_ID = "1729591119699124560";

export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const id = new URL(request.url).searchParams.get("id") ?? DEFAULT_TWEET_ID;

  try {
    const tweet = await getTweetById(id);
    return NextResponse.json({
      ok: true,
      tweet: {
        id_str: tweet.id_str,
        full_text: tweet.full_text,
        tweet_created_at: tweet.tweet_created_at,
        retweet_count: tweet.retweet_count,
        favorite_count: tweet.favorite_count,
        user: {
          id_str: tweet.user.id_str,
          name: tweet.user.name,
          screen_name: tweet.user.screen_name,
          followers_count: tweet.user.followers_count,
        },
        media: (tweet.entities?.media ?? []).map((media) => ({
          id_str: media.id_str,
          type: media.type,
          media_url_https: media.media_url_https,
        })),
      },
    });
  } catch (error) {
    if (error instanceof SocialDataError) {
      const status =
        error.kind === "invalid_id"
          ? 400
          : error.kind === "missing_api_key"
            ? 500
            : (error.status ?? 502);
      return NextResponse.json({ ok: false, kind: error.kind, message: error.message }, { status });
    }
    return NextResponse.json(
      {
        ok: false,
        kind: "unknown",
        message: error instanceof Error ? error.message : "Unexpected error",
      },
      { status: 500 },
    );
  }
}
