/**
 * Unit tests for latest-original-post selection. Run with `pnpm test`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findLatestOriginalTweet } from "./latest-original-tweet.ts";

describe("findLatestOriginalTweet", () => {
  test("skips leading retweets and returns the newest original post", () => {
    const tweets = [
      { id_str: "3", retweeted_status: { id_str: "30" } },
      { id_str: "2", retweeted_status: { id_str: "20" } },
      { id_str: "1", retweeted_status: null },
    ];
    assert.equal(findLatestOriginalTweet(tweets)?.id_str, "1");
  });

  test("returns undefined when the page is only retweets", () => {
    const tweets = [
      { id_str: "2", retweeted_status: { id_str: "20" } },
      { id_str: "1", retweeted_status: { id_str: "10" } },
    ];
    assert.equal(findLatestOriginalTweet(tweets), undefined);
  });

  test("returns the first tweet when it is already original", () => {
    const tweets = [
      { id_str: "2", retweeted_status: null },
      { id_str: "1", retweeted_status: { id_str: "10" } },
    ];
    assert.equal(findLatestOriginalTweet(tweets)?.id_str, "2");
  });
});
