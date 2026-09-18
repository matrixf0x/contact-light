/**
 * Your standing on each contingency case.
 *
 * The flight log already stores the run itself — a contingency is a mission
 * and its record goes in there like any other. What the log cannot carry is
 * the part of the outcome the landing score has no room for: an abort ends
 * with the vehicle still in the air, which reads as "never reached the
 * surface" in a `RunOutcome` and scores zero, even though it is the second
 * way a contingency ends well. So the board keeps its own one-line standing
 * per case, and nothing else.
 *
 * Storage is treated as hostile for the same reasons as the flight log: it can
 * be absent, full, or hold something an older build wrote. Every one of those
 * falls back to memory rather than throwing, because losing a standing is an
 * annoyance and taking the board down is not.
 */
import { hasCase, outcomeRank, type ContingencyOutcome } from "@engine/contingency";

const STORAGE_KEY = "contact-light.contingency-log.v1";

const OUTCOMES: readonly ContingencyOutcome[] = ["clean", "damaged", "aborted", "lost"];

/** One flown case, reduced to what the board draws. */
export interface CaseStanding {
  readonly caseId: string;
  readonly outcome: ContingencyOutcome;
  readonly objectiveMet: boolean;
  readonly time_s: number;
  readonly propellantRemaining_kg: number;
  /** How many faults had armed by the end of the run. */
  readonly faultsSeen: number;
  readonly recordedAt_ms: number;
  /** Attempts on this case, including the ones that were lost. */
  readonly attempts: number;
}

let memory: CaseStanding[] = [];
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
    // Touching localStorage itself throws when cookies are blocked.
    storageWorks = false;
    return null;
  }
}

/**
 * Reject anything that is not recognisably a standing.
 *
 * A case id this build does not have is dropped rather than kept, because the
 * board draws every column of a row from the casebook and asking for a retired
 * case throws — the same rule the flight log applies to mission ids.
 */
function isStanding(value: unknown): value is CaseStanding {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Partial<CaseStanding>;
  if (typeof s.caseId !== "string" || !hasCase(s.caseId)) return false;
  if (typeof s.outcome !== "string" || !OUTCOMES.includes(s.outcome as ContingencyOutcome)) {
    return false;
  }
  if (typeof s.objectiveMet !== "boolean") return false;
  if (typeof s.time_s !== "number" || !Number.isFinite(s.time_s)) return false;
  if (
    typeof s.propellantRemaining_kg !== "number" ||
    !Number.isFinite(s.propellantRemaining_kg)
  ) {
    return false;
  }
  if (typeof s.faultsSeen !== "number" || !Number.isFinite(s.faultsSeen)) return false;
  if (typeof s.recordedAt_ms !== "number" || !Number.isFinite(s.recordedAt_ms)) return false;
  if (typeof s.attempts !== "number" || !Number.isFinite(s.attempts) || s.attempts < 1) {
    return false;
  }
  return true;
}

function read(): CaseStanding[] {
  const store = storage();
  // A copy, not the array itself: callers sort and filter what they are given,
  // and handing out the live list let that reorder the session's only copy.
  if (!store) return [...memory];

  const raw = store.getItem(STORAGE_KEY);
  if (raw === null) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStanding);
  } catch {
    store.removeItem(STORAGE_KEY);
    return [];
  }
}

function write(standings: readonly CaseStanding[]): void {
  const store = storage();
  if (!store) {
    memory = [...standings];
    return;
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(standings));
  } catch {
    // One standing per case is a few hundred bytes in total, so a quota
    // failure here means the whole origin is full. Keep going in memory.
    storageWorks = false;
    memory = [...standings];
  }
}

/** Every standing, best outcome first and then quickest. */
export function listStandings(): CaseStanding[] {
  return read().sort((a, b) => {
    const byOutcome = outcomeRank(b.outcome) - outcomeRank(a.outcome);
    return byOutcome !== 0 ? byOutcome : a.time_s - b.time_s;
  });
}

/** The standing on one case, or null. */
export function standingFor(caseId: string): CaseStanding | null {
  return read().find((entry) => entry.caseId === caseId) ?? null;
}

/** How many cases have been met at their own objective. */
export function metCount(): number {
  return read().filter((entry) => entry.objectiveMet).length;
}

/**
 * How many cases ended with the vehicle intact — landed or flown back out.
 *
 * A different number from `metCount`, and the board needs both. A case's
 * objective is to land it; an abort never meets that, but it is the second way
 * a contingency ends well and the report's own headline for it is "vehicle
 * saved". Counting only met objectives is what made a pilot who flew eight
 * textbook aborts read "none survived yet" on the menu.
 */
export function savedCount(): number {
  return read().filter((entry) => entry.outcome !== "lost").length;
}

/** What a finished run offers the board. */
export interface RunStanding {
  readonly caseId: string;
  readonly outcome: ContingencyOutcome;
  readonly objectiveMet: boolean;
  readonly time_s: number;
  readonly propellantRemaining_kg: number;
  readonly faultsSeen: number;
  readonly recordedAt_ms: number;
}

/**
 * Record a run, keeping the better of it and what was already there.
 *
 * "Better" is the outcome first and the clock second. For a fixed case the
 * outcome ranking is monotone in the objective — a case met on a hard landing
 * is met on a clean one too — so keeping the better outcome also means a
 * pilot who has already met a case cannot lose that by crashing the next
 * attempt. The attempt count always goes up, because the number of tries is
 * the honest part of it.
 */
export function recordStanding(run: RunStanding): CaseStanding {
  const existing = standingFor(run.caseId);
  const attempts = (existing?.attempts ?? 0) + 1;

  const improved =
    existing === null ||
    outcomeRank(run.outcome) > outcomeRank(existing.outcome) ||
    (outcomeRank(run.outcome) === outcomeRank(existing.outcome) &&
      run.time_s < existing.time_s);

  const kept: CaseStanding = improved
    ? { ...run, attempts }
    : { ...existing, attempts };

  write([...read().filter((entry) => entry.caseId !== run.caseId), kept]);
  return kept;
}

/** Forget every standing. */
export function clearStandings(): void {
  write([]);
}
