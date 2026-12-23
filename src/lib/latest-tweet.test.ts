/**
 * Unit tests for latest-post selection. Run with `pnpm test`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findLatestTweet } from "./latest-tweet.ts";

describe("findLatestTweet", () => {
  test("returns a leading retweet as-is (downstream unwraps it to the original)", () => {
    const tweets = [
      { id_str: "3", retweeted_status: { id_str: "30" } },
      { id_str: "2", retweeted_status: null },
      { id_str: "1", retweeted_status: null },
    ];
    assert.equal(findLatestTweet(tweets)?.id_str, "3");
  });

  test("returns the first tweet when it is already original", () => {
    const tweets = [
      { id_str: "2", retweeted_status: null },
      { id_str: "1", retweeted_status: { id_str: "10" } },
    ];
    assert.equal(findLatestTweet(tweets)?.id_str, "2");
  });

  test("returns undefined for an empty page", () => {
    assert.equal(findLatestTweet([]), undefined);
  });
});
