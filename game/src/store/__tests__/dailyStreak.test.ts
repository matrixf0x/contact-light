/**
 * The daily streak.
 *
 * A pure read over the flight log: every case here is about which days
 * count, not about any storage of its own (there is none).
 */
import { dailyExpedition, utcDayNumber } from "@engine/expedition";
import { RECORD_VERSION } from "@engine/replay/record";
import type { FlightRecord } from "@engine/replay/types";
import { MISSIONS } from "../../data/missions";
import { expeditionIdFor } from "../../data/expeditions";

const KNOWN_MISSION_ID = (MISSIONS[0] as { id: string }).id;
const MS_PER_DAY = 86_400_000;

type FlightLogStore = typeof import("../flightLog");
type DailyStreakStore = typeof import("../dailyStreak");

/** Just enough of the Web Storage API for the flight log to use. */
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

function loadStores(): { flightLog: FlightLogStore; dailyStreak: DailyStreakStore } {
  (globalThis as { localStorage?: Storage }).localStorage = fakeStorage();

  let flightLog!: FlightLogStore;
  let dailyStreak!: DailyStreakStore;
  jest.isolateModules(() => {
    flightLog = require("../flightLog") as FlightLogStore;
    dailyStreak = require("../dailyStreak") as DailyStreakStore;
  });
  return { flightLog, dailyStreak };
}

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

/** A record of that day's own certified daily, landed, timestamped mid-day. */
function dailyRecord(day: number, finalHash: string, overrides: Partial<FlightRecord> = {}): FlightRecord {
  const ref = dailyExpedition(day);
  if (!ref) throw new Error(`no certified daily for day ${day} — fixture is broken`);
  return record({
    missionId: expeditionIdFor(ref),
    bodyId: ref.bodyId,
    vehicleId: ref.vehicleId,
    seed: ref.seed,
    recordedAt_ms: day * MS_PER_DAY + MS_PER_DAY / 2,
    finalHash,
    ...overrides,
  });
}

describe("dailyStreakAt", () => {
  it("is all zeros against an empty log", () => {
    const { dailyStreak } = loadStores();
    const now = 50 * MS_PER_DAY;
    const status = dailyStreak.dailyStreakAt(now);
    expect(status).toEqual({ current: 0, longest: 0, completedToday: false });
  });

  it("counts today once today's daily has been landed", () => {
    const { flightLog, dailyStreak } = loadStores();
    const day = utcDayNumber(50 * MS_PER_DAY);
    flightLog.saveRun(dailyRecord(day, hex(0)));

    const status = dailyStreak.dailyStreakAt(day * MS_PER_DAY + 1000);
    expect(status.completedToday).toBe(true);
    expect(status.current).toBe(1);
    expect(status.longest).toBe(1);
  });

  it("chains consecutive days and breaks on a missed one", () => {
    const { flightLog, dailyStreak } = loadStores();
    const today = utcDayNumber(50 * MS_PER_DAY);
    // Flown: today, yesterday, the day before — a missed day two back, then
    // one more flown day further back that must not join the current chain.
    [today, today - 1, today - 2, today - 4].forEach((day, i) => {
      flightLog.saveRun(dailyRecord(day, hex(i)));
    });

    const status = dailyStreak.dailyStreakAt(today * MS_PER_DAY + 1000);
    expect(status.completedToday).toBe(true);
    expect(status.current).toBe(3);
    // The longest chain present is still the current one (3 beats the
    // isolated single day four back).
    expect(status.longest).toBe(3);
  });

  it("keeps a streak alive through today until today's daily is flown", () => {
    const { flightLog, dailyStreak } = loadStores();
    const today = utcDayNumber(50 * MS_PER_DAY);
    flightLog.saveRun(dailyRecord(today - 1, hex(0)));
    flightLog.saveRun(dailyRecord(today - 2, hex(1)));

    const status = dailyStreak.dailyStreakAt(today * MS_PER_DAY + 1000);
    expect(status.completedToday).toBe(false);
    // Not flown yet today, but the chain through yesterday still counts —
    // missing today only breaks it once today has actually passed.
    expect(status.current).toBe(2);
  });

  it("does not count a crash toward the streak", () => {
    const { flightLog, dailyStreak } = loadStores();
    const today = utcDayNumber(50 * MS_PER_DAY);
    const ref = dailyExpedition(today);
    if (!ref) throw new Error("no certified daily for fixture day");
    flightLog.saveRun(
      record({
        missionId: expeditionIdFor(ref),
        recordedAt_ms: today * MS_PER_DAY + 1000,
        outcome: { ...record().outcome, status: "crashed", grade: "none", score: 0 },
      })
    );

    const status = dailyStreak.dailyStreakAt(today * MS_PER_DAY + 2000);
    expect(status.completedToday).toBe(false);
    expect(status.current).toBe(0);
  });

  it("does not count an atlas run flown off-schedule, against a different day's daily id", () => {
    const { flightLog, dailyStreak } = loadStores();
    const today = utcDayNumber(50 * MS_PER_DAY);
    const yesterdaysRef = dailyExpedition(today - 1);
    if (!yesterdaysRef) throw new Error("no certified daily for fixture day");
    // Flown today, but it's *yesterday's* expedition id — replayed from the
    // atlas, not today's own "press D" daily.
    flightLog.saveRun(
      record({
        missionId: expeditionIdFor(yesterdaysRef),
        recordedAt_ms: today * MS_PER_DAY + 1000,
      })
    );

    const status = dailyStreak.dailyStreakAt(today * MS_PER_DAY + 2000);
    expect(status.completedToday).toBe(false);
    expect(status.current).toBe(0);
  });

  it("reports a longest chain longer than the current one", () => {
    const { flightLog, dailyStreak } = loadStores();
    const today = utcDayNumber(80 * MS_PER_DAY);
    // A five-day chain well in the past, then a gap, then today alone.
    for (let i = 0; i < 5; i++) {
      flightLog.saveRun(dailyRecord(today - 20 + i, hex(i)));
    }
    flightLog.saveRun(dailyRecord(today, hex(10)));

    const status = dailyStreak.dailyStreakAt(today * MS_PER_DAY + 1000);
    expect(status.current).toBe(1);
    expect(status.longest).toBe(5);
  });
});
