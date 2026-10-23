/**
 * Expeditions as missions.
 *
 * `engine/expedition/` derives a flyable descent for any body in the
 * catalogue. This module dresses one as a `Mission` so the rest of the game
 * needs no idea that it was not authored: the briefing, the flight, the result,
 * the debrief and the flight log all take a mission id and a `Mission`, and an
 * expedition satisfies both.
 *
 * The id carries everything (`xp:<body>:<vehicle>:<seed>`), so a run stored
 * last week rebuilds its exact ground today. Nothing about an expedition is
 * persisted beyond that string.
 */
import {
  decodeExpeditionId,
  encodeExpeditionId,
  planExpedition,
  type ExpeditionPlan,
  type ExpeditionRef,
} from "@engine/expedition";
import type { Mission } from "./missions";

/**
 * Plans and missions are cached together, keyed by canonical id.
 *
 * Building one means generating nine hundred terrain samples and searching
 * them for a pad. Cheap, but not free, and the atlas asks for the same
 * expedition every time the cursor passes over it.
 */
const plans = new Map<string, ExpeditionPlan>();
const missions = new Map<string, Mission>();

/**
 * The canonical id for a reference.
 *
 * Two id strings can name the same expedition — base-36 tolerates leading
 * zeroes — and if the mission's own id differed from the one the flight log
 * stored, `bestRunFor(mission.id)` would silently find nothing.
 */
function canonical(ref: ExpeditionRef): string {
  return encodeExpeditionId(ref);
}

/** The plan for an expedition id, or null if the id is not one. */
export function expeditionPlan(id: string): ExpeditionPlan | null {
  const ref = decodeExpeditionId(id);
  if (!ref) return null;
  return planFor(ref);
}

/** The plan for a reference. Cached. */
export function planFor(ref: ExpeditionRef): ExpeditionPlan {
  const key = canonical(ref);
  const cached = plans.get(key);
  if (cached) return cached;

  const plan = planExpedition(ref);
  plans.set(key, plan);
  return plan;
}

/**
 * The mission for an expedition id, or null if the id is not a valid one.
 *
 * Null rather than a throw: `getMission` is handed ids that came out of
 * `localStorage`, and a body or vehicle a later build dropped must read as
 * "not in this build" rather than taking the screen down.
 */
export function expeditionMission(id: string): Mission | null {
  const ref = decodeExpeditionId(id);
  if (!ref) return null;
  return missionFor(ref);
}

/** The mission for a reference. Cached alongside its plan. */
export function missionFor(ref: ExpeditionRef): Mission {
  const key = canonical(ref);
  const cached = missions.get(key);
  if (cached) return cached;

  const plan = planFor(ref);
  // `exactOptionalPropertyTypes` means an optional field cannot be assigned
  // `undefined` explicitly — it has to be absent — so the cargo key is
  // spread in only when there is cargo, rather than always set.
  const cargoMass_kg = ref.cargoMass_kg && ref.cargoMass_kg > 0 ? ref.cargoMass_kg : null;
  const mission: Mission = {
    id: key,
    // The pairing is the identity of an expedition, so it is the title. The
    // site tag goes in `site`, where the briefing already prints it beside
    // the body name. A cargo load changes what is actually being flown, so
    // it earns a place in the title rather than staying implicit in the mass.
    name: cargoMass_kg
      ? `${plan.vehicle.name} on ${plan.body.name}, +${cargoMass_kg} kg cargo`
      : `${plan.vehicle.name} on ${plan.body.name}`,
    site: plan.siteName,
    body: plan.body,
    vehicle: plan.vehicle,
    terrain: plan.terrain,
    startAltitude_m: plan.startAltitude_m,
    startVelocityX_ms: plan.startVelocityX_ms,
    startVelocityY_ms: plan.startVelocityY_ms,
    startDownrange_m: plan.startDownrange_m,
    targetX_m: plan.targetX_m,
    brief: plan.brief,
    ...(cargoMass_kg ? { cargoMass_kg } : {}),
  };
  missions.set(key, mission);
  return mission;
}

/** The mission id for a reference, without building the mission. */
export function expeditionIdFor(ref: ExpeditionRef): string {
  return canonical(ref);
}

/**
 * True when this id names an expedition this build can rebuild.
 *
 * Deliberately cheap: it decodes the id and checks the two catalogue
 * lookups, and does not generate terrain. The flight log calls it once per
 * stored record before it will list one.
 */
export function isKnownExpeditionId(id: string): boolean {
  return decodeExpeditionId(id) !== null;
}
