/**
 * Scoring a survey — multi-hop, one tank.
 *
 * A survey mission is a chain of landing pads flown on a single propellant
 * load: touch down, lift off on whatever is left, fly to the next pad, repeat.
 * There is deliberately no per-leg propellant budget here — the whole point of
 * "one tank" is that burning heavy on an early hop is paid for on a later one,
 * not measured against a fresh par each time the way a single landing is
 * (`scoreLanding` in `./landing`). So this scores the three things an actual
 * surveyor cares about instead: how much of the route got flown, how gently
 * each hop that was flown actually touched down, and how much of the one tank
 * is left at the end for whatever the mission still owes.
 */
import { abs } from "./util";
import type { LandingGear } from "../sim/vehicles";
import type { LandingGrade, TouchdownState } from "./landing";

/** One completed (or attempted) hop of a survey. */
export interface SurveyLeg {
  readonly waypointName: string;
  readonly targetX_m: number;
  readonly grade: LandingGrade;
  readonly touchdown: TouchdownState;
  readonly distanceFromTarget_m: number;
}

export interface SurveyResult {
  readonly legs: readonly SurveyLeg[];
  readonly totalWaypoints: number;
  /** Legs that did not end the vehicle, i.e. grade "clean" or "hard". */
  readonly completedWaypoints: number;
  readonly crashed: boolean;
  readonly propellantUsed_kg: number;
  readonly propellantCapacity_kg: number;
  /** 0-1000, same scale as a single landing's score, but not comparable to one. */
  readonly score: number;
}

/**
 * Score a flown (or partially flown) survey.
 *
 * `legs` is every hop the vehicle actually touched down on, in flight order —
 * including a final crash, if that is how the survey ended. A crash always
 * ends the chain early (the vehicle used to fly the remaining hops no longer
 * exists), which `legs.length < totalWaypoints` already shows without a
 * separate flag; `crashed` just names it for the screen that reports it.
 */
export function scoreSurvey(
  legs: readonly SurveyLeg[],
  totalWaypoints: number,
  propellantUsed_kg: number,
  propellantCapacity_kg: number,
  gear: LandingGear
): SurveyResult {
  const survived = legs.filter((leg) => leg.grade !== "crash");
  const crashed = legs.some((leg) => leg.grade === "crash");

  const completionFraction = totalWaypoints > 0 ? survived.length / totalWaypoints : 0;

  const qualities = survived.map(
    (leg) => 1 - Math.min(1, abs(leg.touchdown.verticalSpeed_ms) / gear.maxVerticalSpeed_ms)
  );
  const avgQuality =
    qualities.length > 0 ? qualities.reduce((sum, q) => sum + q, 0) / qualities.length : 0;

  const propellantRemaining_kg = Math.max(0, propellantCapacity_kg - propellantUsed_kg);
  const fuelFraction =
    propellantCapacity_kg > 0 ? propellantRemaining_kg / propellantCapacity_kg : 0;

  // Completing the route matters most, flying each hop gently matters almost
  // as much, and whatever tank is left over is a bonus rather than the point —
  // a survey that finishes rough still beats one abandoned half-flown.
  const score =
    survived.length === 0
      ? 0
      : Math.round(500 * completionFraction + 400 * avgQuality + 100 * fuelFraction);

  return {
    legs,
    totalWaypoints,
    completedWaypoints: survived.length,
    crashed,
    propellantUsed_kg,
    propellantCapacity_kg,
    score,
  };
}
