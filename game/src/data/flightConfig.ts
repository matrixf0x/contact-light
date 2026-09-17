/**
 * Mission to flight configuration.
 *
 * One place builds the `FlightConfig`, because four different things now need
 * the identical one: the live flight, the solver that sets its par, the
 * verifier that re-flies a stored journal, and the debrief that samples both.
 * If any of them built a config that differed by a single field the tick hashes
 * would diverge and every stored run on that mission would read as tampered.
 */
import type { FlightConfig } from "@engine/sim/flight";
import type { Mission } from "./missions";

/**
 * The seed every run of every mission uses.
 *
 * Fixed rather than random: two pilots flying the same mission must be flying
 * the same mission, or the leaderboard is meaningless. Randomised starts belong
 * to the daily challenge, which will carry its own seed in the record.
 */
export const MISSION_SEED = 20260915;

export function flightConfigFor(mission: Mission, seed = MISSION_SEED): FlightConfig {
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
    seed,
  };
}
