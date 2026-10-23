/**
 * Par — the propellant and time an ideal, closed-form descent spends.
 *
 * This used to be the job of `engine/autopilot/`: a from-scratch GNC solver
 * that flew a simulated guidance law down the mission, several times over on
 * a retry ladder, to find out what an optimal descent cost. That module was
 * removed 2026-10-15 — standing product direction (2026-09-15, restated in
 * the 2026-10-14 backlog audit) is that the shipped game is built on cloned
 * OSS and hand-authored content, not a hand-rolled solver tuned through
 * rewrites. See PLAN.md §3.4.
 *
 * The replacement is smaller on purpose. `descent.ts` already derives the
 * closed-form descent — the ignition point and the ideal delta-v a landing
 * needs — because the atlas has always needed that answer in microseconds for
 * a hundred and thirty-five pairings. Par is just that number run back
 * through the rocket equation and the same score formula a run is judged by.
 *
 * It is a deliberately smaller claim than the solver made. Flying a guidance
 * law could catch the handful of pairings where the algebra says "enough
 * thrust and enough delta-v" but the vehicle cannot actually be *flown* down —
 * a Falcon 9 first stage's five-degree tilt tolerance against an idle thrust
 * that is many times the stage's own weight on a low-gravity moon, for
 * instance. This module cannot see that, and trading away that last sliver of
 * certainty for "no solver in the shipped product" is the point, not a bug.
 *
 * Feasibility here is **not** `assessSuitability`'s verdict, on purpose.
 * `suitability.ts` draws its "impossible" line at `MAX_BUDGET_FRACTION`
 * (72% of the tank) deliberately short of the physical limit, in its own
 * words "the difference between a descent the solver can fly and one a
 * person can" — a margin for the roster and the atlas to recommend pairings
 * a human has a fair shot at, not a statement about what can be landed at
 * all. Reusing it here would have called the casebook's "Forty-Five Seconds"
 * case — designed to need about 75% of its tank, same order of margin Apollo
 * 11 actually landed with — uncertifiable. Certification instead asks the
 * more literal question the old solver's pass/fail boundary actually drew:
 * does the ideal descent fit inside the tank at all, with enough thrust to
 * brake and within the scope this build simulates.
 */
import type { CelestialBody } from "../bodies/types";
import { escapeVelocity } from "../bodies/environment";
import { scoreLanding, type LandingResult, type TouchdownState } from "../mission/landing";
import { propellantForDeltaV, type Vehicle } from "../sim/vehicles";
import { MIN_ESCAPE_VELOCITY_MS, descentProfileFor } from "./descent";
import { MAX_DESCENT_S, MAX_IGNITION_SPEED_MS } from "./suitability";

/** How much room par has left over. Bucketed for a briefing screen. */
export type DifficultyGrade = "routine" | "demanding" | "marginal" | "knife-edge";

/** Bucket a propellant margin into something a briefing screen can print. */
export function gradeDifficulty(margin: number): DifficultyGrade {
  if (margin >= 0.4) return "routine";
  if (margin >= 0.22) return "demanding";
  if (margin >= 0.08) return "marginal";
  return "knife-edge";
}

/** What a body/vehicle pairing certifies to: feasibility, par, difficulty. */
export interface MissionCertificate {
  /** True when the analytic descent closes — see the module doc for the caveat. */
  readonly feasible: boolean;
  /** Why it does not close, phrased for a briefing screen. Empty when it does. */
  readonly failure: string;
  readonly parPropellantRemaining_kg: number;
  readonly parTime_s: number;
  readonly parScore: number;
  /** The ideal descent is designed to the pad by construction. */
  readonly missDistance_m: number;
  /** Altitude the braking burn must begin at, m. */
  readonly ignitionAltitude_m: number;
  /** Vertical speed the braking burn must begin at, m/s (magnitude). Read by
   * the live flight HUD's burn-now cue alongside `ignitionAltitude_m` — see
   * `FlightScene.updateBurnNow`. */
  readonly ignitionSpeed_ms: number;
  /** Ideal delta-v the descent spends, m/s. */
  readonly deltaVUsed_ms: number;
  /** Propellant left as a fraction of the tank, 0-1. The difficulty metric. */
  readonly margin: number;
  readonly difficulty: DifficultyGrade;
}

