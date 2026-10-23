/**
 * Turning a reference into a descent.
 *
 * `descent.ts` says how far up to start and how fast; this module puts ground
 * under it. That means a terrain profile, a pad on the flattest stretch of it,
 * and a start position off to one side so there is always a translation to
 * fly — the same construction `game/src/data/missions.ts` does by hand for the
 * six authored missions, derived instead of typed.
 *
 * Determinism is the whole contract. `plan(ref)` must return the identical
 * descent for the identical reference on every platform and in every session,
 * because the flight log stores only the reference and replays the journal
 * against whatever this function rebuilds. One changed constant here
 * invalidates every stored expedition run, which is why the constants live in
 * `descent.ts` behind a named export rather than being written inline.
 */
import { getBody } from "../bodies/catalog";
import { clamp } from "../mission/util";
import { getVehicle, withCargo } from "../sim/vehicles";
import {
  elevationAt,
  findFlattestPad,
  generateProfile,
  type TerrainProfile,
} from "../terrain/profile";
import { descentProfileFor } from "./descent";
import { seedTag } from "./identity";
import { assessSuitability } from "./suitability";
import type { ExpeditionPlan, ExpeditionRef, VehicleSuitability } from "./types";

/**
 * Terrain samples per profile.
 *
 * Nine hundred matches the authored missions. Spacing is derived from the
 * descent's own scale below, so the map is always a few times wider than the
 * crossrange rather than being a fixed number of metres that happens to suit
 * the Moon.
 */
const SAMPLE_COUNT = 900;

/** Sample spacing as a fraction of start altitude, and its bounds, m. */
const SPACING_ALTITUDE_FRACTION = 1 / 40;
const MIN_SPACING_M = 1.5;
const MAX_SPACING_M = 14;

/**
 * Vertical relief as a fraction of start altitude, and its bounds, m.
 *
 * Note that `generateProfile` sums six octaves starting at this amplitude, so
 * the peak-to-trough range it produces is several times the figure passed in —
 * roughly `2/(1 − roughness)`. A tenth of the start altitude lands the finished
 * terrain at about half the descent height, which is where the six authored
 * missions sit.
 */
const RELIEF_ALTITUDE_FRACTION = 0.09;
const MIN_RELIEF_M = 4;
const MAX_RELIEF_M = 300;

/** Roughness exponent range the generated sites are drawn from. */
const MIN_ROUGHNESS = 0.34;
const MAX_ROUGHNESS = 0.62;

/** Where in the profile the pad may sit, as fractions of its width. */
const PAD_SEARCH_FROM = 0.35;
const PAD_SEARCH_TO = 0.65;

/**
 * Derive a value in [0, 1) from a seed and a channel.
 *
 * One seed has to drive several independent choices — roughness, which side
 * the lander starts on — and re-using it directly would correlate them. The
 * channel number decorrelates them. Integer multiply and xor only, so no host
 * libm and no platform drift.
 */
