/**
 * The mission solver.
 *
 * Flies the guidance law down a mission and reports what it managed: whether
 * the landing is possible at all, how much propellant the optimal descent
 * leaves, how long it takes, and how much room there was to spare.
 *
 * Three things depend on this and none of them can be faked:
 *
 *  - **The feasibility gate.** A mission the solver cannot land is a mission
 *    that never ships. This is the same discipline that caught an unwinnable
 *    authored level in `screw-jam`, and it is cheaper here because the sim is
 *    already headless and deterministic.
 *  - **Par.** The score's fuel term divides by par propellant, so without a
 *    solver every mission is scored against a constant that happens to suit
 *    one body. Titan and Venus are not the same landing and should not share
 *    a denominator.
 *  - **Measured difficulty.** `margin` is the fraction of the tank the optimal
 *    solution has left, so the campaign can be ordered by data rather than by
 *    which body sounds scary.
 *
 * The solver retries with a wider descent margin when the first attempt
 * arrives hot. Flying closer to the suicide-burn line is more fuel-efficient
 * and less forgiving; backing off costs a little propellant and converts a
 * hard landing into a clean one, which is the right trade for a par a human is
 * meant to be able to match.
 */
import { scoreLanding } from "../mission/landing";
import { Flight, TICK_HZ, type FlightConfig, type FlightInput } from "../sim/flight";
import { deltaV, wetMass, G0 } from "../sim/vehicles";
import { log } from "../sim/physics";
import { DEFAULT_TUNING, guidanceCommand, type GuidanceContext, type GuidanceTuning } from "./guidance";
import { suicideBurn } from "./suicideBurn";
import type { DifficultyGrade, MissionSolution } from "./types";

/** The solver gives up on a descent that has not finished in three minutes. */
const MAX_SOLVE_TICKS = 180 * TICK_HZ;

/**
 * Descent margins tried in order, least fuel first.
 *
 * The first one that lands cleanly wins, so par is the most efficient descent
 * this guidance law can fly and still survive — which is exactly the standard
 * a leaderboard should be measured against.
 */
const MARGIN_LADDER: readonly number[] = [0.82, 0.72, 0.62, 0.5, 0.38];

export interface SolveOptions {
  /** Override the tuning entirely. Mostly for tests and for experimenting. */
  readonly tuning?: GuidanceTuning;
  /** Skip the retry ladder and solve once at the given tuning. */
  readonly singlePass?: boolean;
}

/** One guided descent, flown to completion. */
interface Attempt {
  readonly journal: FlightInput[];
  readonly flight: Flight;
}

function flyGuided(config: FlightConfig, tuning: GuidanceTuning): Attempt {
  const flight = new Flight(config);
  const context: GuidanceContext = {
    vehicle: config.vehicle,
    targetX_m: config.targetX_m,
    tuning,
  };

  const journal: FlightInput[] = [];
  for (let i = 0; i < MAX_SOLVE_TICKS; i++) {
    const state = flight.getState();
    if (state.status !== "flying") break;
    const input = guidanceCommand(state, context);
    journal.push(input);
    flight.step(input);
  }

  return { journal, flight };
}

/** Bucket the measured margin into something a briefing screen can print. */
export function gradeDifficulty(margin: number): DifficultyGrade {
  if (margin >= 0.4) return "routine";
  if (margin >= 0.22) return "demanding";
  if (margin >= 0.08) return "marginal";
  return "knife-edge";
}

/**
 * Solve a mission.
 *
 * Deterministic and side-effect free, so the same config always yields the
 * same par — which matters, because par is stored in every score and a par
 * that drifted between builds would silently rewrite the leaderboard.
 */
export function solveDescent(
  config: FlightConfig,
  options: SolveOptions = {}
): MissionSolution {
  const vehicle = config.vehicle;
  const base = options.tuning ?? DEFAULT_TUNING;
  const margins = options.singlePass ? [base.descentMargin] : MARGIN_LADDER;

  let best: Attempt | null = null;
  let bestGrade: "clean" | "hard" | "crash" | "none" = "none";

  for (const descentMargin of margins) {
    const attempt = flyGuided(config, { ...base, descentMargin });
    const state = attempt.flight.getState();
    const grade = state.landing ? state.landing.grade : "none";

    if (grade === "clean") {
      best = attempt;
      bestGrade = grade;
      break;
    }
    // Keep the least-bad attempt so an infeasible mission still reports why:
    // "hard landing, 1.4 m/s over the gear limit" is a fixable brief, "no
    // solution" is not.
    if (best === null || rank(grade) > rank(bestGrade)) {
      best = attempt;
      bestGrade = grade;
    }
  }

  const attempt = best as Attempt;
  const flight = attempt.flight;
  const state = flight.getState();
  const touchdown = state.touchdown;
  const landing = state.landing;

  const missDistance_m = flight.distanceFromTarget_m();
  const propellantUsed = flight.propellantUsed_kg();
  const propellantRemaining = state.propellant_kg;
  const margin = propellantRemaining / vehicle.propellantMass_kg;

  // Ideal delta-v actually spent — Tsiolkovsky over the masses at each end.
  // More honest than integrating thrust, because it is the number a mission
  // planner would quote and it is comparable between vehicles.
  const startMass = wetMass(vehicle);
  const endMass = vehicle.dryMass_kg + propellantRemaining;
  const deltaVUsed_ms =
    endMass > 0 ? vehicle.specificImpulse_s * G0 * log(startMass / endMass) : 0;

  // Ignition altitude for the mission's own start state, from the full
  // mass-varying burn rather than the constant-mass approximation.
  const burn = suicideBurn(
    vehicle,
    startMass,
    vehicle.propellantMass_kg,
    config.body.surfaceGravity_ms2,
    Math.max(0, -config.startVelocityY_ms)
  );

  const feasible = bestGrade === "clean" || bestGrade === "hard";
  const parScore =
    touchdown && landing && feasible
      ? scoreLanding(
          landing,
          touchdown,
          vehicle.gear,
          propellantRemaining,
          // Par scores itself against itself, so the fuel term is 1.0 and the
          // number reported is the ceiling a perfect human run can reach.
          propellantRemaining,
          missDistance_m
        )
      : 0;

  return {
    feasible,
    grade: bestGrade,
    failure: feasible ? "" : describeFailure(bestGrade, state.status, landing?.failures ?? []),
    journal: attempt.journal,
    parPropellantRemaining_kg: propellantRemaining,
    parPropellantUsed_kg: propellantUsed,
    parTime_s: state.time_s,
    parScore,
    missDistance_m,
    touchdown,
    ignitionAltitude_m: burn.feasible ? burn.ignitionAltitude_m : Infinity,
    deltaVBudget_ms: deltaV(vehicle, vehicle.propellantMass_kg),
    deltaVUsed_ms,
    margin,
    difficulty: gradeDifficulty(margin),
  };
}

function rank(grade: "clean" | "hard" | "crash" | "none"): number {
  if (grade === "clean") return 3;
  if (grade === "hard") return 2;
  if (grade === "crash") return 1;
  return 0;
}

function describeFailure(
  grade: "clean" | "hard" | "crash" | "none",
  status: string,
  failures: readonly string[]
): string {
  if (grade === "none") {
    return status === "flying"
      ? "the descent never reached the surface within the time limit"
      : "the descent ended without a touchdown";
  }
  return failures.length > 0
    ? `vehicle lost — ${failures.join("; ")}`
    : "vehicle lost on contact";
}
