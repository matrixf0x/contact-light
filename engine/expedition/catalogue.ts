/**
 * The catalogue as something you can browse and rank.
 *
 * `engine/bodies/catalog.ts` holds twenty-seven real worlds and six of them
 * have an authored mission. This module turns the other twenty-one into
 * content by pairing every body with every vehicle in the roster and reporting
 * what the physics allows.
 *
 * Ordering matters as much as listing. PLAN.md §4.3 asks for a tour of the
 * catalogue "ordered by the measured difficulty metric", and the analytic
 * challenge index is the part of that which can be computed fast enough to
 * sort a list while the player holds a key down.
 */
import { BODIES } from "../bodies/catalog";
import type { CelestialBody } from "../bodies/types";
import { VEHICLES } from "../sim/vehicles";
import { assessSuitability } from "./suitability";
import type { BodySurvey, ExpeditionRef, VehicleSuitability } from "./types";

/** How the atlas list is ordered. */
export type AtlasOrder =
  /** Catalogue order: Earth outwards, moons with their planet. */
  | "system"
  /** Easiest flyable pairing first; unreachable bodies last. */
  | "challenge";

/**
 * Surveys are memoised.
 *
 * A survey is five closed-form assessments, so the whole catalogue costs about
 * a hundred and thirty-five of them — microseconds, but microseconds paid on
 * every cursor move through a list of twenty-seven. The result is a pure
 * function of compiled-in constants, so caching it can never go stale.
 */
const surveys = new Map<string, BodySurvey>();

/** Assess every vehicle against one body. */
export function surveyBody(body: CelestialBody): BodySurvey {
  const cached = surveys.get(body.id);
  if (cached) return cached;

  const suitability = VEHICLES.map((vehicle) => assessSuitability(body, vehicle));

  let easiest: VehicleSuitability | null = null;
  let viableCount = 0;
  for (const entry of suitability) {
    if (entry.verdict === "impossible") continue;
    if (entry.verdict === "viable") viableCount += 1;
    if (easiest === null || entry.challenge < easiest.challenge) easiest = entry;
  }

  const survey: BodySurvey = {
    body,
    suitability,
    easiest,
    viableCount,
    unreachable: easiest === null,
  };
  surveys.set(body.id, survey);
  return survey;
}

/** Every body in the catalogue, surveyed. */
export function surveyCatalogue(): readonly BodySurvey[] {
  return BODIES.map(surveyBody);
}

/**
 * The catalogue in list order.
 *
 * Challenge order puts the unreachable bodies at the end rather than dropping
 * them: a world you cannot land on is still a world with real numbers, and the
 * reason it is unreachable is the thing worth reading.
 */
export function atlasOrder(order: AtlasOrder): readonly BodySurvey[] {
  const surveyed = surveyCatalogue();
  if (order === "system") return surveyed;

  return [...surveyed].sort((a, b) => {
    if (a.unreachable !== b.unreachable) return a.unreachable ? 1 : -1;
    const left = a.easiest?.challenge ?? 1;
    const right = b.easiest?.challenge ?? 1;
    if (left !== right) return left - right;
    // Same challenge to three decimals happens between sibling ice moons;
    // fall back to catalogue position so the list never reshuffles itself.
    return BODIES.indexOf(a.body) - BODIES.indexOf(b.body);
  });
}

/**
 * Every pairing that can actually be flown, easiest first.
 *
 * This is the pool the daily pick draws from, so it must be deterministic and
 * must not contain a pairing the solver would refuse.
 */
export function flyablePairings(): readonly VehicleSuitability[] {
  const flyable: VehicleSuitability[] = [];
  for (const survey of surveyCatalogue()) {
    for (const entry of survey.suitability) {
      if (entry.verdict !== "impossible") flyable.push(entry);
    }
  }
  return flyable.sort((a, b) => {
    if (a.challenge !== b.challenge) return a.challenge - b.challenge;
    // Ids are stable and unique per pairing, so this tiebreak is total.
    return a.bodyId < b.bodyId ? -1 : a.bodyId > b.bodyId ? 1 : a.vehicleId < b.vehicleId ? -1 : 1;
  });
}

/** The suitability of one pairing, by id. Null when either id is unknown. */
export function suitabilityFor(bodyId: string, vehicleId: string): VehicleSuitability | null {
  const body = BODIES.find((b) => b.id === bodyId);
  if (!body) return null;
  const survey = surveyBody(body);
  return survey.suitability.find((entry) => entry.vehicleId === vehicleId) ?? null;
}

/** A pairing as an expedition reference, given a terrain seed. */
export function refFor(suitability: VehicleSuitability, seed: number): ExpeditionRef {
  return { bodyId: suitability.bodyId, vehicleId: suitability.vehicleId, seed: seed >>> 0 };
}
