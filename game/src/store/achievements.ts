/**
 * Achievements — real cross-mission milestones, computed from history that
 * already exists.
 *
 * Every competitor researched for this pass rewards sustained play the same
 * way: Lunar Lander Beyond ships real Steam Achievements/Trading
 * Cards/Cloud; the itch.io "Orbital Descent" lander keeps a persistent
 * cross-session Top 10 leaderboard. This game has no backend to run a global
 * leaderboard against (and inventing fake rankings would be the thing the
 * no-slop rule exists to stop) — what it genuinely has is the flight log and
 * the contingency board, both already real, already persisted, already
 * verifiable. Achievements are a read over that existing history, not a new
 * source of truth: nothing here is tracked anywhere that the flight log or
 * the contingency log doesn't already hold, so an achievement can never
 * disagree with the runs that earned it.
 *
 * Storage for *which achievements the player has already seen unlock* is
 * still needed, otherwise the result screen would replay every earned
 * achievement's toast on every single landing forever. That one flag per
 * achievement is the only new persisted state, and it follows the same
 * hostile-storage rule as the flight log and contingency log: absent, full or
 * foreign-written storage falls back to memory rather than throwing.
 */
import { CASES } from "@engine/contingency";
import { surveyCatalogue } from "@engine/expedition";
import { rateRun } from "@engine/mission/rating";
import type { FlightRecord } from "@engine/replay/types";
import { getMission } from "../data/missions";
import { parFor } from "../data/solutions";
import { metCount, savedCount } from "./contingencyLog";
import { listRuns } from "./flightLog";

export interface Achievement {
  readonly id: string;
  readonly title: string;
  /** Shown both locked and unlocked — locked copy never promises a number the player can't see earning. */
  readonly description: string;
}

const STORAGE_KEY = "contact-light.achievements.v1";

/** A run that reached the surface intact, hard landing or clean. */
function landed(record: FlightRecord): boolean {
  return record.outcome.grade === "clean" || record.outcome.grade === "hard";
}

function starsFor(record: FlightRecord): 0 | 1 | 2 | 3 {
  const mission = getMission(record.missionId);
  return rateRun(
    parFor(mission),
    {
      grade: record.outcome.grade,
      propellantRemaining_kg: record.outcome.propellantRemaining_kg,
      time_s: record.outcome.time_s,
      missDistance_m: record.outcome.missDistance_m,
      verticalSpeed_ms: record.outcome.verticalSpeed_ms,
    },
    mission.vehicle.gear
  ).stars;
}

/**
 * Distinct real bodies the pilot has landed on intact, by catalogue id.
 *
 * Reads `record.bodyId` directly rather than looking the mission back up in
 * the catalogue — every `FlightRecord` already carries the body it was flown
 * against (written once, at the moment the run was recorded), so this stays
 * correct even for a mission id a later build retires from the catalogue.
 */
function bodiesLanded(records: readonly FlightRecord[]): Set<string> {
  const ids = new Set<string>();
  for (const record of records) {
    if (landed(record)) ids.add(record.bodyId);
  }
  return ids;
}

const MULTI_WORLD_TARGET = 5;

/**
 * Worlds a landing is actually possible on, by catalogue id.
 *
 * `BODIES.length` (27) was the Grand Tour target until this pass, but the
 * catalogue includes three bodies — Eros, Bennu, 67P/Churyumov-Gerasimenko —
 * where `surveyCatalogue()` already marks every vehicle in the roster
 * `"impossible"` (real micro-gravity anchoring problems: the same reason the
 * real Philae probe's harpoons failed on 67P, per REALISM.md §3). Scoring the
 * achievement against the full catalogue made "land on every world" a target
 * no player could ever reach, no matter how well they flew — the roster
 * itself rules three of them out before a single flight. This reads off the
 * same survey the atlas already uses to grey those bodies out, so it can
 * never drift from what the atlas shows as flyable.
 */
const LANDABLE_BODY_IDS: ReadonlySet<string> = new Set(
  surveyCatalogue()
    .filter((survey) => !survey.unreachable)
    .map((survey) => survey.body.id)
);

/**
 * The catalogue, in a fixed order, each with its own real unlock check.
 *
 * `check` reads only the stores above — no achievement here can be true
 * without a real run or a real contingency standing behind it.
 */
