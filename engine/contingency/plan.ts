/**
 * A case, turned into a flyable descent.
 *
 * The same job `expedition/planner.ts` does for a derived world, done for an
 * authored anomaly: build the ground, find the pad, and hand back the exact
 * `FlightConfig` the flight, the solver and the verifier all have to agree on.
 *
 * It lives in the engine rather than in the shell for one reason: the
 * fault-free par a case is judged against comes from the solver flying *this*
 * config, and the replay of a stored run re-flies *this* config. If the shell
 * built its own, a contingency record would verify against a slightly
 * different descent and every stored run on the case would read as tampered.
 */
import { DEFAULT_FLIGHT_SEED, type FlightConfig } from "../sim/flight";
import { getBody } from "../bodies/catalog";
import type { CelestialBody } from "../bodies/types";
import type { Vehicle } from "../sim/vehicles";
import {
  elevationAt,
  findFlattestPad,
  generateProfile,
  type TerrainProfile,
} from "../terrain/profile";
import { caseVehicle } from "./casebook";
import type { ContingencyCase } from "./types";

/** Same sampling as the authored missions, so the ground reads the same. */
const SAMPLE_COUNT = 900;
const SAMPLE_SPACING_M = 6;

/** How far to one side of the pad the vehicle starts, m. */
const START_OFFSET_M = 160;

export interface ContingencyPlan {
  readonly entry: ContingencyCase;
  readonly body: CelestialBody;
  /** The vehicle as loaded for this case — the tank may be part-filled. */
  readonly vehicle: Vehicle;
  readonly terrain: TerrainProfile;
  readonly startAltitude_m: number;
  readonly startDownrange_m: number;
  readonly targetX_m: number;
}

export function planContingency(entry: ContingencyCase): ContingencyPlan {
  const terrain = generateProfile({
    id: `${entry.id}-terrain`,
    name: entry.site,
    bodyId: entry.bodyId,
    seed: entry.seed,
    sampleCount: SAMPLE_COUNT,
    sampleSpacing_m: SAMPLE_SPACING_M,
    relief_m: entry.relief_m,
    roughness: entry.roughness,
  });

  const vehicle = caseVehicle(entry);
  const pad = findFlattestPad(
    terrain,
    vehicle.gear.span_m * 3,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.35,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.65
  );

  const startX = pad.centerX_m - START_OFFSET_M;
  // `startAltitude_m` in a case means "above the landing site", because that
  // is the reading the case's trigger altitudes are quoted against. The
  // simulation measures clearance above whatever ground is directly beneath,
  // so a start point in a valley below the pad has to have the difference
  // added back or the descent ends below the target — the same correction the
  // authored missions make, and the reason a fault triggered at 60 m fires
  // where the case says it does.
  const startAltitude_m = Math.max(
    60,
    entry.startAltitude_m + elevationAt(terrain, pad.centerX_m) - elevationAt(terrain, startX)
  );

  return {
    entry,
    body: getBody(entry.bodyId),
    vehicle,
    terrain,
    startAltitude_m,
    startDownrange_m: startX,
    targetX_m: pad.centerX_m,
  };
}

/** The flight configuration for a plan. One builder, four consumers. */
export function configForPlan(
  plan: ContingencyPlan,
  seed = DEFAULT_FLIGHT_SEED
): FlightConfig {
  return {
    body: plan.body,
    vehicle: plan.vehicle,
    terrain: plan.terrain,
    startAltitude_m: plan.startAltitude_m,
    startDownrange_m: plan.startDownrange_m,
    startVelocityX_ms: plan.entry.startVelocityX_ms,
    startVelocityY_ms: plan.entry.startVelocityY_ms,
    startAngle_rad: 0,
    targetX_m: plan.targetX_m,
    seed,
  };
}
