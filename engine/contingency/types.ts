/**
 * Types for contingencies — descents where something on the vehicle breaks.
 *
 * The six authored missions and the atlas both assume a healthy spacecraft.
 * Every real landing programme assumes the opposite: Apollo 11 landed through
 * five computer alarms and a radar dropout, Beresheet lost its engine at 150 m
 * to an IMU reset, Hakuto-R flew a stale altimeter into the ground, SLIM landed
 * on one of two engine nozzles. That is the part of the job this module makes
 * playable.
 *
 * Two rules shape everything here:
 *
 *  - **A fault is a command-channel effect, never a physics edit.** The flight
 *    model in `sim/flight.ts` is the thing every replay, par and leaderboard
 *    hash depends on, so nothing here touches it. A fault sits between the
 *    pilot and the simulation and changes what the engine and the thrusters
 *    are *told* — which is what most real failures amount to anyway — or it
 *    lies to the instruments. The journal that gets recorded is the commands
 *    the simulation actually received, so a contingency run replays and
 *    verifies through exactly the same path as any other run.
 *  - **A fault arms deterministically.** Triggers are altitude and mission
 *    time, both read from the simulation state. No random draw, no wall clock.
 *    Two pilots flying the same case meet the same failure at the same place.
 */
import type { FlightStatus } from "../sim/flight";
import type { LandingGrade } from "../mission/landing";

/**
 * What a fault does.
 *
 * Grouped by channel rather than by cause, because the channel is what the
 * pilot has to fly around. Several real failures map to the same channel
 * effect — an engine that shuts down because a touchdown sensor tripped and
 * one that shuts down because the computer reset are the same problem in the
 * cockpit — and the casebook supplies the cause.
 */
export type FaultKind =
  /** Engine authority reduced: commanded throttle is clamped to a ceiling. */
  | "throttle-ceiling"
  /** Engine commanded off regardless of the lever. */
  | "engine-dropout"
  /** Throttle latched at whatever was commanded when the fault armed. */
  | "throttle-frozen"
  /** An attitude jet stuck open: constant rotation command the pilot fights. */
  | "attitude-jet-stuck"
  /** No attitude authority at all — the rotation channel is dead. */
  | "attitude-loss"
  /** Off-axis thrust: the vehicle rolls whenever the engine is firing. */
  | "thrust-offset"
  /** The altimeter freezes at its last good reading and never recovers. */
  | "altimeter-stale"
  /** Rate data lost: no vertical speed, no lateral drift. */
  | "rate-blackout"
  /** A nuisance alarm. Nothing is actually wrong, and that is the point. */
  | "program-alarm";

/** How loudly the annunciator should say it. */
export type FaultSeverity = "advisory" | "caution" | "warning";

/**
 * When a fault arms.
 *
 * Both forms are read off the simulation state, so they are identical on every
 * platform and on every replay. `start` exists for conditions the vehicle
 * lifted off with, such as a part-filled tank's low-level warning.
 */
export type FaultTrigger =
  | { readonly kind: "start" }
  | { readonly kind: "altitude"; readonly below_m: number }
  | { readonly kind: "time"; readonly at_s: number };

export interface FaultSpec {
  /** Unique within a case. Used as the annunciator light's identity. */
  readonly id: string;
  readonly kind: FaultKind;
  /** Annunciator text. Short, upper case, no emoji — it sits in a lamp. */
  readonly label: string;
  /** One line of plain language for the board and the report. */
  readonly detail: string;
  readonly severity: FaultSeverity;
  readonly trigger: FaultTrigger;
  /**
   * Seconds the fault lasts. Omitted means it never clears.
   *
   * A fault that clears is a different flying problem from one that does not:
   * the pilot has to decide whether to spend propellant now or wait it out.
   */
  readonly clearsAfter_s?: number;
  /** Fraction of full thrust still available. `throttle-ceiling` only. */
  readonly ceiling?: number;
  /** Which way a stuck jet or an off-axis engine pushes. */
  readonly bias?: -1 | 1;
}

/** A fault that has armed, and when. */
export interface ArmedFault {
  readonly spec: FaultSpec;
  readonly armedTick: number;
  readonly armedTime_s: number;
  readonly armedAltitude_m: number;
  /** Null while the fault is still active. */
  readonly clearedTick: number | null;
}

/**
 * The combined effect of every active fault on one tick.
 *
 * Computed fresh each tick from the active set rather than accumulated, so a
 * fault that clears genuinely gives the channel back.
 */
export interface CommandEffects {
  /** Highest throttle the engine will deliver, or null for no limit. */
  readonly throttleCeiling: number | null;
  /** Engine commanded off whatever the lever says. */
  readonly engineInhibited: boolean;
  /** Throttle held at the latched value; the lever is ignored. */
  readonly throttleFrozen: boolean;
  /** Rotation forced this way. Null when the pilot still has the channel. */
  readonly forcedRotate: -1 | 1 | null;
  /** Rotation commands do nothing. */
  readonly attitudeLost: boolean;
  /** Rotation forced this way, but only while the engine is firing. */
  readonly thrustOffset: -1 | 1 | null;
  /** The altimeter is lying. The display shows the latched value instead. */
  readonly staleAltimeter: boolean;
  /** Rate readouts are dead. */
  readonly ratesLost: boolean;
}

