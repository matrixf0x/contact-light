/**
 * Rating a run against par.
 *
 * Three stars, and every one of them is earned against a number the solver
 * actually achieved on this exact mission rather than against a constant. That
 * is the difference between a rating that means "you flew this well" and one
 * that means "this body happens to be forgiving".
 *
 * The notes matter as much as the count. A player who gets two stars should be
 * told which third they missed and by how much, in the units they were already
 * reading during the descent — that is what turns a retry into a plan.
 */
import { abs } from "./util";
import type { LandingGrade } from "./landing";
import type { LandingGear } from "../sim/vehicles";

export type StarCount = 0 | 1 | 2 | 3;

/** The solver's result, reduced to what a rating needs. */
export interface MissionPar {
  readonly propellantRemaining_kg: number;
  readonly time_s: number;
  readonly feasible: boolean;
}

/** The pilot's result, reduced to the same. */
export interface RunPerformance {
  readonly grade: LandingGrade | "none";
  readonly propellantRemaining_kg: number;
  readonly time_s: number;
  readonly missDistance_m: number;
  readonly verticalSpeed_ms: number;
}

export interface RunRating {
  readonly stars: StarCount;
  /** Short headline, already capitalised for display. */
  readonly label: string;
  /** One line per star earned or missed, phrased for the player. */
  readonly notes: readonly string[];
  /** Propellant remaining as a fraction of par. 1.0 means you matched it. */
  readonly fuelRatio: number;
  /** Descent time as a fraction of par. Below 1.0 means you were quicker. */
  readonly timeRatio: number;
}

/**
 * Fraction of par propellant that still counts as flying efficiently.
 *
 * The solver flies the same guidance law every time and never fumbles the
 * lever, so demanding 100% of par would make the third star a matter of luck.
 * Eighty per cent is reachable by a pilot who ignites near the right altitude
 * and does not hover.
 */
const FUEL_STAR_THRESHOLD = 0.8;

/** How far outside the footpad span still counts as landing on the pad. */
const PAD_TOLERANCE = 1.5;

/**
 * Rate a run.
 *
 * Star one is arriving alive, star two is arriving intact, star three is
 * arriving intact, on the pad, with propellant to spare. They are cumulative
 * on purpose: a pilot who lands hard on the pad should not out-rank one who
 * lands cleanly beside it, because the gear is the thing that ends missions.
 */
export function rateRun(
  par: MissionPar,
  run: RunPerformance,
  gear: LandingGear
): RunRating {
  const fuelRatio =
    par.propellantRemaining_kg > 0 ? run.propellantRemaining_kg / par.propellantRemaining_kg : 0;
  const timeRatio = par.time_s > 0 ? run.time_s / par.time_s : 0;

  if (run.grade === "crash" || run.grade === "none") {
    return {
      stars: 0,
      label: "Vehicle lost",
      notes: [
        run.grade === "none"
          ? "The descent never reached the surface."
          : `Touchdown at ${abs(run.verticalSpeed_ms).toFixed(1)} m/s against a ${gear.maxVerticalSpeed_ms} m/s gear rating.`,
      ],
      fuelRatio,
      timeRatio,
    };
  }

  const notes: string[] = [];
  let stars: StarCount = 1;
  notes.push(
    `Touchdown at ${abs(run.verticalSpeed_ms).toFixed(2)} m/s, gear rated ${gear.maxVerticalSpeed_ms} m/s.`
  );

  if (run.grade === "clean") {
    stars = 2;
    notes.push("Every gear limit respected — the vehicle would fly again.");
  } else {
    notes.push("Struts deformed. Survivable, but the vehicle is finished.");
  }

  const onPad = run.missDistance_m <= gear.span_m * PAD_TOLERANCE;
  const efficient = fuelRatio >= FUEL_STAR_THRESHOLD;

  if (stars === 2 && onPad && efficient && par.feasible) {
    stars = 3;
    notes.push(
      `On the pad with ${run.propellantRemaining_kg.toFixed(0)} kg left — ${(fuelRatio * 100).toFixed(0)}% of par.`
    );
  } else if (stars === 2) {
    if (!onPad) {
      notes.push(
        `Third star needs the pad: you stopped ${run.missDistance_m.toFixed(0)} m out, the footprint is ${gear.span_m} m.`
      );
    } else if (!efficient) {
      const needed = par.propellantRemaining_kg * FUEL_STAR_THRESHOLD;
      notes.push(
        `Third star needs ${needed.toFixed(0)} kg left; you had ${run.propellantRemaining_kg.toFixed(0)} kg. Ignite later and stop hovering.`
      );
    }
  }

  return {
    stars,
    label: LABELS[stars],
    notes,
    fuelRatio,
    timeRatio,
  };
}

const LABELS: Readonly<Record<StarCount, string>> = {
  0: "Vehicle lost",
  1: "Hard landing",
  2: "Clean landing",
  3: "Textbook descent",
};

/**
 * Star count as typography, never as an emoji.
 *
 * Standing fleet rule: emoji as UI glyphs read as AI slop and render
 * differently on every platform. Filled and hollow geometric shapes are in
 * every monospace font the game uses.
 */
export function starGlyphs(stars: StarCount): string {
  return "●".repeat(stars) + "○".repeat(3 - stars);
}
