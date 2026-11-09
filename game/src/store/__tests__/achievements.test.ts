/**
 * The achievements store.
 *
 * Achievements are a pure read over the flight log and contingency log, plus
 * one small persisted set (which ones have already been toasted). These
 * tests exercise that read against real fixtures shaped like the stores it
 * reads from, and the "only toast once" rule the result screen depends on.
 */
import { CASES } from "@engine/contingency";
import { surveyCatalogue } from "@engine/expedition";
import { RECORD_VERSION } from "@engine/replay/record";
import type { FlightRecord } from "@engine/replay/types";
import { MISSIONS } from "../../data/missions";

const KNOWN_MISSION_ID = (MISSIONS[0] as { id: string }).id;
const CASE_ID = (CASES[0] as { id: string }).id;

type FlightLogStore = typeof import("../flightLog");
type ContingencyLogStore = typeof import("../contingencyLog");
type AchievementsStore = typeof import("../achievements");

/** Just enough of the Web Storage API for the stores to use. */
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
 * Fresh copies of all three stores sharing one fake storage instance — real
 * module isolation, the same pattern `flightLog.test.ts`/`contingencyLog.test.ts`
 * already use, extended to three modules because achievements reads both of
 * the other two.
 */
function loadStores(): {
  flightLog: FlightLogStore;
  contingencyLog: ContingencyLogStore;
  achievements: AchievementsStore;
} {
  (globalThis as { localStorage?: Storage }).localStorage = fakeStorage();

  let flightLog!: FlightLogStore;
  let contingencyLog!: ContingencyLogStore;
  let achievements!: AchievementsStore;
  jest.isolateModules(() => {
    flightLog = require("../flightLog") as FlightLogStore;
    contingencyLog = require("../contingencyLog") as ContingencyLogStore;
    achievements = require("../achievements") as AchievementsStore;
  });
  return { flightLog, contingencyLog, achievements };
}

