/**
 * Types for the real-body catalogue.
 *
 * Everything here is a measured physical quantity with a citable source, not a
 * tuning knob. Difficulty in Contact Light comes from the solar system actually
 * being like this — Titan really does have thicker air than Earth at a seventh
 * of the gravity, and Phobos really is so weak you can throw a rock off it.
 *
 * Units are SI and are named in every field, because mixing km and m in a
 * gravity model is the classic way to lose a lander.
 */

/** How well a given body's numbers are actually known. Surfaced in the UI. */
export type DataQuality =
  /** Directly measured by a lander, orbiter or radar. */
  | "measured"
  /** Derived from measured mass and radius via standard relations. */
  | "derived"
  /** Modelled — published estimate with real uncertainty. Labelled in-game. */
  | "modeled";

export interface Atmosphere {
  /** Density at the surface reference level. */
  readonly surfaceDensity_kgm3: number;
  /**
   * Barometric scale height: the altitude over which density falls by 1/e.
   * Titan's is huge because the gas is cold and the gravity is weak.
   */
  readonly scaleHeight_m: number;
  readonly surfacePressure_Pa: number;
  /** Dominant constituents, for the UI and for the scattering model. */
  readonly composition: string;
  readonly quality: DataQuality;
}

export interface CelestialBody {
  /** Stable key used by missions, saves and replays. Never localised. */
  readonly id: string;
  /** Display name, IAU form. */
  readonly name: string;
  /** Parent system, for campaign grouping: "Earth", "Mars", "Jupiter"... */
  readonly system: string;
  readonly meanRadius_m: number;
  /** Gravitational acceleration at the reference surface. */
  readonly surfaceGravity_ms2: number;
  /** Null for airless bodies — the drag term then vanishes exactly. */
  readonly atmosphere: Atmosphere | null;
  readonly surfaceTemperature_K: number;
  /** Geometric albedo. Enceladus ~0.81; comet 67P ~0.06. Drives lighting. */
  readonly albedo: number;
  /** Sidereal rotation period in seconds. Negative = retrograde. */
  readonly rotationPeriod_s: number;
  readonly quality: DataQuality;
  /** Where the numbers came from. Rendered on the in-game data-credits screen. */
  readonly source: string;
  /** One line of why this body is interesting to fly. */
  readonly flightNote: string;
}
