/**
 * What the contingency amounted to.
 *
 * Four outcomes, because a contingency has two ways to end well. Landing is
 * one. Recognising that the descent is unflyable and getting the vehicle back
 * out is the other, and a game that only scored the landing would be teaching
 * the wrong lesson — "press on regardless" is how most of the flights in the
 * casebook were lost.
 *
 * Nothing here is scored out of a thousand. The flight log already carries the
 * landing score, computed exactly as it is for a healthy descent; this is the
 * part the score cannot express, so it stays qualitative and says what
 * happened instead of pretending to measure it.
 */
import { DT, type FlightStatus } from "../sim/flight";
import type { LandingGrade } from "../mission/landing";
import { isCommandFault } from "./faults";
import type {
  ArmedFault,
  ContingencyCase,
  ContingencyOutcome,
  ContingencyResult,
  FaultEntry,
} from "./types";

/** How the flight finished, from the simulation and the runtime. */
export interface RunTermination {
  readonly status: FlightStatus;
  readonly grade: LandingGrade | "none";
  readonly time_s: number;
  readonly altitude_m: number;
  readonly propellantRemaining_kg: number;
  readonly abortDeclaredTime_s: number | null;
  readonly abortAchieved: boolean;
  readonly reactionTime_s: number | null;
}

/** The armed faults as the report's timeline wants them. */
export function faultLog(faults: readonly ArmedFault[]): FaultEntry[] {
  return faults.map((fault) => ({
    id: fault.spec.id,
    label: fault.spec.label,
    detail: fault.spec.detail,
    severity: fault.spec.severity,
    armedTime_s: fault.armedTime_s,
    armedAltitude_m: fault.armedAltitude_m,
    clearedTime_s: fault.clearedTick === null ? null : fault.clearedTick * DT,
  }));
}

function outcomeFor(end: RunTermination): ContingencyOutcome {
  if (end.abortAchieved) return "aborted";
  if (end.grade === "clean") return "clean";
  if (end.grade === "hard") return "damaged";
  return "lost";
}

const HEADLINES: Readonly<Record<ContingencyOutcome, string>> = {
  clean: "Landed clean",
  damaged: "Down, and damaged",
  aborted: "Aborted — vehicle saved",
  lost: "Vehicle lost",
};

/**
 * Grade a flown contingency.
 *
 * `objectiveMet` is the case's own bar and nothing else: some of these
 * descents are survivable but not cleanly landable, and asking for a clean
 * touchdown on one nozzle would make the case unwinnable rather than hard.
 */
export function assessContingency(
  entry: ContingencyCase,
  faults: readonly ArmedFault[],
  end: RunTermination
): ContingencyResult {
  const outcome = outcomeFor(end);
  const objectiveMet =
    outcome === "clean" || (outcome === "damaged" && entry.objective === "hard");

  const commandFaults = faults.filter((fault) => isCommandFault(fault.spec.kind));
  const displayFaults = faults.length - commandFaults.length;
  const notes: string[] = [];

  if (outcome === "aborted") {
    notes.push(
      `Climbed back through ${entry.abort.safeAltitude_m} m with ${end.propellantRemaining_kg.toFixed(
        0
      )} kg left. The vehicle lives; the landing does not happen.`
    );
  } else if (end.abortDeclaredTime_s !== null) {
    notes.push(
      `You called the abort at T+${end.abortDeclaredTime_s.toFixed(
        1
      )} s and did not reach ${entry.abort.safeAltitude_m} m. Once the gate has shut, committing to a climb spends the propellant the landing needed.`
    );
  }

  if (faults.length === 0) {
    // Reachable: every fault in the case is triggered below an altitude the
    // flight never got to, which is what an abort off the top looks like.
    notes.push("The flight ended before anything armed.");
  } else {
    notes.push(
      commandFaults.length > 0
        ? `${describeCount(commandFaults.length, "failure")} affected the vehicle${
            displayFaults > 0
              ? ` and ${describeCount(displayFaults, "instrument fault")} affected what you could see`
              : ""
          }.`
        : `${describeCount(displayFaults, "instrument fault")}, and nothing wrong with the vehicle at all.`
    );
  }

  if (end.reactionTime_s !== null) {
    notes.push(
      `First command change ${end.reactionTime_s.toFixed(
        1
      )} s after the first alarm. That is a measurement, not a mark — on some of these cases the right first move is to do nothing.`
    );
  } else if (faults.some((fault) => fault.spec.trigger.kind !== "start")) {
    notes.push("You never changed a command after the alarm.");
  }

  if (outcome === "lost") {
    notes.push(
      end.status === "crashed"
        ? `Impact at T+${end.time_s.toFixed(1)} s. ${entry.abort.note}`
        : `The descent never reached the surface. ${entry.abort.note}`
    );
  }

  if (!objectiveMet && outcome !== "lost") {
    notes.push(
      entry.objective === "clean"
        ? "This case is landable cleanly: every gear limit can be respected through it."
        : "This case counts as met on a hard landing — the vehicle is not expected to fly again."
    );
  }

  return {
    caseId: entry.id,
    outcome,
    objectiveMet,
    headline: HEADLINES[outcome],
    notes,
    status: end.status,
    grade: end.grade,
    time_s: end.time_s,
    propellantRemaining_kg: end.propellantRemaining_kg,
    altitude_m: end.altitude_m,
    faults: faultLog(faults),
    abortDeclaredTime_s: end.abortDeclaredTime_s,
    abortAchieved: end.abortAchieved,
    reactionTime_s: end.reactionTime_s,
  };
}

/** Ranking for the board's standing column. Higher is better. */
export function outcomeRank(outcome: ContingencyOutcome): number {
  switch (outcome) {
    case "clean":
      return 3;
    case "damaged":
      return 2;
    case "aborted":
      return 1;
    case "lost":
      return 0;
  }
}

function describeCount(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
