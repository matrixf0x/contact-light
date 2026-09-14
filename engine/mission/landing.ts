/**
 * What happened when you touched the ground.
 *
 * Three outcomes, not two. A hard landing is survivable but damaged and scores
 * lower — partial success keeps the loop warm rather than sending the player
 * straight back to the start, which is the difference between "one more go"
 * and putting the game down.
 */
import { abs } from "./util";
import type { LandingGear } from "../sim/vehicles";

export type LandingGrade = "clean" | "hard" | "crash";

/** The instant of first contact, as measured by the sim. */
export interface TouchdownState {
  /** Downward speed at contact, m/s. Positive = descending. */
  readonly verticalSpeed_ms: number;
  /** Lateral speed at contact, m/s, unsigned. */
  readonly horizontalSpeed_ms: number;
  /** Tilt from local vertical at contact, radians, unsigned. */
  readonly tilt_rad: number;
  /** Local ground slope under the footprint, radians, unsigned. */
  readonly slope_rad: number;
}

export interface LandingResult {
  readonly grade: LandingGrade;
  /** Every limit that was exceeded, for an honest post-landing readout. */
  readonly failures: readonly string[];
  /** Worst limit usage across all checks, where 1.0 is exactly at the limit. */
  readonly worstMargin: number;
}

/**
 * Anything beyond this multiple of a gear limit destroys the vehicle.
 *
 * Below it the struts deform, the lander survives, and the mission is scored
 * as a hard landing. Real gear has this kind of margin: Apollo's legs were
 * rated for 3 m/s but tested well beyond it.
 */
const CRASH_FACTOR = 2.0;

/**
 * Grade a touchdown against the vehicle's real gear limits.
 *
 * Tilt is measured against the *local slope*, not against global vertical —
 * setting down square on a 10° hillside is fine; setting down 10° off-vertical
 * on flat ground is not.
 */
export function evaluateLanding(
  touchdown: TouchdownState,
  gear: LandingGear
): LandingResult {
  const failures: string[] = [];
  let worst = 0;

  const check = (value: number, limit: number, label: string): void => {
    const ratio = value / limit;
    if (ratio > worst) worst = ratio;
    if (ratio > 1) {
      failures.push(
        `${label}: ${value.toFixed(2)} exceeds ${limit.toFixed(2)}`
      );
    }
  };

  check(abs(touchdown.verticalSpeed_ms), gear.maxVerticalSpeed_ms, "vertical speed");
  check(
    abs(touchdown.horizontalSpeed_ms),
    gear.maxHorizontalSpeed_ms,
    "horizontal speed"
  );

  // Tilt relative to the surface the pads actually rest on.
  const relativeTilt = abs(touchdown.tilt_rad - touchdown.slope_rad);
  check(relativeTilt, gear.maxTilt_rad, "tilt");

  let grade: LandingGrade;
  if (failures.length === 0) {
    grade = "clean";
  } else if (worst > CRASH_FACTOR) {
    grade = "crash";
  } else {
    grade = "hard";
  }

  return { grade, failures, worstMargin: worst };
}

/**
 * Landing score, 0-1000.
 *
 * Rewards what a real descent optimises for: arriving gently, arriving
 * accurately, and arriving with propellant still in the tank. Par is supplied
 * by the solver, so the fuel term measures you against the optimal burn rather
 * than an arbitrary constant.
 */
export function scoreLanding(
  result: LandingResult,
  touchdown: TouchdownState,
  gear: LandingGear,
  propellantRemaining_kg: number,
  parPropellantRemaining_kg: number,
  distanceFromTarget_m: number
): number {
  if (result.grade === "crash") return 0;

  // Softness: 1.0 for a feather, 0 at the gear limit.
  const softness = 1 - Math.min(1, abs(touchdown.verticalSpeed_ms) / gear.maxVerticalSpeed_ms);

  // Fuel: 1.0 when you match the optimal burn, less when you waste propellant.
  const fuel =
    parPropellantRemaining_kg > 0
      ? Math.min(1, propellantRemaining_kg / parPropellantRemaining_kg)
      : 0;

  // Accuracy: full marks inside the footprint span, decaying over 100 m.
  const accuracy = Math.max(0, 1 - Math.max(0, distanceFromTarget_m - gear.span_m) / 100);

  const base = 400 * softness + 400 * fuel + 200 * accuracy;
  return Math.round(result.grade === "hard" ? base * 0.5 : base);
}
