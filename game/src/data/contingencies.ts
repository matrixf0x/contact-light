/**
 * Contingencies as missions.
 *
 * `engine/contingency/` plans an anomaly case into a descent. This module
 * dresses one as a `Mission`, exactly as `expeditions.ts` does for a derived
 * world, so the briefing, the flight, the result, the debrief and the flight
 * log need no idea that the vehicle is about to break: they take a mission id
 * and a `Mission`, and a contingency satisfies both.
 *
 * The one thing that must not drift is the flight configuration. `flightConfigFor`
 * builds it from the mission's own fields and `configForPlan` builds it from the
 * plan's, and the mission below copies the plan field for field — so the two are
 * the same config, and a stored run replays against the descent it was flown on.
 */
import {
  configForPlan,
  decodeContingencyId,
  encodeContingencyId,
  getCase,
  planContingency,
  type ContingencyCase,
  type ContingencyPlan,
} from "@engine/contingency";
import type { FlightConfig } from "@engine/sim/flight";
import type { Mission } from "./missions";

/**
 * Plans and missions are cached together, keyed by case id.
 *
 * Planning one means generating nine hundred terrain samples and searching
 * them for a pad. Cheap, but the board asks for the same case every time the
 * cursor passes over it.
 */
const plans = new Map<string, ContingencyPlan>();
const missions = new Map<string, Mission>();

/** The plan for a case. Cached. */
export function planFor(entry: ContingencyCase): ContingencyPlan {
  const cached = plans.get(entry.id);
  if (cached) return cached;

  const plan = planContingency(entry);
  plans.set(entry.id, plan);
  return plan;
}

/** The mission for a case. Cached alongside its plan. */
export function missionFor(entry: ContingencyCase): Mission {
  const cached = missions.get(entry.id);
  if (cached) return cached;

  const plan = planFor(entry);
  const mission: Mission = {
    id: encodeContingencyId(entry.id),
    name: entry.name,
    site: entry.site,
    body: plan.body,
    vehicle: plan.vehicle,
    terrain: plan.terrain,
    startAltitude_m: plan.startAltitude_m,
    startVelocityX_ms: entry.startVelocityX_ms,
    startVelocityY_ms: entry.startVelocityY_ms,
    startDownrange_m: plan.startDownrange_m,
    targetX_m: plan.targetX_m,
    brief: entry.brief,
  };
  missions.set(entry.id, mission);
  return mission;
}

/**
 * The mission for a contingency id, or null if the id is not one.
 *
 * Null rather than a throw: `getMission` is handed ids that came out of
 * `localStorage`, and a case a later build dropped has to read as "not in this
 * build" rather than taking the screen down.
 */
export function contingencyMission(id: string): Mission | null {
  const caseId = decodeContingencyId(id);
  if (caseId === null) return null;
  return missionFor(getCase(caseId));
}

/** The case behind a mission id, or null when the id is not a contingency. */
export function contingencyCaseFor(id: string): ContingencyCase | null {
  const caseId = decodeContingencyId(id);
  if (caseId === null) return null;
  return getCase(caseId);
}

/** The mission id for a case, without building the mission. */
export function contingencyIdFor(entry: ContingencyCase): string {
  return encodeContingencyId(entry.id);
}

/**
 * True when this id names a contingency this build can rebuild.
 *
 * Deliberately cheap: it decodes the id and checks the casebook, and does not
 * generate terrain. The flight log calls it once per stored record before it
 * will list one.
 */
export function isKnownContingencyId(id: string): boolean {
  return decodeContingencyId(id) !== null;
}

/**
 * The flight configuration for a case, straight from the engine's planner.
 *
 * Used by the board to compute the fault-free par. It goes through the engine
 * rather than through `flightConfigFor` so there is one definition of "the
 * descent this case is", and the board cannot quote a par for a descent that
 * differs from the one the flight screen will fly.
 */
export function contingencyConfig(entry: ContingencyCase): FlightConfig {
  return configForPlan(planFor(entry));
}
