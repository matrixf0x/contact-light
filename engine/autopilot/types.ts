/**
 * What the solver knows about a mission before anyone flies it.
 *
 * This is the feasibility gate and the difficulty metric in one object. No
 * mission ships until `feasible` is true, and the campaign is ordered by
 * `margin` rather than by anyone's guess about which body is hard.
 */
import type { LandingGrade, TouchdownState } from "../mission/landing";
import type { FlightInput } from "../sim/flight";

/**
 * How much room the optimal solution has left over.
 *
 * Measured, not assigned: it is the fraction of the tank the solver still has
 * when it stops, so it moves the moment a vehicle, a body or a start state
 * changes.
 */
export type DifficultyGrade = "routine" | "demanding" | "marginal" | "knife-edge";

export interface MissionSolution {
  /** True when the guidance law landed it without destroying the vehicle. */
  readonly feasible: boolean;
  readonly grade: LandingGrade | "none";
  /** Why it is not feasible, phrased for a briefing screen. Empty when it is. */
  readonly failure: string;
  /** The solver's inputs, tick by tick — a replayable ghost. */
  readonly journal: readonly FlightInput[];
  readonly parPropellantRemaining_kg: number;
  readonly parPropellantUsed_kg: number;
  readonly parTime_s: number;
  readonly parScore: number;
  readonly missDistance_m: number;
  readonly touchdown: TouchdownState | null;
  /**
   * Altitude at which a full-thrust braking burn must begin from the mission's
   * start state, m. The number the burn-now indicator exists to show.
   */
  readonly ignitionAltitude_m: number;
  /** Ideal delta-v in a full tank, m/s. */
  readonly deltaVBudget_ms: number;
  /** Ideal delta-v the solution actually spent, m/s. */
  readonly deltaVUsed_ms: number;
  /** Propellant left as a fraction of the tank, 0-1. The difficulty metric. */
  readonly margin: number;
  readonly difficulty: DifficultyGrade;
}
