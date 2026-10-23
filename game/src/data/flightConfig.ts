/**
 * Mission to flight configuration.
 *
 * One place builds the `FlightConfig`, because four different things now need
 * the identical one: the live flight, the solver that sets its par, the
 * verifier that re-flies a stored journal, and the debrief that samples both.
 * If any of them built a config that differed by a single field the tick hashes
 * would diverge and every stored run on that mission would read as tampered.
 */
import { DEFAULT_FLIGHT_SEED, type FlightConfig } from "@engine/sim/flight";
import type { Mission } from "./missions";

/**
 * The seed every run of every mission uses.
 *
 * Fixed rather than random: two pilots flying the same mission must be flying
 * the same mission, or the leaderboard is meaningless. Re-exported from the
 * engine rather than written again here, because the expedition certifier
 * flies its descents with the same constant — two copies of it would one day
 * be two different numbers, and every stored run would read as tampered.
 */
export const MISSION_SEED = DEFAULT_FLIGHT_SEED;

export function flightConfigFor(mission: Mission, seed = MISSION_SEED): FlightConfig {
  // Element 0 of `surveyWaypoints` is `targetX_m` itself (see `Mission`), so
  // only the rest goes to the sim as the queue of hops still to fly.
  const laterHops = mission.surveyWaypoints?.slice(1).map((w) => w.targetX_m);

  return {
    body: mission.body,
    vehicle: mission.vehicle,
    terrain: mission.terrain,
    startAltitude_m: mission.startAltitude_m,
    startDownrange_m: mission.startDownrange_m,
    startVelocityX_ms: mission.startVelocityX_ms,
    startVelocityY_ms: mission.startVelocityY_ms,
    startAngle_rad: 0,
    targetX_m: mission.targetX_m,
    ...(laterHops && laterHops.length > 0 ? { surveyWaypoints_m: laterHops } : {}),
    seed,
  };
}
