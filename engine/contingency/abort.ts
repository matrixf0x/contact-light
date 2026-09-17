/**
 * Can this vehicle still save itself?
 *
 * Every real descent has an abort boundary, and it is not a designer's gate —
 * it is the moment the propellant left stops being enough to arrest the fall
 * and climb back to somewhere survivable. Apollo's mission rules were built
 * around exactly this computation, and the LM crews rehearsed the altitude at
 * which the answer changed from "yes" to "no".
 *
 * So the number is computed from the rocket equation and the vehicle's own
 * thrust, every tick, and shown to the pilot. Two approximations are made and
 * both are conservative in the direction that matters — they make the abort
 * look *cheaper* than it is, so a pilot who trusts the readout down to the
 * last metre per second may still lose the vehicle:
 *
 *  - Horizontal velocity is ignored. A vehicle drifting sideways has to spend
 *    part of its thrust on that, and this treats the problem as purely
 *    vertical.
 *  - Gravity is taken as constant at the current altitude, which is correct to
 *    a fraction of a percent over the hundreds of metres an abort covers.
 *
 * The finite-burn penalty is *not* approximated away, because it dominates.
 * An impulsive Δv budget on a vehicle with a thrust-to-weight of 1.2 understates
 * the cost by a factor of six, and a readout that wrong would be worse than no
 * readout at all.
 */
import { sqrt } from "../sim/physics";
import { deltaV, type Vehicle } from "../sim/vehicles";
import type { AbortCapability, AbortRule } from "./types";

/** How far ahead the gate countdown looks, s. Past this it reads "open". */
export const ABORT_HORIZON_S = 60;

/** Projection step for the countdown, s. Fine enough to read as continuous. */
const PROJECTION_STEP_S = 0.25;

/** The part of the flight state an abort computation needs. */
export interface AbortState {
  readonly altitude_m: number;
  /** Negative is descending, exactly as the simulation reports it. */
  readonly verticalSpeed_ms: number;
  readonly mass_kg: number;
  readonly propellant_kg: number;
  readonly gravity_ms2: number;
}

/**
 * Ideal delta-v to arrest the fall and reach the safe altitude, m/s.
 *
 * Two burns with a coast between them:
 *
 *   arrest      t = v/net,  Δv = v · (a/net)
 *   height lost h = v²/(2·net)
 *   climb       v = √(2g·Δh),  Δv = v · (a/net)
 *
 * where `a` is thrust acceleration, `net = a − g`, and the `a/net` factor is
 * the gravity loss of burning for a finite time instead of instantaneously.
 * Returns `Infinity` when the vehicle cannot even hold itself up, which is a
 * real state for a Falcon 9 stage on Earth with a near-empty tank.
 */
export function abortDeltaVRequired(
  state: AbortState,
  vehicle: Vehicle,
  rule: AbortRule
): number {
  const g = state.gravity_ms2;
  const thrustAcceleration = vehicle.maxThrust_N / state.mass_kg;
  const net = thrustAcceleration - g;
  if (net <= 0) return Infinity;

  const penalty = thrustAcceleration / net;
  const descentRate = state.verticalSpeed_ms < 0 ? -state.verticalSpeed_ms : 0;

  const arrest = descentRate * penalty;
  const heightLost = (descentRate * descentRate) / (2 * net);
  const climb = Math.max(0, rule.safeAltitude_m - (state.altitude_m - heightLost));
  const climbBurn = climb > 0 ? sqrt(2 * g * climb) * penalty : 0;

  return arrest + climbBurn;
}

/**
 * The full abort picture, including how long the decision stays available.
 *
 * The countdown projects an *unpowered* descent, because that is the question
 * the pilot is actually asking: if I sit here and think about it, how long do
 * I have? A pilot who is already braking buys more time than the readout says,
 * which is the safe direction for it to be wrong in.
 */
export function abortCapability(
  state: AbortState,
  vehicle: Vehicle,
  rule: AbortRule
): AbortCapability {
  const required = abortDeltaVRequired(state, vehicle, rule);
  const available = deltaV(vehicle, state.propellant_kg);
  const margin = available - required;
  const possible = Number.isFinite(required) && margin > 0;

  if (!possible) {
    return {
      requiredDeltaV_ms: required,
      availableDeltaV_ms: available,
      margin_ms: margin,
      possible: false,
      secondsRemaining: null,
      reason: !Number.isFinite(required)
        ? "no thrust margin — the vehicle cannot lift itself here"
        : "the tank no longer holds enough to climb out",
    };
  }

  const seconds = secondsOfAbortMargin(state, vehicle, rule);
  return {
    requiredDeltaV_ms: required,
    availableDeltaV_ms: available,
    margin_ms: margin,
    possible: true,
    secondsRemaining: seconds,
    reason:
      seconds >= ABORT_HORIZON_S
        ? `abort available, ${margin.toFixed(0)} m/s of margin`
        : `abort closes in ${seconds.toFixed(1)} s`,
  };
}

/**
 * Seconds of unpowered fall before the abort stops being possible.
 *
 * Stepped rather than solved in closed form: the required delta-v is a
 * piecewise expression in altitude and speed (the height-lost term folds back
 * into the climb term only while the vehicle is still above the safe
 * altitude), and a quarter-second march over at most sixty seconds is 240
 * evaluations of some arithmetic — far cheaper than the algebra is to keep
 * correct. Capped at the horizon so a hovering vehicle does not loop forever.
 */
export function secondsOfAbortMargin(
  state: AbortState,
  vehicle: Vehicle,
  rule: AbortRule
): number {
  const available = deltaV(vehicle, state.propellant_kg);
  let altitude = state.altitude_m;
  let verticalSpeed = state.verticalSpeed_ms;
  let elapsed = 0;

  while (elapsed < ABORT_HORIZON_S) {
    // Semi-implicit: update the speed first, then move with it. Matches the
    // integrator the simulation uses, so the countdown does not drift away
    // from the flight it is describing.
    verticalSpeed -= state.gravity_ms2 * PROJECTION_STEP_S;
    altitude += verticalSpeed * PROJECTION_STEP_S;
    elapsed += PROJECTION_STEP_S;

    if (altitude <= 0) return elapsed;

    const projected: AbortState = {
      altitude_m: altitude,
      verticalSpeed_ms: verticalSpeed,
      mass_kg: state.mass_kg,
      propellant_kg: state.propellant_kg,
      gravity_ms2: state.gravity_ms2,
    };
    if (abortDeltaVRequired(projected, vehicle, rule) >= available) return elapsed;
  }

  return ABORT_HORIZON_S;
}

/**
 * True when a declared abort has actually been achieved.
 *
 * Both halves are required. Reaching the altitude while still falling is a
 * vehicle passing through on its way to the ground, not one that has escaped;
 * Beresheet was above 150 m when it lost its engine and it still arrived.
 */
export function abortAchieved(state: AbortState, rule: AbortRule): boolean {
  return state.altitude_m >= rule.safeAltitude_m && state.verticalSpeed_ms >= 0;
}
