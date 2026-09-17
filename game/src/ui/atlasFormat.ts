/**
 * Display formatting for the atlas.
 *
 * Kept out of the scenes because a screen that also does arithmetic is a
 * screen that cannot be tested, and the atlas prints a lot of arithmetic:
 * twenty-seven worlds, five spacecraft, and a number beside almost every one
 * of them. Every function here is pure and every unit is named in the output,
 * because a gravity printed without "m/s²" is how you lose a lander.
 *
 * No emoji anywhere. Status is carried by colour from `theme.ts` and by the
 * filled/hollow geometric shapes that exist in every monospace font the game
 * uses — the same rule the star glyphs follow.
 */
import type { CelestialBody } from "@engine/bodies/types";
import { escapeVelocity } from "@engine/bodies/environment";
import type { SuitabilityVerdict, VehicleSuitability } from "@engine/expedition";
import { BAD, DIM, GOOD, WARN } from "./theme";

/** Verdict as a word, in the register the rest of the UI uses. */
export function verdictLabel(verdict: SuitabilityVerdict): string {
  if (verdict === "viable") return "VIABLE";
  if (verdict === "hazardous") return "HAZARDOUS";
  return "NOT FLYABLE";
}

/** Verdict as a colour: green within limits, amber near one, red past it. */
export function verdictColor(verdict: SuitabilityVerdict): string {
  if (verdict === "viable") return GOOD;
  if (verdict === "hazardous") return WARN;
  return BAD;
}

/** Cells in the challenge bar. Ten reads as a percentage without a % sign. */
const CHALLENGE_CELLS = 10;

/**
 * The analytic challenge index as a bar.
 *
 * Filled and hollow squares rather than a number, because the index is a
 * weighted composite and printing "0.43" invites a precision it does not have.
 */
export function challengeBar(challenge: number): string {
  const filled = Math.max(0, Math.min(CHALLENGE_CELLS, Math.round(challenge * CHALLENGE_CELLS)));
  return "■".repeat(filled) + "□".repeat(CHALLENGE_CELLS - filled);
}

/**
 * A distance, in the unit a pilot would say it in.
 *
 * Under a kilometre stays in metres, because "0.34 km" is not how anybody
 * reads an altimeter.
 */
export function metres(value: number): string {
  if (!isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  if (magnitude >= 1000) return `${(value / 1000).toFixed(2)} km`;
  if (magnitude >= 100) return `${value.toFixed(0)} m`;
  return `${value.toFixed(1)} m`;
}

/** A speed. Sub-metre speeds keep two decimals: on a comet they are the story. */
export function speed(value: number): string {
  if (!isFinite(value)) return "—";
  return Math.abs(value) < 1 ? `${value.toFixed(2)} m/s` : `${value.toFixed(1)} m/s`;
}

/** A delta-v figure against the tank it comes out of. */
export function deltaVLine(required: number, budget: number): string {
  if (!isFinite(required)) return `— of ${budget.toFixed(0)} m/s`;
  return `${required.toFixed(0)} of ${budget.toFixed(0)} m/s`;
}

/** Gravity with its unit and, for the tiny bodies, enough digits to matter. */
export function gravityLine(body: CelestialBody): string {
  const g = body.surfaceGravity_ms2;
  const digits = g < 0.01 ? 5 : g < 1 ? 3 : 2;
  return `${g.toFixed(digits)} m/s²`;
}

/** The atmosphere in one phrase, or the plain fact that there is none. */
export function airLine(body: CelestialBody): string {
  const air = body.atmosphere;
  if (!air) return "no atmosphere";
  return `${air.surfaceDensity_kgm3} kg/m³ ${air.composition.split(",")[0]}`;
}

/** Escape velocity, in km/s above walking pace and m/s below it. */
export function escapeLine(body: CelestialBody): string {
  const v = escapeVelocity(body);
  return v < 100 ? `${v.toFixed(2)} m/s` : `${(v / 1000).toFixed(2)} km/s`;
}

/** Temperature with the Celsius a player can feel, since 737 K means nothing. */
export function temperatureLine(body: CelestialBody): string {
  return `${body.surfaceTemperature_K} K (${(body.surfaceTemperature_K - 273.15).toFixed(0)} °C)`;
}

/** Data quality, coloured: measured is green, anything else is a caveat. */
export function qualityColor(body: CelestialBody): string {
  return body.quality === "measured" ? GOOD : WARN;
}

/**
 * The roster's standing on a body, for the list row.
 *
 * Says how many of the five can fly it and how many are comfortable doing so,
 * which is the one line that tells a player whether to look closer.
 */
export function rosterLine(suitability: readonly VehicleSuitability[]): string {
  const flyable = suitability.filter((s) => s.verdict !== "impossible").length;
  const viable = suitability.filter((s) => s.verdict === "viable").length;
  if (flyable === 0) return "no vehicle can land here";
  if (viable === 0) return `${flyable} of ${suitability.length} can land, none comfortably`;
  return `${flyable} of ${suitability.length} can land, ${viable} comfortably`;
}

/** Colour for a roster line: red when nothing flies, amber when nothing is easy. */
export function rosterColor(suitability: readonly VehicleSuitability[]): string {
  const flyable = suitability.filter((s) => s.verdict !== "impossible").length;
  const viable = suitability.filter((s) => s.verdict === "viable").length;
  if (flyable === 0) return BAD;
  if (viable === 0) return WARN;
  return DIM;
}

/**
 * The hover comparison for a roster row, naming the limit that actually binds.
 *
 * "hover 60% of 10% floor" is true of an Apollo LM on Io and still reads as
 * comfortable, because the number that stops it is neither of those two: the
 * descent engine is locked out between 60% and 92.5%, so a 60.2% hover is not a
 * setting it will hold. The row has to say which limit it ran into or the
 * amber verdict beside it looks like a mistake.
 */
export function hoverLine(entry: VehicleSuitability): string {
  const needed = percent(entry.hoverThrottle);
  if (entry.canHover) return `hover ${needed} of ${percent(entry.minThrottle)} floor`;
  if (entry.hoverThrottle < entry.minThrottle) {
    return `hover ${needed} under ${percent(entry.minThrottle)} floor`;
  }
  return `hover ${needed} inside a locked band`;
}

/**
 * A countdown as hh:mm:ss.
 *
 * Zero-padded throughout, because a countdown whose width changes every minute
 * makes the whole row jitter.
 */
export function countdown(millis: number): string {
  const total = Math.max(0, Math.floor(millis / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Throttle as a percentage, for the hover-versus-floor comparison.
 *
 * Sub-one-per-cent figures keep two decimals. A Falcon 9 stage needs 0.45%
 * throttle to hover on Enceladus, and printing that as "0%" would hide the
 * only reason the pairing is interesting.
 */
export function percent(fraction: number): string {
  if (!isFinite(fraction)) return "—";
  return `${(fraction * 100).toFixed(fraction < 0.01 ? 2 : 0)}%`;
}
