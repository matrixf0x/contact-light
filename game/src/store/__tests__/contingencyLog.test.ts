/**
 * The contingency standings store.
 *
 * Same hostile-storage assumptions as the flight log, and the same two code
 * paths — real `localStorage` and the in-memory fallback — because each one is
 * reached in the wild: a private window has no storage, an Electron renderer
 * with storage disabled has none either.
 *
 * The rule under test that is specific to this store: a pilot who has already
 * met a case must not lose that standing by trying it again and crashing.
 */
import { CASES } from "@engine/contingency";

const CASE_ID = (CASES[0] as { id: string }).id;
const OTHER_CASE_ID = (CASES[1] as { id: string }).id;
const STORAGE_KEY = "contact-light.contingency-log.v1";

type Store = typeof import("../contingencyLog");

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
 * The module latches whether storage works and holds the fallback in module
 * scope, so each case needs its own instance rather than a reset.
 */
function loadStore(storage: Storage | null): Store {
  if (storage) {
    (globalThis as { localStorage?: Storage }).localStorage = storage;
  } else {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  }

  let store!: Store;
  jest.isolateModules(() => {
    store = require("../contingencyLog") as Store;
  });
  return store;
}

function run(overrides: Partial<Parameters<Store["recordStanding"]>[0]> = {}): Parameters<
  Store["recordStanding"]
>[0] {
  return {
    caseId: overrides.caseId ?? CASE_ID,
    outcome: overrides.outcome ?? "clean",
    objectiveMet: overrides.objectiveMet ?? true,
    time_s: overrides.time_s ?? 40,
    propellantRemaining_kg: overrides.propellantRemaining_kg ?? 120,
    faultsSeen: overrides.faultsSeen ?? 2,
    recordedAt_ms: overrides.recordedAt_ms ?? 1_700_000_000_000,
  };
}

describe("recordStanding", () => {
  it("stores the first attempt as it stands", () => {
    const store = loadStore(fakeStorage());
    const kept = store.recordStanding(run({ outcome: "aborted", objectiveMet: false }));
    expect(kept.attempts).toBe(1);
    expect(store.standingFor(CASE_ID)!.outcome).toBe("aborted");
  });

  it("keeps the better outcome and still counts the attempt", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ outcome: "lost", objectiveMet: false }));
    store.recordStanding(run({ outcome: "damaged", objectiveMet: true, time_s: 55 }));

    const standing = store.standingFor(CASE_ID)!;
    expect(standing.outcome).toBe("damaged");
    expect(standing.attempts).toBe(2);
  });

  it("does not let a later crash take a met objective away", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ outcome: "clean", objectiveMet: true }));
    store.recordStanding(run({ outcome: "lost", objectiveMet: false, time_s: 9 }));

    const standing = store.standingFor(CASE_ID)!;
    expect(standing.outcome).toBe("clean");
    expect(standing.objectiveMet).toBe(true);
    expect(standing.attempts).toBe(2);
  });

  it("prefers the quicker of two equal outcomes", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ time_s: 60 }));
    store.recordStanding(run({ time_s: 41 }));
    expect(store.standingFor(CASE_ID)!.time_s).toBe(41);
  });

  it("keeps one standing per case", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run());
    store.recordStanding(run());
    store.recordStanding(run({ caseId: OTHER_CASE_ID }));
    expect(store.listStandings()).toHaveLength(2);
  });

  it("works with no storage at all", () => {
    const store = loadStore(null);
    store.recordStanding(run({ outcome: "damaged", objectiveMet: true }));
    expect(store.standingFor(CASE_ID)!.outcome).toBe("damaged");
  });
});

describe("listStandings", () => {
  it("puts the best outcome first", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ caseId: CASE_ID, outcome: "aborted", objectiveMet: false }));
    store.recordStanding(run({ caseId: OTHER_CASE_ID, outcome: "clean" }));
    expect(store.listStandings()[0]!.caseId).toBe(OTHER_CASE_ID);
  });

  it("hands out a copy, not the store's own array", () => {
    const store = loadStore(null);
    store.recordStanding(run());
    const listed = store.listStandings();
    listed.length = 0;
    expect(store.listStandings()).toHaveLength(1);
  });
});

describe("metCount", () => {
  it("counts only the cases whose own objective was met", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ caseId: CASE_ID, outcome: "clean", objectiveMet: true }));
    store.recordStanding(
      run({ caseId: OTHER_CASE_ID, outcome: "aborted", objectiveMet: false })
    );
    expect(store.metCount()).toBe(1);
  });
});

describe("savedCount", () => {
  it("counts an abort, which meets no objective but saves the vehicle", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ caseId: CASE_ID, outcome: "aborted", objectiveMet: false }));
    store.recordStanding(
      run({ caseId: OTHER_CASE_ID, outcome: "aborted", objectiveMet: false })
    );
    expect(store.metCount()).toBe(0);
    expect(store.savedCount()).toBe(2);
  });

  it("does not count a case the vehicle was lost on", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ caseId: CASE_ID, outcome: "lost", objectiveMet: false }));
    expect(store.savedCount()).toBe(0);
  });

  it("counts a damaged landing: the vehicle is down, not lost", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run({ caseId: CASE_ID, outcome: "damaged", objectiveMet: false }));
    expect(store.savedCount()).toBe(1);
  });
});

describe("reading hostile storage", () => {
  it("drops a standing naming a case this build does not have", () => {
    // The board draws every column of a row from the casebook, so a retired
    // case id has to be dropped rather than kept — asking for it throws.
    const storage = fakeStorage();
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ ...run(), caseId: "retired-case", attempts: 1 }])
    );
    expect(loadStore(storage).listStandings()).toHaveLength(0);
  });

  it("drops a malformed standing and keeps the good one", () => {
    const storage = fakeStorage();
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { ...run(), attempts: 1 },
        { caseId: OTHER_CASE_ID },
        null,
        "nonsense",
        { ...run({ caseId: OTHER_CASE_ID }), attempts: 0 },
      ])
    );
    const listed = loadStore(storage).listStandings();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.caseId).toBe(CASE_ID);
  });

  it("starts again on corrupt JSON rather than throwing", () => {
    const storage = fakeStorage();
    storage.setItem(STORAGE_KEY, "{not json");
    const store = loadStore(storage);
    expect(store.listStandings()).toHaveLength(0);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("falls back to memory when the quota is gone", () => {
    const storage = fakeStorage();
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const store = loadStore(storage);
    store.recordStanding(run());
    expect(store.standingFor(CASE_ID)).not.toBeNull();
  });
});

describe("clearStandings", () => {
  it("forgets everything", () => {
    const store = loadStore(fakeStorage());
    store.recordStanding(run());
    store.clearStandings();
    expect(store.listStandings()).toHaveLength(0);
  });
});