function channel(seed: number, index: number): number {
  let h = ((seed >>> 0) ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The modelled site's display name. Honest about what it is. */
export function siteNameFor(ref: ExpeditionRef): string {
  return `Survey site ${seedTag(ref.seed)}`;
}

/** The terrain an expedition flies against. */
export function terrainFor(ref: ExpeditionRef, startAltitude_m: number): TerrainProfile {
  const spacing = clamp(
    startAltitude_m * SPACING_ALTITUDE_FRACTION,
    MIN_SPACING_M,
    MAX_SPACING_M
  );
  const relief = clamp(startAltitude_m * RELIEF_ALTITUDE_FRACTION, MIN_RELIEF_M, MAX_RELIEF_M);
  const roughness = MIN_ROUGHNESS + channel(ref.seed, 0) * (MAX_ROUGHNESS - MIN_ROUGHNESS);

  return generateProfile({
    id: `${ref.bodyId}-${seedTag(ref.seed).toLowerCase()}`,
    name: siteNameFor(ref),
    bodyId: ref.bodyId,
    seed: ref.seed >>> 0,
    sampleCount: SAMPLE_COUNT,
    sampleSpacing_m: spacing,
    relief_m: relief,
    roughness,
  });
}

/**
 * Build the plan.
 *
 * Throws on an unknown body or vehicle id, which is the right behaviour for a
 * caller that decoded the id first — `decodeExpeditionId` is the guard, and a
 * reference that got past it and still fails here is a programming error, not
 * stale data.
 */
export function planExpedition(ref: ExpeditionRef): ExpeditionPlan {
  const body = getBody(ref.bodyId);
  // Cargo folds into dry mass before anything downstream reads the vehicle,
  // so the suitability verdict, the descent and the flight the player
  // actually flies all see one heavier vehicle rather than three separate
  // places needing to know cargo exists. See `sim/vehicles.ts#withCargo`.
  const vehicle = withCargo(getVehicle(ref.vehicleId), ref.cargoMass_kg ?? 0);
  const suitability = assessSuitability(body, vehicle);
  const descent = descentProfileFor(body, vehicle);

  // An impossible pairing still gets a plan so the screen can show the ground
  // it would have flown against. `descent.startAltitude_m` is zero there, so
  // fall back to a hull-scaled height rather than starting inside the terrain.
  const designAltitude = descent.startAltitude_m > 0 ? descent.startAltitude_m : vehicle.halfHeight_m * 20;
  const terrain = terrainFor(ref, designAltitude);
  const width = (SAMPLE_COUNT - 1) * terrain.sampleSpacing_m;

  const pad = findFlattestPad(
    terrain,
    vehicle.gear.span_m * 3,
    width * PAD_SEARCH_FROM,
    width * PAD_SEARCH_TO
  );

  // Approach from whichever side the seed says, so re-rolling a site changes
  // the flight and not just the skyline.
  const fromLeft = channel(ref.seed, 1) < 0.5;
  const crossrange = Math.min(descent.crossrange_m, width * 0.3);
  const startX = clamp(
    pad.centerX_m + (fromLeft ? -crossrange : crossrange),
    terrain.sampleSpacing_m * 2,
    width - terrain.sampleSpacing_m * 2
  );

  // The designed altitude is "above the landing site". The simulation measures
  // clearance above whatever ground is directly below the start point, so when
  // the start sits in a hollow below the pad the difference has to be added
  // back — otherwise the descent ends below the target and flies into the
  // rising slope. The authored missions hit exactly this on the Shackleton rim.
  const startClearance = Math.max(
    vehicle.halfHeight_m * 4,
    designAltitude + elevationAt(terrain, pad.centerX_m) - elevationAt(terrain, startX)
  );

  // Aim at the pad from the start: the closing speed that covers the
  // crossrange in the designed descent time. Overshooting it costs propellant
  // to null, undershooting costs propellant to add, and the guidance law
  // handles either — but starting on the nose keeps par honest.
  const closingSpeed =
    descent.descentTime_s > 0 ? (startX < pad.centerX_m ? 1 : -1) * (crossrange / descent.descentTime_s) : 0;

  return {
    ref,
    body,
    vehicle,
    terrain,
    siteName: siteNameFor(ref),
    startAltitude_m: startClearance,
    startDownrange_m: startX,
    startVelocityX_ms: closingSpeed,
    startVelocityY_ms: -descent.entrySpeed_ms,
    targetX_m: pad.centerX_m,
    suitability,
    brief: briefFor(suitability),
  };
}

/**
 * The briefing paragraph, assembled from the verdict.
 *
 * Written from the assessment rather than per body, because there are a
 * hundred and thirty-five pairings and a hand-written line for each would be
 * a hundred and thirty-five chances to say something the physics does not.
 */
export function briefFor(suitability: VehicleSuitability): string {
  const sentences = [suitability.headline + "."];
  for (const note of suitability.notes.slice(0, 2)) sentences.push(note);
  return sentences.join(" ");
}
