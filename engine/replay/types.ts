/**
 * The shapes a recorded flight takes once it leaves the simulation.
 *
 * A record is what gets stored, shared and submitted. It is deliberately small
 * and self-describing: ids rather than objects, so a record written by today's
 * build can still be resolved against tomorrow's body catalogue, and a version
 * number so a record written before a physics change can be rejected instead of
 * silently replaying into a different landing.
 */
import type { LandingGrade } from "../mission/landing";
import type { FlightStatus } from "../sim/flight";

/** What the flight ended up doing. Enough to list a run without replaying it. */
export interface RunOutcome {
  readonly status: FlightStatus;
  /** "none" when the flight ran out of ticks without ever reaching the ground. */
  readonly grade: LandingGrade | "none";
  readonly time_s: number;
  readonly propellantUsed_kg: number;
  readonly propellantRemaining_kg: number;
  readonly missDistance_m: number;
  /** Touchdown vertical speed, m/s, positive descending. Zero if no touchdown. */
  readonly verticalSpeed_ms: number;
  readonly horizontalSpeed_ms: number;
  /** Tilt relative to the local slope at contact, radians, unsigned. */
  readonly tiltError_rad: number;
  readonly score: number;
}

/** A complete, replayable flight. */
export interface FlightRecord {
  /** Bumped whenever a physics change invalidates stored journals. */
  readonly version: number;
  readonly missionId: string;
  readonly bodyId: string;
  readonly vehicleId: string;
  readonly seed: number;
  /** Wall-clock time the run was flown. Display only — never fed to the sim. */
  readonly recordedAt_ms: number;
  readonly ticks: number;
  /** Run-length encoded input journal. See `journal.ts`. */
  readonly journal: string;
  /** Final tick-hash chain value, eight hex characters. */
  readonly finalHash: string;
  readonly outcome: RunOutcome;
}

/** Why a record did or did not reproduce. */
export interface RecordVerification {
  readonly ok: boolean;
  /** Human-readable reason when `ok` is false. Empty string when it passed. */
  readonly reason: string;
  readonly expectedHash: string;
  readonly actualHash: string;
}

/** One sampled instant of a flight, for charts and for scrubbing. */
export interface TelemetrySample {
  readonly tick: number;
  readonly time_s: number;
  readonly altitude_m: number;
  readonly downrange_m: number;
  readonly verticalSpeed_ms: number;
  readonly horizontalSpeed_ms: number;
  readonly speed_ms: number;
  readonly angle_rad: number;
  readonly throttle: number;
  readonly thrust_N: number;
  readonly propellant_kg: number;
  readonly mass_kg: number;
  readonly gravity_ms2: number;
  readonly density_kgm3: number;
  /** q = ½ρv², Pa. Zero on airless bodies; the structural limit elsewhere. */
  readonly dynamicPressure_Pa: number;
}

export type FlightEventKind =
  | "ignition"
  | "shutdown"
  | "max-q"
  | "peak-descent"
  | "flameout"
  | "gear-limit"
  | "touchdown";

/** A moment worth marking on the timeline. */
export interface FlightEvent {
  readonly kind: FlightEventKind;
  readonly tick: number;
  readonly time_s: number;
  readonly altitude_m: number;
  /** One line, already phrased for the player. */
  readonly detail: string;
}

/** A flight reduced to something a chart and a scrubber can consume. */
export interface TelemetrySeries {
  readonly samples: readonly TelemetrySample[];
  readonly events: readonly FlightEvent[];
  /** Ticks between samples. 1 = every tick. */
  readonly stride: number;
  readonly ticks: number;
  readonly duration_s: number;
  readonly maxAltitude_m: number;
  readonly maxDescentRate_ms: number;
  readonly maxDynamicPressure_Pa: number;
  /** Total impulse delivered, N·s. The honest measure of engine work done. */
  readonly totalImpulse_Ns: number;
}
