/**
 * The daily streak — consecutive UTC days on which the descent of the day
 * was flown to a landing.
 *
 * Lunar Lander Beyond's own reviewers named the gap this closes: "no endless
 * mode... nothing beyond the campaign." This game has had the endless half of
 * that answer since the atlas shipped — `dailyExpeditionAt` already picks one
 * certified pairing per UTC day — but nothing on the menu remembered whether
 * *you* had flown it, so the daily read as a curiosity buried in the atlas
 * rather than a reason to come back tomorrow.
 *
 * No new storage for that memory, on the same principle `achievements.ts`
 * already states: the flight log is already real, already persisted, already
 * verifiable, and a streak is nothing the flight log doesn't already hold —
 * it is a derived read, so it can never disagree with the runs that earned
 * it. A day counts once, the first time it produced a landed run whose
 * mission id matches that day's own certified daily — a crash does not break
 * the chain from the player's side, because it never started it; running the
 * daily and crashing it simply leaves that day unflown.
 */
import { dailyExpedition, utcDayNumber } from "@engine/expedition";
import type { FlightRecord } from "@engine/replay/types";
import { expeditionIdFor } from "../data/expeditions";
import { listRuns } from "./flightLog";

/** A run that reached the surface intact, hard landing or clean — the same
 * bar `achievements.ts` uses for "landed", kept separate because a streak
 * and the trophy board are different readers of the same log and neither
 * should have to import the other's vocabulary to ask "did this run land". */
function landed(record: FlightRecord): boolean {
  return record.outcome.grade === "clean" || record.outcome.grade === "hard";
}

export interface DailyStreakStatus {
  /** Consecutive days through today (or through yesterday, if today's daily
   * has not been flown yet) that ended in a landed run on that day's daily. */
  readonly current: number;
  /** The longest run of consecutive daily-landed days visible in the
   * retained flight log — bounded by `MAX_ENTRIES`, same as every other
   * figure the log can answer, and never smaller than `current`. */
  readonly longest: number;
  readonly completedToday: boolean;
}

/**
 * Every UTC day, among the days a retained run was flown on, whose own
 * certified daily was landed that same day.
 *
 * Checking the mission id against *that day's* daily rather than any daily
 * matters: the flight log keeps ordinary mission and atlas runs too, and a
 * run flown today against yesterday's expedition id (replayed from the
 * atlas, not pressed "D" for) must not count toward today's chain.
 */
function completedDailyDays(runs: readonly FlightRecord[]): ReadonlySet<number> {
  const days = new Set<number>();
  for (const record of runs) {
    if (!landed(record)) continue;
    const day = utcDayNumber(record.recordedAt_ms);
    const ref = dailyExpedition(day);
    if (!ref) continue;
    if (expeditionIdFor(ref) === record.missionId) days.add(day);
  }
  return days;
}

/** The length of the consecutive run of completed days ending at `day`,
 * walking backward. Zero if `day` itself was not completed. */
function chainEndingAt(days: ReadonlySet<number>, day: number): number {
  let length = 0;
  let cursor = day;
  while (days.has(cursor)) {
    length += 1;
    cursor -= 1;
  }
  return length;
}

/** The length of the consecutive run starting at `day`, walking forward.
 * Zero if `day` itself was not completed. */
function chainStartingAt(days: ReadonlySet<number>, day: number): number {
  let length = 0;
  let cursor = day;
  while (days.has(cursor)) {
    length += 1;
    cursor += 1;
  }
  return length;
}

/** The longest consecutive run anywhere in `days`. */
function longestChain(days: ReadonlySet<number>): number {
  let longest = 0;
  for (const day of days) {
    // Only measure from the start of a run, not from every day inside one —
    // otherwise an N-day run gets counted N times instead of once. Forward,
    // not `chainEndingAt`'s backward walk: a run-start day's own predecessor
    // is never in the set by construction, so walking backward from it would
    // always read as length 1 regardless of how long the run actually is.
    if (days.has(day - 1)) continue;
    longest = Math.max(longest, chainStartingAt(days, day));
  }
  return longest;
}

/** The streak as of a wall-clock instant. Pure read over the flight log. */
export function dailyStreakAt(nowMs: number): DailyStreakStatus {
  const days = completedDailyDays(listRuns());
  const today = utcDayNumber(nowMs);
  const completedToday = days.has(today);

  // A streak that is still "alive" counts through today if today is already
  // flown, or through yesterday if it is not yet (flying today's daily later
  // still extends it — the chain is not broken by the clock alone, only by a
  // day with no landed daily in it).
  const current = chainEndingAt(days, completedToday ? today : today - 1);
  const longest = Math.max(longestChain(days), current);

  return { current, longest, completedToday };
}
