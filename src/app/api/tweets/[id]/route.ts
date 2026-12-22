import { NextResponse } from "next/server";
import type { TweetLookupErrorKind } from "@/lib/tweet-lookup";
import { getTweetById, SocialDataError } from "@/lib/server/socialdata";
import type { SocialDataErrorKind } from "@/lib/server/socialdata";

/**
 * Confirm a tweet exists (plan step 3) before any search work starts.
 *
 * GET /api/tweets/<tweetId> -> { ok: true, tweet: TweetSummary }
 * Failures: { ok: false, kind, message } with a user-facing message.
 * All SocialData access goes through the server-only client in
 * src/lib/server/socialdata.ts; the API key never leaves the server.
 */
export const dynamic = "force-dynamic";

function errorResponse(kind: TweetLookupErrorKind, message: string, status: number) {
  return NextResponse.json({ ok: false, kind, message }, { status });
}

function mapSocialDataError(error: SocialDataError): Response {
  const byKind: Partial<
    Record<SocialDataErrorKind, { kind: TweetLookupErrorKind; message: string; status: number }>
  > = {
    invalid_id: {
      kind: "invalid_id",
      message: "That doesn't look like a valid tweet ID.",
      status: 400,
    },
    not_found: {
      kind: "not_found",
      message: "That tweet doesn't exist — it may have been deleted or the link is wrong.",
      status: 404,
    },
    forbidden: {
      kind: "forbidden",
      message: "That tweet is from a private or suspended account, so it can't be checked.",
      status: 403,
    },
    rate_limited: {
      kind: "rate_limited",
      message: "Too many lookups right now. Wait a moment and try again.",
      status: 429,
    },
    missing_api_key: {
      kind: "unavailable",
      message: "Tweet lookup isn't configured on the server yet.",
      status: 500,
    },
    insufficient_balance: {
      kind: "unavailable",
      message: "Tweet lookup is temporarily unavailable. Try again later.",
      status: 502,
    },
  };

  const mapped = byKind[error.kind];
  if (mapped) {
    return errorResponse(mapped.kind, mapped.message, mapped.status);
  }
  // validation / server / network / invalid_response / unknown: don't echo
  // upstream detail to the browser, but log it server-side for debugging.
  console.error(
    `tweet lookup failed (${error.kind}, HTTP ${error.status ?? "none"}): ${error.message}`,
  );
  return errorResponse(
    "unavailable",
    "Couldn't verify that tweet — the service is unavailable. Try again in a moment.",
    502,
  );
}

export async function GET(_request: Request, ctx: RouteContext<"/api/tweets/[id]">) {
  const { id } = await ctx.params;

  // The client already parsed the URL; re-validate the ID shape here so the
  // endpoint is safe to call directly.
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", "That doesn't look like a valid tweet ID.", 400);
  }

  try {
    const tweet = await getTweetById(id);
    // Extended entities carry every attached item; entities.media is the fallback.
    const mediaEntities = tweet.extended_entities?.media?.length
      ? tweet.extended_entities.media
      : (tweet.entities?.media ?? []);
    const media = mediaEntities.map((item) => {
      // For video/GIF, pick the highest-bitrate MP4 variant as the playable URL.
      const variants = (item.video_info?.variants ?? []).filter(
        (variant) => variant.content_type === "video/mp4" && variant.url,
      );
      const best = variants.reduce<(typeof variants)[number] | undefined>(
        (acc, variant) => (!acc || (variant.bitrate ?? 0) > (acc.bitrate ?? 0) ? variant : acc),
        undefined,
      );
      return {
        id_str: item.id_str,
        type: item.type,
        media_url_https: item.media_url_https,
        url: best?.url ?? item.media_url_https,
      };
    });
    return NextResponse.json({
      ok: true,
      tweet: {
        id_str: tweet.id_str,
        full_text: tweet.full_text,
        tweet_created_at: tweet.tweet_created_at,
        retweet_count: tweet.retweet_count,
        favorite_count: tweet.favorite_count,
        reply_count: tweet.reply_count,
        user: {
          id_str: tweet.user.id_str,
          name: tweet.user.name,
          screen_name: tweet.user.screen_name,
          profile_image_url_https: tweet.user.profile_image_url_https,
          followers_count: tweet.user.followers_count,
          friends_count: tweet.user.friends_count,
          statuses_count: tweet.user.statuses_count,
        },
        media,
        url: `https://x.com/${tweet.user.screen_name}/status/${tweet.id_str}`,
      },
    });
  } catch (error) {
    if (error instanceof SocialDataError) {
      return mapSocialDataError(error);
    }
    console.error("tweet lookup failed unexpectedly:", error);
    return errorResponse(
      "unknown",
      "Something went wrong while checking that tweet. Try again.",
      500,
    );
  }
}
