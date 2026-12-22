/**
 * Unit tests for the seen-media store (plan step 10). Run with
 * `pnpm test` (Node's built-in test runner; no extra framework).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  filterUnseenMedia,
  loadSeenMediaIds,
  MAX_SEEN_MEDIA_IDS,
  rememberSeenMediaIds,
  resetSeenMediaIds,
  saveSeenMediaIds,
  SEEN_MEDIA_STORAGE_KEY,
  type SeenMediaStorage,
} from "./seen-media.ts";

function fakeStorage(initial?: Record<string, string>): SeenMediaStorage & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const item = (id_str: string) => ({ id_str });

describe("filterUnseenMedia", () => {
  test("drops media already shown in this search", () => {
    const seen = new Set(["2", "4"]);
    const fresh = filterUnseenMedia([item("1"), item("2"), item("3"), item("4")], seen);
    assert.deepEqual(
      fresh.map((entry) => entry.id_str),
      ["1", "3"],
    );
  });

  test("drops repeats within a single profile's media list", () => {
    const fresh = filterUnseenMedia([item("1"), item("1"), item("2")], new Set());
    assert.deepEqual(
      fresh.map((entry) => entry.id_str),
      ["1", "2"],
    );
  });

  test("does not modify the seen set", () => {
    const seen = new Set(["1"]);
    filterUnseenMedia([item("2")], seen);
    assert.deepEqual([...seen], ["1"]);
  });
});

describe("persistence", () => {
  test("remembered IDs survive a reload (localStorage round-trip)", () => {
    const storage = fakeStorage();
    rememberSeenMediaIds(["10", "11"], storage);

    // A fresh load (e.g. the next batch / a remount) sees both IDs…
    const reloaded = loadSeenMediaIds(storage);
    assert.deepEqual([...reloaded], ["10", "11"]);
    // …so a later profile carrying the same media is filtered.
    assert.deepEqual(filterUnseenMedia([item("10"), item("12")], reloaded), [item("12")]);
  });

  test("only numeric IDs are remembered", () => {
    const storage = fakeStorage();
    rememberSeenMediaIds(["12", "not-an-id", "", "34"], storage);
    assert.deepEqual([...loadSeenMediaIds(storage)], ["12", "34"]);
  });

  test("saveSeenMediaIds round-trips a set", () => {
    const storage = fakeStorage();
    saveSeenMediaIds(new Set(["7", "8"]), storage);
    assert.equal(storage.data.get(SEEN_MEDIA_STORAGE_KEY), JSON.stringify(["7", "8"]));
    assert.deepEqual([...loadSeenMediaIds(storage)], ["7", "8"]);
  });

  test("prunes the oldest IDs beyond the cap", () => {
    const storage = fakeStorage();
    const ids = new Set<string>();
    for (let i = 0; i < MAX_SEEN_MEDIA_IDS + 5; i++) ids.add(String(i));
    saveSeenMediaIds(ids, storage);

    const reloaded = loadSeenMediaIds(storage);
    assert.equal(reloaded.size, MAX_SEEN_MEDIA_IDS);
    assert.equal(reloaded.has("0"), false);
    assert.equal(reloaded.has("4"), false);
    assert.equal(reloaded.has("5"), true);
    assert.equal(reloaded.has(String(MAX_SEEN_MEDIA_IDS + 4)), true);
  });
});

describe("reset (new search)", () => {
  test("clears the store so the same media can be shown again", () => {
    const storage = fakeStorage();
    rememberSeenMediaIds(["10"], storage);
    assert.deepEqual(filterUnseenMedia([item("10")], loadSeenMediaIds(storage)), []);

    resetSeenMediaIds(storage);

    assert.equal(storage.data.has(SEEN_MEDIA_STORAGE_KEY), false);
    assert.deepEqual(filterUnseenMedia([item("10")], loadSeenMediaIds(storage)), [item("10")]);
  });
});

describe("corrupt or unavailable storage", () => {
  test("corrupt stored values load as empty", () => {
    for (const raw of ["not json", "{}", "[1,2]", '["1","x",2,null]']) {
      const storage = fakeStorage({ [SEEN_MEDIA_STORAGE_KEY]: raw });
      const loaded = loadSeenMediaIds(storage);
      // Valid numeric string IDs in an otherwise messy array survive.
      assert.deepEqual([...loaded], raw === '["1","x",2,null]' ? ["1"] : []);
    }
  });

  test("throwing storage degrades to in-memory behaviour without throwing", () => {
    const throwing: SeenMediaStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    assert.deepEqual([...loadSeenMediaIds(throwing)], []);
    assert.doesNotThrow(() => saveSeenMediaIds(new Set(["1"]), throwing));
    assert.doesNotThrow(() => resetSeenMediaIds(throwing));
    // rememberSeenMediaIds still returns the merged set for the caller.
    assert.deepEqual([...rememberSeenMediaIds(["1"], throwing)], ["1"]);
  });

  test("no storage (server render) is a no-op", () => {
    assert.deepEqual([...loadSeenMediaIds(null)], []);
    assert.doesNotThrow(() => saveSeenMediaIds(new Set(["1"]), null));
    assert.doesNotThrow(() => resetSeenMediaIds(null));
  });
});