/** A touchdown with nothing to apologise for — par scores itself against itself. */
const IDEAL_TOUCHDOWN: TouchdownState = {
  verticalSpeed_ms: 0,
  horizontalSpeed_ms: 0,
  tilt_rad: 0,
  slope_rad: 0,
};

const IDEAL_LANDING: LandingResult = { grade: "clean", failures: [], worstMargin: 0 };

const INFEASIBLE: Omit<MissionCertificate, "failure"> = {
  feasible: false,
  parPropellantRemaining_kg: 0,
  parTime_s: 0,
  parScore: 0,
  missDistance_m: 0,
  ignitionAltitude_m: Infinity,
  ignitionSpeed_ms: 0,
  deltaVUsed_ms: 0,
  margin: 0,
  difficulty: "knife-edge",
};

/**
 * Certify a body/vehicle pairing and work out its par.
 *
 * Pure and cheap — the whole point of moving off a simulated solver — so, in
 * principle, callers no longer need to defer this to "the next tick" the way
 * flying a descent used to require. The deferral calls in the scenes stay
 * anyway: they read as deliberate pacing (the screen says what it is about to
 * do) rather than as hidden latency, and ripping them out is a cosmetic change
 * this cleanup does not need to make.
 */
export function certifyPairing(body: CelestialBody, vehicle: Vehicle): MissionCertificate {
  const descent = descentProfileFor(body, vehicle);

  if (escapeVelocity(body) < MIN_ESCAPE_VELOCITY_MS) {
    return {
      ...INFEASIBLE,
      failure: "this body's escape velocity is too low to land on — it is an anchoring problem, not a landing",
    };
  }
  if (descent.netDeceleration_ms2 <= 0) {
    return { ...INFEASIBLE, failure: "thrust does not exceed weight here — the engine cannot hold the vehicle up" };
  }
  if (descent.descentTime_s > MAX_DESCENT_S) {
    return { ...INFEASIBLE, failure: "the descent runs longer than this build will simulate" };
  }
  if (descent.ignitionSpeed_ms > MAX_IGNITION_SPEED_MS) {
    return { ...INFEASIBLE, failure: "the fall is fast enough to need an atmospheric entry, which this build does not model" };
  }
  if (!isFinite(descent.deltaVRequired_ms) || descent.deltaVRequired_ms > descent.deltaVBudget_ms) {
    return {
      ...INFEASIBLE,
      failure: `needs ${descent.deltaVRequired_ms.toFixed(0)} m/s of delta-v and carries ${descent.deltaVBudget_ms.toFixed(0)}`,
    };
  }

  const parPropellantRemaining_kg = propellantForDeltaV(vehicle, descent.deltaVRequired_ms);
  const margin = parPropellantRemaining_kg / vehicle.propellantMass_kg;
  const parScore = scoreLanding(
    IDEAL_LANDING,
    IDEAL_TOUCHDOWN,
    vehicle.gear,
    parPropellantRemaining_kg,
    parPropellantRemaining_kg,
    0
  );

  return {
    feasible: true,
    failure: "",
    parPropellantRemaining_kg,
    parTime_s: descent.descentTime_s,
    parScore,
    missDistance_m: 0,
    ignitionAltitude_m: descent.ignitionAltitude_m,
    ignitionSpeed_ms: descent.ignitionSpeed_ms,
    deltaVUsed_ms: descent.deltaVRequired_ms,
    margin,
    difficulty: gradeDifficulty(margin),
  };
}
