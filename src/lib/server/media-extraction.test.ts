/**
 * Unit tests for profile media filtering (plan step 5 / step 12). Run with
 * `pnpm test` (Node's built-in test runner; no extra framework). The
 * helpers under test are pure — no API calls, no server-only imports.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SocialDataMediaEntity, SocialDataTweet } from "./socialdata.ts";
import {
  clampCandidateCount,
  DEFAULT_CANDIDATES,
  MAX_CANDIDATES,
  extractMediaItems,
  MAX_MEDIA_PER_PROFILE,
  originalTweetOf,
  shuffleProfiles,
} from "./media-extraction.ts";

function mediaEntity(overrides: Partial<SocialDataMediaEntity> = {}): SocialDataMediaEntity {
  return {
    id_str: "1",
    media_url_https: "https://pbs.twimg.com/media/1.jpg",
    type: "photo",
    ...overrides,
  };
}

function tweetWith(
  media: SocialDataMediaEntity[],
  overrides: Partial<SocialDataTweet> = {},
): SocialDataTweet {
  return {
    id_str: "100",
    full_text: "hello",
    tweet_created_at: "Tue Dec 22 2026 00:00:00 +0000 2026",
    favorite_count: 3,
    retweet_count: 2,
    reply_count: 1,
    user: { screen_name: "someuser" },
    entities: { media },
    ...overrides,
  } as SocialDataTweet;
}

const ids = (items: { id_str: string }[]) => items.map((item) => item.id_str);

describe("extractMediaItems", () => {
  test("videos come before photos, recency order kept within each group", () => {
    const tweets = [
      tweetWith([mediaEntity({ id_str: "p1", type: "photo" })], { id_str: "t1" }),
      tweetWith([mediaEntity({ id_str: "v1", type: "video" })], { id_str: "t2" }),
      tweetWith([mediaEntity({ id_str: "p2", type: "photo" })], { id_str: "t3" }),
      tweetWith([mediaEntity({ id_str: "g1", type: "animated_gif" })], { id_str: "t4" }),
    ];
    assert.deepEqual(ids(extractMediaItems(tweets)), ["v1", "g1", "p1", "p2"]);
  });

  test("preferVideos: false keeps recency order (full media timeline)", () => {
    const tweets = [
      tweetWith([mediaEntity({ id_str: "p1", type: "photo" })]),
      tweetWith([mediaEntity({ id_str: "v1", type: "video" })]),
    ];
    assert.deepEqual(ids(extractMediaItems(tweets, { preferVideos: false })), ["p1", "v1"]);
  });

  test("skips non-photo/video types, unavailable media, and missing IDs", () => {
    const tweets = [
      tweetWith([
        mediaEntity({ id_str: "p1", type: "photo" }),
        mediaEntity({ id_str: "x1", type: "something_else" }),
        mediaEntity({
          id_str: "gone",
          type: "photo",
          ext_media_availability: { status: "unavailable" },
        }),
        mediaEntity({ id_str: "", type: "photo" }),
      ]),
    ];
    assert.deepEqual(ids(extractMediaItems(tweets)), ["p1"]);
  });

  test("dedupes by media ID across tweets", () => {
    const shared = mediaEntity({ id_str: "dup", type: "photo" });
    const tweets = [tweetWith([shared]), tweetWith([shared, mediaEntity({ id_str: "new" })])];
    assert.deepEqual(ids(extractMediaItems(tweets)), ["dup", "new"]);
  });

  test("extended_entities wins when present; entities.media is the fallback", () => {
    const extended = tweetWith([mediaEntity({ id_str: "fallback" })], {
      extended_entities: { media: [mediaEntity({ id_str: "extended", type: "video" })] },
    });
    assert.deepEqual(ids(extractMediaItems([extended])), ["extended"]);

    const emptyExtended = tweetWith([mediaEntity({ id_str: "fallback" })], {
      extended_entities: { media: [] },
    });
    assert.deepEqual(ids(extractMediaItems([emptyExtended])), ["fallback"]);
  });

  test("picks the highest-bitrate MP4 variant; falls back to the poster URL", () => {
    const video = tweetWith([
      mediaEntity({
        id_str: "v1",
        type: "video",
        media_url_https: "https://pbs.twimg.com/media/poster.jpg",
        video_info: {
          variants: [
            { bitrate: 256000, content_type: "video/mp4", url: "https://video/low.mp4" },
            { bitrate: 2176000, content_type: "video/mp4", url: "https://video/high.mp4" },
            { bitrate: 9999999, content_type: "application/x-mpegURL", url: "https://v/hls" },
          ],
        },
      }),
    ]);
    const [item] = extractMediaItems([video]);
    assert.equal(item.url, "https://video/high.mp4");
    assert.equal(item.media_url_https, "https://pbs.twimg.com/media/poster.jpg");

    const noVariants = extractMediaItems([
      tweetWith([mediaEntity({ id_str: "v2", type: "video" })]),
    ]);
    assert.equal(noVariants[0].url, "https://pbs.twimg.com/media/1.jpg");
  });

  test("a retweet's media carries the ORIGINAL post's ID, URL, and metadata", () => {
    // Regression: searching retweeters from a media item that came from a
    // retweet used the retweet's ID, which has no retweeter list — the
    // search came back empty even though the preview showed the
    // original's retweet count. The item must point at the original.
    const original = tweetWith([mediaEntity({ id_str: "p1" })], {
      id_str: "100",
      full_text: "the original post",
      retweet_count: 42,
      favorite_count: 7,
      user: { screen_name: "author" },
    } as Partial<SocialDataTweet>);
    const retweet = tweetWith([], {
      id_str: "200",
      full_text: "RT @author: the original post",
      retweet_count: 0,
      user: { screen_name: "retweeter" },
      retweeted_status: original,
    } as Partial<SocialDataTweet>);

    const [item] = extractMediaItems([retweet]);
    assert.equal(item.tweet_id_str, "100");
    assert.equal(item.tweet_url, "https://x.com/author/status/100");
    assert.equal(item.full_text, "the original post");
    assert.equal(item.retweet_count, 42);
    assert.equal(item.favorite_count, 7);
  });

  test("media flattened onto the outer retweet still maps to the original post", () => {
    const original = tweetWith([], {
      id_str: "100",
      retweet_count: 42,
      user: { screen_name: "author" },
    } as Partial<SocialDataTweet>);
    const retweet = tweetWith([mediaEntity({ id_str: "flat" })], {
      id_str: "200",
      user: { screen_name: "retweeter" },
      retweeted_status: original,
    } as Partial<SocialDataTweet>);

    const [item] = extractMediaItems([retweet]);
    assert.equal(item.id_str, "flat");
    assert.equal(item.tweet_id_str, "100");
    assert.equal(item.retweet_count, 42);
  });

  test("carries tweet metadata and the canonical x.com URL onto each item", () => {
    const [item] = extractMediaItems([tweetWith([mediaEntity({ id_str: "p1" })])]);
    assert.equal(item.tweet_id_str, "100");
    assert.equal(item.tweet_url, "https://x.com/someuser/status/100");
    assert.equal(item.full_text, "hello");
    assert.equal(item.favorite_count, 3);
    assert.equal(item.retweet_count, 2);
    assert.equal(item.reply_count, 1);
  });

  test("caps at MAX_MEDIA_PER_PROFILE by default and honors a custom limit", () => {
    const tweets = [
      tweetWith(
        Array.from({ length: 12 }, (_, i) => mediaEntity({ id_str: `m${i}`, type: "photo" })),
      ),
    ];
    assert.equal(extractMediaItems(tweets).length, MAX_MEDIA_PER_PROFILE);
    assert.deepEqual(ids(extractMediaItems(tweets, { limit: 3 })), ["m0", "m1", "m2"]);
    assert.equal(extractMediaItems(tweets, { limit: Number.POSITIVE_INFINITY }).length, 12);
  });

  test("originalTweetOf unwraps nested retweets and stops at itself", () => {
    const original = tweetWith([], { id_str: "100" });
    const inner = tweetWith([], {
      id_str: "200",
      retweeted_status: original,
    } as Partial<SocialDataTweet>);
    const outer = tweetWith([], {
      id_str: "300",
      retweeted_status: inner,
    } as Partial<SocialDataTweet>);
    assert.equal(originalTweetOf(outer).id_str, "100");
    assert.equal(originalTweetOf(original).id_str, "100");
  });

  test("tweets without media yield no items", () => {
    assert.deepEqual(extractMediaItems([]), []);
    assert.deepEqual(extractMediaItems([tweetWith([])]), []);
  });
});

describe("shuffleProfiles / clampCandidateCount", () => {
  test("shuffle returns a permutation and does not mutate the input", () => {
    const input = ["a", "b", "c", "d"];
    // random() ≈ 1 makes every Fisher–Yates swap a self-swap: order kept.
    assert.deepEqual(
      shuffleProfiles(input, () => 0.999),
      ["a", "b", "c", "d"],
    );
    const shuffled = shuffleProfiles(input);
    assert.deepEqual([...shuffled].sort(), ["a", "b", "c", "d"]);
    assert.deepEqual(input, ["a", "b", "c", "d"]);
  });

  test("clampCandidateCount defaults, floors, and bounds the draw", () => {
    assert.equal(clampCandidateCount(undefined), DEFAULT_CANDIDATES);
    assert.equal(clampCandidateCount(Number.NaN), DEFAULT_CANDIDATES);
    assert.equal(clampCandidateCount(0), 1);
    assert.equal(clampCandidateCount(5.9), 5);
    assert.equal(clampCandidateCount(10_000), MAX_CANDIDATES);
  });
});