/** A valid-looking 8-hex-digit hash — `isRecord` rejects anything else on read. */
function hex(n: number): string {
  return n.toString(16).padStart(8, "0");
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

describe("achievementCatalogue", () => {
  it("names every achievement id exactly once", () => {
    const { achievements } = loadStores();
    const ids = achievements.achievementCatalogue().map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("first-contact");
    expect(ids).toContain("grand-tour");
  });
});

describe("recomputeUnlocked", () => {
  it("unlocks nothing against an empty log", () => {
    const { achievements } = loadStores();
    expect(achievements.recomputeUnlocked().size).toBe(0);
  });

  it("unlocks first-contact and clean-sheet on a single clean landing", () => {
    const { flightLog, achievements } = loadStores();
    flightLog.saveRun(record());

    const unlocked = achievements.recomputeUnlocked();
    expect(unlocked.has("first-contact")).toBe(true);
    expect(unlocked.has("clean-sheet")).toBe(true);
    // Not enough distinct worlds or flights yet for the longer-haul ones.
    expect(unlocked.has("multi-world-pilot")).toBe(false);
    expect(unlocked.has("deep-log")).toBe(false);
  });

  it("does not unlock clean-sheet on a hard landing, but does unlock first-contact", () => {
    const { flightLog, achievements } = loadStores();
    flightLog.saveRun(record({ outcome: { ...record().outcome, grade: "hard" } }));

    const unlocked = achievements.recomputeUnlocked();
    expect(unlocked.has("first-contact")).toBe(true);
    expect(unlocked.has("clean-sheet")).toBe(false);
  });

  it("unlocks multi-world-pilot only once five distinct bodies are landed on intact", () => {
    const { flightLog, achievements } = loadStores();
    const worlds = ["luna", "mars", "titan", "ceres"];
    worlds.forEach((bodyId, i) => {
      flightLog.saveRun(record({ bodyId, finalHash: hex(i) }));
    });
    expect(achievements.recomputeUnlocked().has("multi-world-pilot")).toBe(false);

    flightLog.saveRun(record({ bodyId: "europa", finalHash: hex(worlds.length) }));
    expect(achievements.recomputeUnlocked().has("multi-world-pilot")).toBe(true);
  });

  it("unlocks grand-tour only once every landable catalogue body has an intact landing", () => {
    const { flightLog, achievements } = loadStores();

    // Real survey, not the full 27-body catalogue: three bodies (Eros, Bennu,
    // 67P) have no vehicle in the roster that can land there at all — see
    // achievements.ts's `LANDABLE_BODY_IDS` comment. A test that demanded a
    // landing on one of those (as this one used to, via `BODIES` directly)
    // would be asserting a real player could never actually earn this
    // achievement, which is the exact bug this fixture now guards against.
    const landableIds = surveyCatalogue()
      .filter((survey) => !survey.unreachable)
      .map((survey) => survey.body.id);
    expect(landableIds.length).toBeGreaterThan(0);

    const allButOne = landableIds.slice(0, -1);
    allButOne.forEach((bodyId, i) => {
      flightLog.saveRun(record({ bodyId, finalHash: hex(i) }));
    });
    expect(achievements.recomputeUnlocked().has("grand-tour")).toBe(false);

    const last = landableIds[landableIds.length - 1] as string;
    flightLog.saveRun(record({ bodyId: last, finalHash: hex(allButOne.length) }));
    expect(achievements.recomputeUnlocked().has("grand-tour")).toBe(true);
  });

  it("never unlocks grand-tour against a body the roster cannot actually land on", () => {
    const { flightLog, achievements } = loadStores();

    // Eros, Bennu and 67P survey as unreachable (every vehicle "impossible").
    // A stray/legacy FlightRecord claiming a landing there should not count
    // toward the Grand Tour denominator becoming trivially satisfiable.
    const unreachableIds = surveyCatalogue()
      .filter((survey) => survey.unreachable)
      .map((survey) => survey.body.id);
    expect(unreachableIds.length).toBeGreaterThan(0);

    unreachableIds.forEach((bodyId, i) => {
      flightLog.saveRun(record({ bodyId, finalHash: hex(i) }));
    });
    expect(achievements.recomputeUnlocked().has("grand-tour")).toBe(false);
  });

  it("unlocks textbook-descent only when a run actually rates three stars", () => {
    const { flightLog, achievements } = loadStores();
    // A plain clean landing with no fuel/pad-distance info favourable enough
    // to earn the third star under `rateRun` — exercised against the real
    // rating function, not a stubbed one.
    flightLog.saveRun(record());
    expect(achievements.recomputeUnlocked().has("textbook-descent")).toBe(false);
  });

  it("unlocks contingency-survivor and anomaly-ace from the real contingency log", () => {
    const { contingencyLog, achievements } = loadStores();
    expect(achievements.recomputeUnlocked().has("contingency-survivor")).toBe(false);

    contingencyLog.recordStanding({
      caseId: CASE_ID,
      outcome: "clean",
      objectiveMet: true,
      time_s: 10,
      propellantRemaining_kg: 50,
      faultsSeen: 1,
      recordedAt_ms: 1_000,
    });

    const unlocked = achievements.recomputeUnlocked();
    expect(unlocked.has("contingency-survivor")).toBe(true);
    // Only one of possibly several cases met — anomaly-ace needs all of them.
    expect(unlocked.has("anomaly-ace")).toBe(CASES.length === 1);
  });

  it("unlocks deep-log once 25 flights are on record", () => {
    const { flightLog, achievements } = loadStores();
    for (let i = 0; i < 24; i++) {
      flightLog.saveRun(record({ recordedAt_ms: i, finalHash: hex(i) }));
    }
    expect(achievements.recomputeUnlocked().has("deep-log")).toBe(false);

    flightLog.saveRun(record({ recordedAt_ms: 999, finalHash: hex(24) }));
    expect(achievements.recomputeUnlocked().has("deep-log")).toBe(true);
  });
});

describe("syncAchievements", () => {
  it("returns a newly-unlocked achievement exactly once", () => {
    const { flightLog, achievements } = loadStores();
    flightLog.saveRun(record());

    const first = achievements.syncAchievements();
    const firstIds = first.map((a) => a.id);
    expect(firstIds).toContain("first-contact");
    expect(firstIds).toContain("clean-sheet");

    // Same history, called again with no new flight: nothing fresh to toast.
    expect(achievements.syncAchievements()).toEqual([]);
  });

  it("still reports an achievement as unlocked in listAchievements after it has already been toasted", () => {
    const { flightLog, achievements } = loadStores();
    flightLog.saveRun(record());
    achievements.syncAchievements();

    const listed = achievements.listAchievements();
    const firstContact = listed.find((entry) => entry.achievement.id === "first-contact");
    expect(firstContact?.unlocked).toBe(true);
  });

  it("only reports achievements earned by a second flight as newly unlocked, not ones already seen", () => {
    const { flightLog, achievements } = loadStores();
    flightLog.saveRun(record());
    achievements.syncAchievements();

    // A second clean landing on a brand new world: first-contact/clean-sheet
    // were already seen, so only the genuinely new progress should surface.
    flightLog.saveRun(record({ bodyId: "mars", finalHash: hex(1) }));
    const second = achievements.syncAchievements();
    const secondIds = second.map((a) => a.id);
    expect(secondIds).not.toContain("first-contact");
    expect(secondIds).not.toContain("clean-sheet");
  });
});
