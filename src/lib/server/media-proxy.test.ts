import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  fetchWithRetry,
  isRetryableUpstreamStatus,
  MAX_UPSTREAM_ATTEMPTS,
  upstreamRetryDelayMs,
} from "./media-proxy.ts";

const noSleep = async () => {};

function response(status: number, body = "x"): Response {
  return new Response(body, { status });
}

describe("isRetryableUpstreamStatus", () => {
  test("retries Cloudflare 530 / origin errors and transient 5xx", () => {
    for (const status of [408, 429, 500, 502, 503, 504, 522, 530]) {
      assert.equal(isRetryableUpstreamStatus(status), true, `${status} should retry`);
    }
  });

  test("does not retry success or final client errors", () => {
    for (const status of [200, 206, 400, 403, 404, 416]) {
      assert.equal(isRetryableUpstreamStatus(status), false, `${status} should not retry`);
    }
  });
});

describe("upstreamRetryDelayMs", () => {
  test("backs off exponentially from 200ms", () => {
    assert.deepEqual([0, 1, 2, 3].map(upstreamRetryDelayMs), [200, 400, 800, 1600]);
  });
});

describe("fetchWithRetry", () => {
  test("returns immediately on a good response", async () => {
    let calls = 0;
    const result = await fetchWithRetry(
      async () => {
        calls++;
        return response(206);
      },
      "https://video.twimg.com/x.mp4",
      undefined,
      { sleep: noSleep },
    );
    assert.equal(result.status, 206);
    assert.equal(calls, 1);
  });

  test("recovers when a 530 (error 1016) is followed by a 206", async () => {
    const statuses = [530, 530, 206];
    let calls = 0;
    const result = await fetchWithRetry(
      async () => response(statuses[calls++] ?? 206),
      "https://video.twimg.com/x.mp4",
      undefined,
      { sleep: noSleep },
    );
    assert.equal(result.status, 206);
    assert.equal(calls, 3);
  });

  test("does not retry a final status like 404", async () => {
    let calls = 0;
    const result = await fetchWithRetry(
      async () => {
        calls++;
        return response(404);
      },
      "https://video.twimg.com/x.mp4",
      undefined,
      { sleep: noSleep },
    );
    assert.equal(result.status, 404);
    assert.equal(calls, 1);
  });

  test("returns the last retryable response once attempts are exhausted", async () => {
    let calls = 0;
    const result = await fetchWithRetry(
      async () => {
        calls++;
        return response(530, "error code: 1016\n");
      },
      "https://video.twimg.com/x.mp4",
      undefined,
      { sleep: noSleep },
    );
    assert.equal(result.status, 530);
    assert.equal(calls, MAX_UPSTREAM_ATTEMPTS);
  });

  test("retries thrown network errors, then rethrows when exhausted", async () => {
    let calls = 0;
    await assert.rejects(
      fetchWithRetry(
        async () => {
          calls++;
          throw new TypeError("fetch failed");
        },
        "https://video.twimg.com/x.mp4",
        undefined,
        { sleep: noSleep },
      ),
      /fetch failed/,
    );
    assert.equal(calls, MAX_UPSTREAM_ATTEMPTS);
  });

  test("recovers when a throw is followed by a good response", async () => {
    let calls = 0;
    const result = await fetchWithRetry(
      async () => {
        calls++;
        if (calls === 1) throw new TypeError("fetch failed");
        return response(200);
      },
      "https://video.twimg.com/x.mp4",
      undefined,
      { sleep: noSleep },
    );
    assert.equal(result.status, 200);
    assert.equal(calls, 2);
  });
});
