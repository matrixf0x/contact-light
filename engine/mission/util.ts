/**
 * Small arithmetic helpers.
 *
 * `Math.abs`, `min`, `max` and `round` are exact or correctly-rounded under
 * IEEE-754, so they are identical on every platform and safe inside the sim.
 * They are wrapped here only so call sites read cleanly and so the determinism
 * linter has a single obvious place to look.
 */

export function abs(x: number): number {
  return x < 0 ? -x : x;
}

export function clamp(x: number, lo: number, hi: number): number {
  if (x < lo) return lo;
  if (x > hi) return hi;
  return x;
}

export function sign(x: number): number {
  if (x > 0) return 1;
  if (x < 0) return -1;
  return 0;
}

/**
 * Quantise a throttle request to 1/64 steps.
 *
 * Replays store inputs, not state. If an analogue input carried full float
 * precision, a replay recorded from a touch slider could not be reproduced
 * exactly from a keyboard or a gamepad. Quantising makes every input a value
 * the journal can store losslessly.
 */
export function quantiseThrottle(value: number): number {
  const clamped = clamp(value, 0, 1);
  return Math.round(clamped * 64) / 64;
}
