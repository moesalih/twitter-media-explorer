/**
 * Unit tests for tweet URL parsing (plan step 3 / step 12). Run with
 * `pnpm test` (Node's built-in test runner; no extra framework).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { INVALID_TWEET_URL_MESSAGE, parseTweetUrl } from "./tweet-url.ts";

describe("parseTweetUrl — valid post URLs", () => {
  test("parses an x.com status URL", () => {
    assert.deepEqual(parseTweetUrl("https://x.com/elonmusk/status/1729591119699124560"), {
      ok: true,
      tweetId: "1729591119699124560",
      username: "elonmusk",
      canonicalUrl: "https://x.com/elonmusk/status/1729591119699124560",
    });
  });

  test("parses twitter.com and www/mobile hosts, canonicalizing to x.com", () => {
    for (const url of [
      "https://twitter.com/someuser/status/12345",
      "https://www.twitter.com/someuser/status/12345",
      "https://www.x.com/someuser/status/12345",
      "https://mobile.x.com/someuser/status/12345",
      "http://x.com/someuser/status/12345",
    ]) {
      assert.deepEqual(parseTweetUrl(url), {
        ok: true,
        tweetId: "12345",
        username: "someuser",
        canonicalUrl: "https://x.com/someuser/status/12345",
      });
    }
  });

  test("accepts a schemeless paste and surrounding whitespace", () => {
    const result = parseTweetUrl("  x.com/someuser/status/999  ");
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.tweetId, "999");
  });

  test("ignores trailing paths and query strings (photo links, share params)", () => {
    for (const url of [
      "https://x.com/someuser/status/12345/photo/1",
      "https://x.com/someuser/status/12345?s=20&t=abc",
      "https://x.com/someuser/status/12345/photo/1?s=20",
    ]) {
      const result = parseTweetUrl(url);
      assert.equal(result.ok, true, url);
      if (result.ok) {
        assert.equal(result.tweetId, "12345");
        assert.equal(result.canonicalUrl, "https://x.com/someuser/status/12345");
      }
    }
  });

  test("parses the /i/web/status share-link form", () => {
    assert.deepEqual(parseTweetUrl("https://x.com/i/web/status/777"), {
      ok: true,
      tweetId: "777",
      username: "i",
      canonicalUrl: "https://x.com/i/web/status/777",
    });
  });
});

describe("parseTweetUrl — invalid input", () => {
  test("empty input gets its own message", () => {
    assert.deepEqual(parseTweetUrl(""), { ok: false, message: "Enter a tweet URL to search." });
    assert.deepEqual(parseTweetUrl("   "), {
      ok: false,
      message: "Enter a tweet URL to search.",
    });
  });

  test("non-post X URLs are rejected", () => {
    for (const url of [
      "https://x.com/someuser",
      "https://x.com/someuser/status/",
      "https://x.com/someuser/status/abc",
      "https://x.com/someuser/status/12a34",
      "https://x.com/",
      "https://x.com/explore",
    ]) {
      assert.deepEqual(parseTweetUrl(url), { ok: false, message: INVALID_TWEET_URL_MESSAGE }, url);
    }
  });

  test("other hosts — including lookalikes — are rejected", () => {
    for (const url of [
      "https://facebook.com/someuser/status/12345",
      "https://x.com.evil.example/someuser/status/12345",
      "https://notx.com/someuser/status/12345",
      "ftp://x.com/someuser/status/12345",
    ]) {
      assert.deepEqual(parseTweetUrl(url), { ok: false, message: INVALID_TWEET_URL_MESSAGE }, url);
    }
  });

  test("garbage that is not a URL is rejected, not thrown on", () => {
    for (const url of ["not a url at all", "https://", "://missing-scheme"]) {
      assert.deepEqual(parseTweetUrl(url), { ok: false, message: INVALID_TWEET_URL_MESSAGE }, url);
    }
  });
});
