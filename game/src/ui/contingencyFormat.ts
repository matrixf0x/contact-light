/**
 * Display formatting for the contingency board, the panel and the report.
 *
 * Kept out of the scenes for the same reason the atlas formatters are: a
 * screen that also does arithmetic cannot be tested, and there is a lot of
 * arithmetic here — delta-v margins, gate countdowns, fault ages.
 *
 * No emoji anywhere. Severity is carried by colour from `theme.ts` and by the
 * filled/hollow geometric marks that exist in every monospace font the game
 * uses, exactly like the star glyphs and the atlas challenge bar.
 */
import type {
  AbortCapability,
  ContingencyCase,
  ContingencyOutcome,
  FaultEntry,
  FaultKind,
  FaultSeverity,
} from "@engine/contingency";
import type { CaseStanding } from "../store/contingencyLog";
import { BAD, DIM, FAINT, GOOD, INK, WARN } from "./theme";

/** Severity as a colour: advisory is quiet, warning is not. */
export function severityColor(severity: FaultSeverity): string {
  if (severity === "warning") return BAD;
  if (severity === "caution") return WARN;
  return DIM;
}

/**
 * A lamp, as typography.
 *
 * Filled for a warning, half for a caution, hollow for an advisory — so the
 * panel is still readable in a screenshot, on a monochrome display and by a
 * player who cannot separate red from amber.
 */
export function severityMark(severity: FaultSeverity): string {
  if (severity === "warning") return "■";
  if (severity === "caution") return "▣";
  return "□";
}

/** What a fault kind actually does, in six words, for the board. */
export function faultChannel(kind: FaultKind): string {
  switch (kind) {
    case "throttle-ceiling":
      return "engine authority";
    case "engine-dropout":
      return "engine shutdown";
    case "throttle-frozen":
      return "throttle latched";
    case "attitude-jet-stuck":
      return "uncommanded rotation";
    case "attitude-loss":
      return "attitude control lost";
    case "thrust-offset":
      return "off-axis thrust";
    case "altimeter-stale":
      return "altimeter lying";
    case "rate-blackout":
      return "rate data lost";
    case "program-alarm":
      return "alarm only";
  }
}

/** Where and when a fault arms, from its own trigger. */
export function triggerLine(
  trigger: ContingencyCase["faults"][number]["trigger"]
): string {
  switch (trigger.kind) {
    case "start":
      return "from lift-off";
    case "altitude":
      return `below ${trigger.below_m} m`;
    case "time":
      return `at T+${trigger.at_s} s`;
  }
}

/** How long a fault lasts, or that it does not stop. */
export function durationLine(clearsAfter_s: number | undefined): string {
  return clearsAfter_s === undefined ? "does not clear" : `${clearsAfter_s} s`;
}

export const OUTCOME_LABELS: Readonly<Record<ContingencyOutcome, string>> = {
  clean: "LANDED CLEAN",
  damaged: "LANDED, DAMAGED",
  aborted: "ABORTED",
  lost: "VEHICLE LOST",
};

export function outcomeColor(outcome: ContingencyOutcome): string {
  if (outcome === "clean") return GOOD;
  if (outcome === "damaged") return WARN;
  if (outcome === "aborted") return INK;
  return BAD;
}

/**
 * The abort readout, as one line.
 *
 * The margin is printed as well as the verdict, because a gate that is open by
 * 4 m/s and one open by 400 are the same word and a very different decision.
 */
export function abortLine(capability: AbortCapability | null): string {
  if (capability === null) return "ABORT  —";
  if (!capability.possible) return `ABORT  NO  ·  ${capability.reason}`;

  const seconds = capability.secondsRemaining;
  const margin = `${capability.margin_ms.toFixed(0)} m/s spare`;
  if (seconds === null) return `ABORT  YES  ·  ${margin}`;
  return `ABORT  YES  ·  ${margin}  ·  gate ${seconds.toFixed(1)} s`;
}

/** Colour for the abort readout: green while it is open, red once it is not. */
export function abortColor(capability: AbortCapability | null): string {
  if (capability === null) return FAINT;
  if (!capability.possible) return BAD;
  const seconds = capability.secondsRemaining;
  return seconds !== null && seconds < 5 ? WARN : GOOD;
}

/** One line of the report's fault timeline. */
export function faultTimelineLine(entry: FaultEntry): string {
  const cleared =
    entry.clearedTime_s === null
      ? "still active at the end"
      : `cleared T+${entry.clearedTime_s.toFixed(1)} s`;
  return `T+${entry.armedTime_s.toFixed(1)} s  ${entry.label.padEnd(15)}${entry.armedAltitude_m.toFixed(
    0
  )} m  ·  ${cleared}`;
}

/** The board's standing column for a case. */
export function standingLine(standing: CaseStanding | null): string {
  if (standing === null) return "not attempted";
  const attempts = `${standing.attempts} ${standing.attempts === 1 ? "attempt" : "attempts"}`;
  return `${OUTCOME_LABELS[standing.outcome]}  ·  ${attempts}`;
}

export function standingColor(standing: CaseStanding | null): string {
  return standing === null ? FAINT : outcomeColor(standing.outcome);
}

/**
 * A case's fault list, summarised for a row.
 *
 * Counted rather than listed: the row has space for one line and the point of
 * the board is to make the *kind* of trouble legible at a glance. The detail
 * pane lists them in full.
 */
export function faultSummary(entry: ContingencyCase): string {
  const kinds = entry.faults.map((fault) => faultChannel(fault.kind));
  const unique = [...new Set(kinds)];
  return unique.join(", ");
}

/**
 * Progress across the casebook, for the menu row.
 *
 * Two counts, because a contingency has two ways to end well and they are not
 * the same achievement. `met` is the case's own objective, which is always to
 * get it on the ground. `saved` is every case the vehicle came through,
 * including the aborts — and an abort is a result the game explicitly teaches,
 * so a pilot who has flown nothing but aborts must not be told that none of
 * them survived.
 */
export function boardLine(met: number, saved: number, total: number): string {
  if (met >= total) return `all ${total} anomalies survived`;
  if (met === 0) {
    return saved === 0
      ? `${total} real anomalies, none survived yet`
      : `${saved} of ${total} vehicles saved, no landing yet`;
  }
  return saved > met
    ? `${met} of ${total} landed, ${saved} vehicles saved`
    : `${met} of ${total} anomalies survived`;
}

/**
 * The casebook board's own header, in the same two counts.
 *
 * Lives here rather than in the scene for the reason every other line does: a
 * screen that also decides what the numbers mean cannot be tested.
 */
export function casebookHeader(met: number, saved: number, total: number): string {
  const vehicles = saved === 1 ? "VEHICLE" : "VEHICLES";
  return `THE CASEBOOK  ·  ${met} OF ${total} LANDED  ·  ${saved} ${vehicles} SAVED`;
}
