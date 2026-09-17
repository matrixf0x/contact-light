/**
 * The daily pick.
 *
 * Two properties carry the whole feature: it is the same everywhere, and it is
 * landable. The first is why a score is comparable without a server; the
 * second is why handing the same descent to every player on the same morning
 * is not a risk.
 */
import { certifyExpedition } from "../certification";
import {
  dailyExpedition,
  dailyExpeditionAt,
  dailyExpeditionId,
  dailyPairing,
  dailyWorldIndex,
  millisUntilNextDaily,
  utcDayNumber,
} from "../daily";
import { decodeExpeditionId } from "../identity";
import type { ExpeditionRef, VehicleSuitability } from "../types";

jest.setTimeout(300_000);

/** A run of days, far enough from the epoch to look like real dates. */
const DAYS = [20_700, 20_701, 20_702, 20_703, 20_704, 20_705, 20_706, 20_707];

/**
 * The pick for a day, or fail with the day number.
 *
 * `dailyPairing` is nullable because a catalogue in which nothing certifies
 * must not crash the atlas. In a test that nullability is the bug, so it is
 * asserted away once here rather than cast at every call site.
 */
function pick(day: number): VehicleSuitability {
  const pairing = dailyPairing(day);
  if (!pairing) throw new Error(`nothing certified for day ${day}`);
  return pairing;
}

/** The reference for a day, or fail. */
function ref(day: number): ExpeditionRef {
  const expedition = dailyExpedition(day);
  if (!expedition) throw new Error(`no expedition for day ${day}`);
  return expedition;
}

describe("utcDayNumber", () => {
  it("counts whole UTC days from the epoch", () => {
    expect(utcDayNumber(0)).toBe(0);
    expect(utcDayNumber(86_399_999)).toBe(0);
    expect(utcDayNumber(86_400_000)).toBe(1);
    expect(utcDayNumber(Date.UTC(2026, 8, 17))).toBe(20_713);
  });

  it("does not move with the local timezone", () => {
    // Two instants twelve hours apart inside the same UTC day must give the
    // same daily, or Auckland and Lisbon are flying different descents.
    const noon = Date.UTC(2026, 8, 17, 12);
    expect(utcDayNumber(noon - 11 * 3_600_000)).toBe(utcDayNumber(noon + 11 * 3_600_000));
  });
});

describe("millisUntilNextDaily", () => {
  it("counts down to the next UTC midnight", () => {
    expect(millisUntilNextDaily(Date.UTC(2026, 8, 17, 23, 0))).toBe(3_600_000);
    expect(millisUntilNextDaily(Date.UTC(2026, 8, 17, 0, 0))).toBe(86_400_000);
  });
});

describe("dailyPairing", () => {
  it("is the same pairing every time it is asked", () => {
    for (const day of DAYS) {
      const first = dailyPairing(day);
      expect(dailyPairing(day)).toBe(first);
    }
  });

  it("is never the same body two days running", () => {
    let previous = pick(DAYS[0]! - 1);
    for (const day of DAYS) {
      const today = pick(day);
      expect(today.bodyId).not.toBe(previous.bodyId);
      previous = today;
    }
  });

  it("does not repeat a world on the days the old rotation did", () => {
    // Days 20646 and 20647 both drew Luna, which was already the day before's
    // draw, so both stepped on by one and both landed on Mimas. The rotation
    // that only knew yesterday's *uncertified* draw could not see it.
    expect(pick(20_646).bodyId).not.toBe(pick(20_647).bodyId);
  });

  it("never offers a pairing the algebra rejected", () => {
    for (const day of DAYS) {
      expect(pick(day).verdict).not.toBe("impossible");
    }
  });

  it("tours the catalogue rather than settling on one world", () => {
    const bodies = new Set(DAYS.map((day) => pick(day).bodyId));
    expect(bodies.size).toBeGreaterThanOrEqual(5);
  });
});

describe("dailyWorldIndex", () => {
  /**
   * The rotation, over a century of days.
   *
   * `dailyPairing` can only be scanned for a week or two in a test, because
   * every day it answers costs a simulated descent. The non-repeat rule lives
   * here instead, where it is closed-form integer arithmetic and can be
   * checked across every day this game will ever be played on.
   */
  it("never draws the same world two days running", () => {
    // Collected rather than asserted per day: a quarter of a million `expect`
    // calls would dominate the run time of the whole suite.
    const faults: string[] = [];
    for (const count of [2, 3, 5, 21, 27, 135]) {
      let previous = dailyWorldIndex(19_999, count);
      for (let day = 20_000; day < 56_000; day++) {
        const index = dailyWorldIndex(day, count);
        if (index < 0 || index >= count) faults.push(`day ${day} of ${count}: index ${index}`);
        if (index === previous) faults.push(`day ${day} of ${count}: repeated world ${index}`);
        previous = index;
      }
    }
    expect(faults).toEqual([]);
  });

  it("stays on the hashed draw whenever it can", () => {
    // The step-on is the exception, not the rule: with twenty-one worlds it
    // should fire on about one day in twenty and never more.
    const count = 21;
    let stepped = 0;
    for (let day = 20_000; day < 24_000; day++) {
      if (dailyWorldIndex(day, count) !== dailyWorldIndex(day, count, 0)) stepped += 1;
    }
    expect(stepped).toBeGreaterThan(0);
    expect(stepped).toBeLessThan(4000 / 8);
  });

  it("is a single world when the catalogue has only one", () => {
    expect(dailyWorldIndex(20_713, 1)).toBe(0);
  });
});

describe("dailyExpedition", () => {
  it("draws a fresh site each day, not just a fresh vehicle", () => {
    const seeds = DAYS.map((day) => ref(day).seed);
    expect(new Set(seeds).size).toBe(seeds.length);
  });

  it("produces an id that decodes back to the same expedition", () => {
    for (const day of DAYS) {
      const id = dailyExpeditionId(day * 86_400_000 + 1000);
      expect(id).not.toBeNull();
      expect(decodeExpeditionId(id as string)).toEqual(ref(day));
    }
  });

  it("agrees with the wall-clock form", () => {
    const now = Date.UTC(2026, 8, 17, 9, 30);
    expect(dailyExpeditionAt(now)).toEqual(dailyExpedition(utcDayNumber(now)));
  });

  it("hands out only descents the autopilot has landed", () => {
    // The expensive one, and the point of the whole module: eight days, each
    // certified by a full simulated descent.
    for (const day of DAYS) {
      expect(certifyExpedition(ref(day)).feasible).toBe(true);
    }
  });
});
