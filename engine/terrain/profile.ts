/**
 * Terrain as a 1D elevation profile.
 *
 * The game is a 2D side view, which is a huge advantage: we never need a
 * planet, only a cross-section through one. A great-circle profile cut from a
 * real DEM (LRO LOLA for Luna, MGS MOLA for Mars) is a few thousand int16
 * samples — about 8 KB per site — so hundreds of real landing sites fit in a
 * couple of megabytes.
 *
 * This module defines the shape of that data and provides a stand-in generator
 * for sites whose DEM has not been imported yet. The generator is seeded and
 * conditioned on a measured roughness value, so swapping in the real profile
 * later changes the numbers without changing any code.
 */
import { atan2, sin } from "../sim/physics";

export interface TerrainProfile {
  /** Stable id, e.g. "luna-tranquillitatis". */
  readonly id: string;
  /** Display name, using IAU nomenclature where it exists. */
  readonly name: string;
  /** Body this profile belongs to. */
  readonly bodyId: string;
  /** Horizontal spacing between samples, m. */
  readonly sampleSpacing_m: number;
  /** Elevation above the local reference, m. One per sample. */
  readonly elevations_m: readonly number[];
  /** True once the samples come from a real digital elevation model. */
  readonly measured: boolean;
  /** Provenance for the in-game data credits. */
  readonly source: string;
}

/** A flat pad the mission can designate as the target. */
export interface LandingPad {
  readonly centerX_m: number;
  readonly width_m: number;
}

/** Total width of the profile, m. */
export function profileWidth(profile: TerrainProfile): number {
  return (profile.elevations_m.length - 1) * profile.sampleSpacing_m;
}

/**
 * Ground elevation at a horizontal position, linearly interpolated.
 *
 * Linear rather than smooth on purpose: the physics uses a chain of straight
 * segments, so the renderer and the collision shape must agree exactly or the
 * lander will appear to touch down above or below the visible surface.
 */
export function elevationAt(profile: TerrainProfile, x_m: number): number {
  const samples = profile.elevations_m;
  if (samples.length === 0) return 0;

  const position = x_m / profile.sampleSpacing_m;
  if (position <= 0) return samples[0] as number;
  if (position >= samples.length - 1) return samples[samples.length - 1] as number;

  const index = Math.floor(position);
  const fraction = position - index;
  const a = samples[index] as number;
  const b = samples[index + 1] as number;
  return a + (b - a) * fraction;
}

/**
 * Ground slope at a horizontal position, radians.
 *
 * Landing evaluation compares the vehicle's tilt against this, not against
 * global vertical — setting down square on a hillside is fine, setting down
 * crooked on a plain is not.
 */
export function slopeAt(profile: TerrainProfile, x_m: number): number {
  const spacing = profile.sampleSpacing_m;
  const left = elevationAt(profile, x_m - spacing * 0.5);
  const right = elevationAt(profile, x_m + spacing * 0.5);
  // atan is unnecessary for small slopes and this feeds a comparison, but the
  // exact angle matters on a 20° crater wall, so use the real thing — from the
  // deterministic kernel, because this value grades every touchdown and the
  // host libm's atan2 differs in the last bits between ARM64 and x86-64.
  return atan2(right - left, spacing);
}

/**
 * Find the flattest stretch wide enough to take the vehicle.
 *
 * Used to place a landing pad automatically on a generated profile, and to
 * suggest a target on a real one.
 */
export function findFlattestPad(
  profile: TerrainProfile,
  width_m: number,
  searchFrom_m = 0,
  searchTo_m = profileWidth(profile)
): LandingPad {
  const spacing = profile.sampleSpacing_m;
  const span = Math.max(1, Math.round(width_m / spacing));

  let bestCenter = (searchFrom_m + searchTo_m) / 2;
  let bestRoughness = Infinity;

  const first = Math.max(0, Math.floor(searchFrom_m / spacing));
  const last = Math.min(profile.elevations_m.length - span - 1, Math.floor(searchTo_m / spacing));

  for (let i = first; i <= last; i++) {
    let low = Infinity;
    let high = -Infinity;
    for (let j = i; j <= i + span; j++) {
      const e = profile.elevations_m[j] as number;
      if (e < low) low = e;
      if (e > high) high = e;
    }
    const roughness = high - low;
    if (roughness < bestRoughness) {
      bestRoughness = roughness;
      bestCenter = (i + span / 2) * spacing;
    }
  }

  return { centerX_m: bestCenter, width_m };
}

/** Deterministic 32-bit hash, used to seed the stand-in generator. */
function hash(seed: number, index: number): number {
  let h = (seed ^ (index * 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface GenerateOptions {
  readonly id: string;
  readonly name: string;
  readonly bodyId: string;
  readonly seed: number;
  readonly sampleCount: number;
  readonly sampleSpacing_m: number;
  /**
   * Vertical relief, m — the peak-to-trough scale of the terrain.
   *
   * Real values per body come from the DEM. Luna's maria are almost flat;
   * Miranda has a 20 km cliff.
   */
  readonly relief_m: number;
  /**
   * Roughness exponent, 0-1. Lower is smoother.
   *
   * On real terrain this is the fitted Hurst exponent, so sub-DEM detail is
   * statistically faithful rather than invented.
   */
  readonly roughness: number;
}

/**
 * Generate a stand-in profile.
 *
 * Fractal sum of sines: cheap, deterministic, and produces the ridge-and-basin
 * character of cratered terrain well enough to fly against. Marked
 * `measured: false` so the UI can say plainly that this site is modelled — the
 * honesty rule in REALISM.md.
 */
export function generateProfile(options: GenerateOptions): TerrainProfile {
  const { sampleCount, sampleSpacing_m, relief_m, roughness, seed } = options;
  const elevations: number[] = new Array(sampleCount);

  const octaves = 6;
  for (let i = 0; i < sampleCount; i++) {
    const x = i / sampleCount;
    let height = 0;
    let amplitude = relief_m;
    let frequency = 2;

    for (let octave = 0; octave < octaves; octave++) {
      const phase = hash(seed, octave) * 6.283185307179586;
      height += sin(x * frequency * 6.283185307179586 + phase) * amplitude;
      amplitude *= roughness;
      frequency *= 2.17; // non-integer so octaves do not line up into a pattern
    }
    elevations[i] = height;
  }

  // Normalise so the lowest point sits at zero — missions measure altitude
  // above the local surface, not above an arbitrary datum.
  let lowest = Infinity;
  for (const e of elevations) if (e < lowest) lowest = e;
  for (let i = 0; i < elevations.length; i++) {
    elevations[i] = (elevations[i] as number) - lowest;
  }

  return {
    id: options.id,
    name: options.name,
    bodyId: options.bodyId,
    sampleSpacing_m,
    elevations_m: elevations,
    measured: false,
    source: "Modelled terrain — real DEM import pending (see REALISM.md §1)",
  };
}

/** A perfectly flat profile, for tutorials and for testing. */
export function flatProfile(
  id: string,
  bodyId: string,
  sampleCount: number,
  sampleSpacing_m: number
): TerrainProfile {
  return {
    id,
    name: "Flat plain",
    bodyId,
    sampleSpacing_m,
    elevations_m: new Array(sampleCount).fill(0),
    measured: false,
    source: "Synthetic flat reference surface",
  };
}