/** What the instruments are allowed to show. Display only — never the sim. */
export interface InstrumentFaults {
  /** Altitude the altimeter is stuck on, m, or null when it is healthy. */
  readonly staleAltitude_m: number | null;
  readonly ratesLost: boolean;
}

/** One lamp on the caution and warning panel. */
export interface AnnunciatorLight {
  readonly id: string;
  readonly label: string;
  readonly severity: FaultSeverity;
  /** Seconds this light has been lit. */
  readonly age_s: number;
  /** Seconds until it clears, or null when it never will. */
  readonly clearsIn_s: number | null;
  /** True for the first seconds after arming, which is what flashes. */
  readonly fresh: boolean;
}

/** The whole panel, as the renderer wants it. */
export interface AnnunciatorState {
  readonly lights: readonly AnnunciatorLight[];
  /** Latched until the pilot acknowledges, exactly like a real master alarm. */
  readonly masterAlarm: boolean;
  readonly worstSeverity: FaultSeverity | null;
}

/** The altitude the vehicle has to reach for the abort to have worked. */
export interface AbortRule {
  /** Height above the landing site that counts as safe, m. */
  readonly safeAltitude_m: number;
  /** One line explaining what aborting means on this flight. */
  readonly note: string;
}

/**
 * Whether the vehicle can still save itself, right now.
 *
 * This is the number the whole screen exists for. It is computed from the
 * rocket equation and the vehicle's own thrust, so "you cannot abort any more"
 * is a physical fact about the propellant left rather than a designer's gate.
 */
export interface AbortCapability {
  readonly requiredDeltaV_ms: number;
  readonly availableDeltaV_ms: number;
  /** Available minus required, m/s. Negative means the gate has closed. */
  readonly margin_ms: number;
  readonly possible: boolean;
  /**
   * Seconds before an unpowered descent closes the gate, or null.
   *
   * Null when the gate is already shut. Projected with the engine off, which
   * is the honest reading of "how long can I think about this".
   */
  readonly secondsRemaining: number | null;
  /** One line, already phrased for the panel. */
  readonly reason: string;
}

/** A descent with something wrong with it. */
export interface ContingencyCase {
  readonly id: string;
  readonly name: string;
  readonly bodyId: string;
  readonly vehicleId: string;
  /** Terrain seed. Fixed per case, so everyone flies the same ground. */
  readonly seed: number;
  readonly site: string;
  readonly relief_m: number;
  readonly roughness: number;
  readonly startAltitude_m: number;
  readonly startVelocityX_ms: number;
  readonly startVelocityY_ms: number;
  /**
   * Fraction of the vehicle's tank loaded at the start, 0-1.
   *
   * Some contingencies are not a broken part, they are arriving with less
   * propellant than the flight plan wanted. Apollo 11 touched down with about
   * 45 seconds of hover left.
   */
  readonly propellantFraction: number;
  readonly faults: readonly FaultSpec[];
  readonly abort: AbortRule;
  /** Worst landing grade that still counts as meeting the objective. */
  readonly objective: "clean" | "hard";
  readonly brief: string;
  /** The real flight this is drawn from, and what happened to it. */
  readonly precedent: string;
  readonly source: string;
}

export type ContingencyOutcome = "clean" | "damaged" | "aborted" | "lost";

/** One line of the fault log, for the report. */
export interface FaultEntry {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly severity: FaultSeverity;
  readonly armedTime_s: number;
  readonly armedAltitude_m: number;
  /** Null when the fault was still active at the end of the flight. */
  readonly clearedTime_s: number | null;
}

/** Everything the flight ended up being, beyond the landing itself. */
export interface ContingencyResult {
  readonly caseId: string;
  readonly outcome: ContingencyOutcome;
  readonly objectiveMet: boolean;
  /** Short, already capitalised. */
  readonly headline: string;
  /** One line per thing worth saying, most important first. */
  readonly notes: readonly string[];
  readonly status: FlightStatus;
  readonly grade: LandingGrade | "none";
  readonly time_s: number;
  readonly propellantRemaining_kg: number;
  /** Altitude at the end. Only interesting on an abort. */
  readonly altitude_m: number;
  readonly faults: readonly FaultEntry[];
  /** Mission time the pilot called the abort, or null. */
  readonly abortDeclaredTime_s: number | null;
  readonly abortAchieved: boolean;
  /**
   * Seconds between the first fault arming and the pilot's next command change.
   *
   * Null when nothing ever armed, or when the pilot never touched anything
   * afterwards. It is a measurement, not a grade — see `assessment.ts`.
   */
  readonly reactionTime_s: number | null;
}
