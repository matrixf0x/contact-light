/**
 * The flight log store.
 *
 * Storage is hostile by assumption: it can be missing, full, or hold something
 * an older build or another tab wrote. These tests are about the two ways that
 * went wrong — a stored run the reader cannot make sense of, and a read that
 * handed the caller the store's own array to scribble on.
 *
 * Both storage modes are exercised, because they are different code paths and
 * each one had its own bug: the `localStorage` path validates what it parses,
 * the in-memory fallback returns what it is holding.
 *
 * No Phaser here on purpose. The store is the part of the log that has to be
 * right whether a screen ever draws it or not.
 */
import type { FlightRecord } from "@engine/replay/types";
import { RECORD_VERSION } from "@engine/replay/record";
import { MISSIONS } from "../../data/missions";

const KNOWN_MISSION_ID = (MISSIONS[0] as { id: string }).id;
const STORAGE_KEY = "contact-light.flight-log.v1";

type Store = typeof import("../flightLog");

/** Just enough of the Web Storage API for the store to use. */
function fakeStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
  } as Storage;
}

/**
 * A fresh copy of the store.
 *
 * The module latches whether storage works and keeps the in-memory fallback in
 * module scope, so each case needs its own instance rather than a reset.
 */
function loadStore(storage: Storage | null): Store {
  if (storage) {
    (globalThis as { localStorage?: Storage }).localStorage = storage;
  } else {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  }

  let store!: Store;
  jest.isolateModules(() => {
    store = require("../flightLog") as Store;
  });
  return store;
}

function record(overrides: Partial<FlightRecord> = {}): FlightRecord {
  return {
    version: RECORD_VERSION,
    missionId: KNOWN_MISSION_ID,
    bodyId: "luna",
    vehicleId: "apollo-lm",
    seed: 1,
    recordedAt_ms: 1_000,
    ticks: 5,
    // "1*5" is symbol 1 held for five ticks, so `journalTicks` agrees with 5.
    journal: "1*5",
    finalHash: "0123abcd",
    outcome: {
      status: "landed",
      grade: "clean",
      time_s: 42,
      propellantUsed_kg: 100,
      propellantRemaining_kg: 200,
      missDistance_m: 3,
      verticalSpeed_ms: -1,
      horizontalSpeed_ms: 0.2,
      tiltError_rad: 0.01,
      score: 1234,
    },
    ...overrides,
  } as FlightRecord;
}

describe("listRuns, backed by localStorage", () => {
  it("lists what it stored, newest first", () => {
    const storage = fakeStorage();
    const store = loadStore(storage);

    store.saveRun(record({ finalHash: "aaaaaaaa", recordedAt_ms: 1_000 }));
    store.saveRun(record({ finalHash: "bbbbbbbb", recordedAt_ms: 2_000 }));

    expect(store.listRuns().map((r) => r.finalHash)).toEqual(["bbbbbbbb", "aaaaaaaa"]);
  });

  /**
   * A record naming a mission this build no longer has is unreadable, not
   * merely old: every column of a log row — name, gear limits, par — comes from
   * the mission table, and asking it for a retired id throws. One such entry
   * written by an earlier build used to take the whole flight log screen down
   * on open, and the delete key that would have removed it went down with it.
   */
  it("ignores a stored run whose mission this build does not have", () => {
    const storage = fakeStorage();
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        record({ finalHash: "aaaaaaaa" }),
        record({ finalHash: "bbbbbbbb", missionId: "luna-retired-site" }),
      ])
    );

    const store = loadStore(storage);
    expect(store.listRuns().map((r) => r.finalHash)).toEqual(["aaaaaaaa"]);
  });

  it("still ignores the malformed shapes it always did", () => {
    const storage = fakeStorage();
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        record({ finalHash: "aaaaaaaa" }),
        // Hash is not eight hex characters.
        record({ finalHash: "nope" }),
        // Journal decodes to a different number of ticks than it claims.
        record({ finalHash: "cccccccc", ticks: 9 }),
      ])
    );

    const store = loadStore(storage);
    expect(store.listRuns().map((r) => r.finalHash)).toEqual(["aaaaaaaa"]);
  });
});

describe("removeRun", () => {
  /**
   * Two distinct attempts can land on the identical tick hash: the sim is a
   * pure function of (config, inputs), so a pilot who flies the same mission
   * twice without touching a control gets the same crash both times, byte for
   * byte. The flight log still shows two separate rows — different
   * `recordedAt_ms` — and deleting one of them must not reach into storage and
   * remove its twin as well, which is what matching on `finalHash` alone does.
   */
  it("removes only the attempt the player selected, not every run that hashes the same", () => {
    const storage = fakeStorage();
    const store = loadStore(storage);

    store.saveRun(record({ finalHash: "deadbeef", recordedAt_ms: 1_000 }));
    store.saveRun(record({ finalHash: "deadbeef", recordedAt_ms: 2_000 }));

    store.removeRun("deadbeef", 1_000);

    const remaining = store.listRuns();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.recordedAt_ms).toBe(2_000);
  });
});

describe("listRuns, with no storage at all", () => {
  it("keeps the session's runs in memory", () => {
    const store = loadStore(null);
    store.saveRun(record({ finalHash: "aaaaaaaa" }));

    expect(store.listRuns().map((r) => r.finalHash)).toEqual(["aaaaaaaa"]);
  });

  /**
   * `listRuns` sorts what `read` gives it. While the in-memory fallback handed
   * out the live array, that sort — and anything else a caller did to the
   * result — rewrote the session's only copy of the history.
   */
  it("returns a fresh array the caller cannot reorder or truncate", () => {
    const store = loadStore(null);
    store.saveRun(record({ finalHash: "aaaaaaaa", recordedAt_ms: 1_000 }));
    store.saveRun(record({ finalHash: "bbbbbbbb", recordedAt_ms: 2_000 }));

    const first = store.listRuns();
    expect(first.map((r) => r.finalHash)).toEqual(["bbbbbbbb", "aaaaaaaa"]);

    first.sort((a, b) => a.recordedAt_ms - b.recordedAt_ms);
    first.pop();

    expect(store.listRuns().map((r) => r.finalHash)).toEqual(["bbbbbbbb", "aaaaaaaa"]);
  });
});