const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: "first-contact",
    title: "First Contact",
    description: "Land a vehicle intact, anywhere.",
  },
  {
    id: "clean-sheet",
    title: "Clean Sheet",
    description: "Land clean — every gear limit respected on touchdown.",
  },
  {
    id: "textbook-descent",
    title: "Textbook Descent",
    description: "Earn three stars on a single flight: on the pad, intact, fuel to spare.",
  },
  {
    id: "multi-world-pilot",
    title: "Multi-World Pilot",
    description: `Land intact on ${MULTI_WORLD_TARGET} different worlds.`,
  },
  {
    id: "grand-tour",
    title: "Grand Tour",
    description: `Land intact on every world a vehicle can actually reach — all ${LANDABLE_BODY_IDS.size} of them.`,
  },
  {
    id: "contingency-survivor",
    title: "Contingency Survivor",
    description: "Bring the vehicle home from a real spaceflight anomaly — landed or aborted, not lost.",
  },
  {
    id: "anomaly-ace",
    title: "Anomaly Ace",
    description: `Meet every case on the contingency board — all ${CASES.length} of them.`,
  },
  {
    id: "deep-log",
    title: "Deep Log",
    description: "Record 25 flights in the log.",
  },
];

/** Every achievement id this build can check, in display order. */
export function achievementCatalogue(): readonly Achievement[] {
  return ACHIEVEMENTS;
}

/**
 * The ids that are true right now, recomputed from the real stores.
 *
 * Pure and idempotent — calling this twice in a row with no new flight
 * between gives the same answer, because it is a read, not a ledger.
 */
export function recomputeUnlocked(): ReadonlySet<string> {
  const records = listRuns();
  const bodies = bodiesLanded(records);
  const unlocked = new Set<string>();

  if (records.some(landed)) unlocked.add("first-contact");
  if (records.some((r) => r.outcome.grade === "clean")) unlocked.add("clean-sheet");
  if (records.some((r) => landed(r) && starsFor(r) === 3)) unlocked.add("textbook-descent");
  if (bodies.size >= MULTI_WORLD_TARGET) unlocked.add("multi-world-pilot");
  if (LANDABLE_BODY_IDS.size > 0 && bodies.size >= LANDABLE_BODY_IDS.size) {
    unlocked.add("grand-tour");
  }
  if (savedCount() >= 1) unlocked.add("contingency-survivor");
  if (CASES.length > 0 && metCount() >= CASES.length) unlocked.add("anomaly-ace");
  if (records.length >= 25) unlocked.add("deep-log");

  return unlocked;
}

let memorySeen = new Set<string>();
let storageWorks = true;

function storage(): Storage | null {
  if (!storageWorks) return null;
  try {
    const candidate = globalThis.localStorage;
    if (!candidate) {
      storageWorks = false;
      return null;
    }
    return candidate;
  } catch {
    storageWorks = false;
    return null;
  }
}

function readSeen(): Set<string> {
  const store = storage();
  if (!store) return new Set(memorySeen);

  const raw = store.getItem(STORAGE_KEY);
  if (raw === null) return new Set();

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const known = new Set(ACHIEVEMENTS.map((a) => a.id));
    return new Set(parsed.filter((id): id is string => typeof id === "string" && known.has(id)));
  } catch {
    store.removeItem(STORAGE_KEY);
    return new Set();
  }
}

function writeSeen(seen: ReadonlySet<string>): void {
  const store = storage();
  if (!store) {
    memorySeen = new Set(seen);
    return;
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify([...seen]));
  } catch {
    storageWorks = false;
    memorySeen = new Set(seen);
  }
}

/**
 * Catalogue plus unlocked state, for a browsing screen.
 *
 * Unlocked here means "the history already earns it", independent of
 * whether its toast has ever been shown — a player who flew their Grand Tour
 * before this build existed should see it unlocked the first time they open
 * the screen, not have to re-earn it.
 */
export function listAchievements(): ReadonlyArray<{
  readonly achievement: Achievement;
  readonly unlocked: boolean;
}> {
  const unlocked = recomputeUnlocked();
  return ACHIEVEMENTS.map((achievement) => ({
    achievement,
    unlocked: unlocked.has(achievement.id),
  }));
}

/**
 * Call once after a flight is recorded. Returns the achievements that became
 * true on THIS call and had never been seen before — the result screen's
 * toast list. Marks them seen, so the next call (even after a worse landing)
 * never repeats one.
 */
export function syncAchievements(): readonly Achievement[] {
  const unlocked = recomputeUnlocked();
  const seen = readSeen();
  const freshlyUnlocked = ACHIEVEMENTS.filter((a) => unlocked.has(a.id) && !seen.has(a.id));

  if (freshlyUnlocked.length > 0) {
    writeSeen(new Set([...seen, ...freshlyUnlocked.map((a) => a.id)]));
  }

  return freshlyUnlocked;
}

/** Test/reset hook — forgets which achievements have already been toasted. */
export function clearSeenAchievements(): void {
  writeSeen(new Set());
}
