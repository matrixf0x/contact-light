/**
 * The physical environment at a point above a real body.
 *
 * These are the four functions the flight model asks about the world every
 * tick. All of them are closed-form and use the deterministic kernel, so they
 * are bit-identical on every platform.
 */
import { exp, sqrt } from "../sim/physics";
import type { CelestialBody } from "./types";

/**
 * Gravitational acceleration at altitude, m/s².
 *
 * `g(h) = g0 · (R / (R + h))²`. Constant-g would be fine on Earth at aircraft
 * altitudes, but this game flies a meaningful fraction of a body radius on
 * Phobos and Bennu, where the falloff dominates the whole descent.
 */
export function gravityAt(body: CelestialBody, altitude_m: number): number {
  const r = body.meanRadius_m;
  const ratio = r / (r + altitude_m);
  return body.surfaceGravity_ms2 * ratio * ratio;
}

/**
 * Atmospheric density at altitude, kg/m³.
 *
 * Barometric: `ρ(h) = ρ0 · e^(-h/H)`. Airless bodies return exactly 0, so the
 * drag term vanishes rather than contributing rounding noise.
 */
export function densityAt(body: CelestialBody, altitude_m: number): number {
  const atmosphere = body.atmosphere;
  if (atmosphere === null) return 0;
  if (altitude_m <= 0) return atmosphere.surfaceDensity_kgm3;
  return atmosphere.surfaceDensity_kgm3 * exp(-altitude_m / atmosphere.scaleHeight_m);
}

/**
 * Drag force magnitude, newtons.
 *
 * `F = ½ · ρ · v² · Cd · A`. Returns 0 on airless bodies.
 */
export function dragForceAt(
  body: CelestialBody,
  altitude_m: number,
  speed_ms: number,
  dragCoefficient: number,
  referenceArea_m2: number
): number {
  const rho = densityAt(body, altitude_m);
  if (rho === 0) return 0;
  return 0.5 * rho * speed_ms * speed_ms * dragCoefficient * referenceArea_m2;
}

/**
 * Escape velocity from the surface, m/s.
 *
 * `v = sqrt(2 · g0 · R)`. On Phobos this is about 11 m/s — slower than a
 * person can throw, which is exactly why anchoring is a different game to
 * landing.
 */
export function escapeVelocity(body: CelestialBody): number {
  return sqrt(2 * body.surfaceGravity_ms2 * body.meanRadius_m);
}

/**
 * Circular orbital velocity just above the surface, m/s.
 *
 * Used by the UI to warn when a horizontal burn is about to put you into orbit
 * instead of onto the ground — a real hazard on Enceladus and the small bodies.
 */
export function surfaceOrbitalVelocity(body: CelestialBody): number {
  return sqrt(body.surfaceGravity_ms2 * body.meanRadius_m);
}

/**
 * Terminal velocity at a given altitude, m/s, or null where there is no air.
 *
 * On Titan this is slow enough to survive unpowered; on Mars it is nowhere
 * near. Feeds the mission briefing so the player knows what the air will and
 * will not do for them.
 */
export function terminalVelocity(
  body: CelestialBody,
  altitude_m: number,
  mass_kg: number,
  dragCoefficient: number,
  referenceArea_m2: number
): number | null {
  const rho = densityAt(body, altitude_m);
  if (rho === 0) return null;
  const weight = mass_kg * gravityAt(body, altitude_m);
  return sqrt((2 * weight) / (rho * dragCoefficient * referenceArea_m2));
}
