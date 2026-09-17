/**
 * The descent of the day.
 *
 * One pairing from the catalogue, chosen by the UTC date and nothing else.
 * Every player gets the same body, the same spacecraft and the same ground, so
 * the result is comparable without a server being involved — the same pattern
 * the six shipped games already use for their dailies, and the thing PLAN.md
 * §4.3 asks for before a verified leaderboard exists to hang off it.
 *
 * The pick is a pure function of the day number, which matters twice over: a
 * player in Auckland and a player in Lisbon are flying the same descent at the
 * same moment, and a stored run from three weeks ago still identifies which
 * daily it was.
 *
 * It is also certified before it is offered. The analytic assessment passes a
 * handful of pairings the autopilot cannot actually land (see
 * `certification.ts`), and handing one of those to every player on the same
 * morning is the worst possible way to find out.
 */
import { flyablePairings } from "./catalogue";
import { certifyExpedition } from "./certification";
import { encodeExpeditionId } from "./identity";
import type { ExpeditionRef, VehicleSuitability } from "./types";

const MS_PER_DAY = 86_400_000;

/** Days since the Unix epoch, UTC. The only clock the daily reads. */
export function utcDayNumber(nowMs: number): number {
  return Math.floor(nowMs / MS_PER_DAY);
}

/**
 * Deterministic 32-bit hash of a day number and a channel.
 *
 * Integer multiply and xor only — no host libm, so the pick is bit-identical
 * on JavaScriptCore and V8. A daily that differed between the iOS build and
 * the Steam build would be worse than no daily at all.
 */
function hash(day: number, channel: number): number {
  let h = ((day | 0) ^ Math.imul(channel + 1, 0x27d4eb2d)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2545f491) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** The flyable pairings grouped by body, in a stable order. */
function bodiesWithPairings(): readonly (readonly VehicleSuitability[])[] {
  const byBody = new Map<string, VehicleSuitability[]>();
  // `flyablePairings` is sorted by challenge, so insertion order here is
  // "easiest body first" — stable, and independent of catalogue edits.
  for (const pairing of flyablePairings()) {
    const bucket = byBody.get(pairing.bodyId);
    if (bucket) bucket.push(pairing);
    else byBody.set(pairing.bodyId, [pairing]);
  }
  return [...byBody.values()];
}

/** The terrain seed for a day. Fresh ground, not just a fresh vehicle. */
function seedForDay(day: number): number {
  return hash(day, 2);
}

/**
 * How far back the rotation looks.
 *
 * Today's world has to know yesterday's, which has to know the day before's,
 * so the rule is a chain and the chain has to be cut somewhere. Cutting it is
 * safe because two chains cut on different days converge: any day whose own
 * draw matches neither chain's running world is a day both chains take that
 * draw, and with twenty-one worlds that is nineteen days in twenty. Thirty-two
 * links leaves the odds of two consecutive days disagreeing about what
 * yesterday was at (2/21)³², which is nought. Every link is three integer
 * multiplies and no simulation, so the walk is free.
 */
const MAX_LOOKBACK_DAYS = 32;

/**
 * Which world a day draws, as an index into the grouped pairings.
 *
 * Exported because the property that matters — never the same world two days
 * running — is a statement about tens of thousands of days, and proving it
 * through `dailyPairing` would mean tens of thousands of simulated descents.
 *
 * The draw is hashed, and when it lands on the world the chain says was
 * yesterday's, it steps on by a *hashed* stride. Both halves of that are
 * necessary. Comparing against yesterday's *raw* draw instead of yesterday's
 * answer is what let the atlas offer Mimas on both day 20646 and day 20647:
 * three days running drew Luna, so the last two both stepped off it. And a
 * fixed step of one would send both of those days to the same neighbour even
 * with the comparison fixed.
 */
export function dailyWorldIndex(day: number, count: number, depth = MAX_LOOKBACK_DAYS): number {
  if (count < 2) return 0;
  // Two worlds have exactly one repeat-free sequence, and it is not reachable
  // by drawing and stepping: the chain would have to be infinitely long to
  // stay in phase. Alternate on the day number instead.
  if (count === 2) return (((day % 2) + 2) % 2 + hash(0, 0)) % 2;

  const raw = hash(day, 0) % count;
  if (depth <= 0) return raw;

  const previous = dailyWorldIndex(day - 1, count, depth - 1);
  if (raw !== previous) return raw;
  return (raw + 1 + (hash(day, 3) % (count - 1))) % count;
}

/**
 * Walk the day's candidates until one the autopilot can land.
 *
 * The walk is a rotation from a hashed starting point rather than a re-draw,
 * so it stays a pure function of the day: no retry counter, no clock, and the
 * same answer however many times it is called.
 *
 * Yesterday's world is skipped rather than being handed in, because the only
 * honest source for it is the same rule — and the rule is closed form, so
 * asking it costs a handful of integer multiplies instead of the full
 * simulated descent that certifying yesterday's pick used to cost.
 */
function certifiedPick(day: number): VehicleSuitability | null {
  const groups = bodiesWithPairings();
  if (groups.length === 0) return null;

  const seed = seedForDay(day);
  const firstGroup = dailyWorldIndex(day, groups.length);
  const yesterdayGroup = groups.length > 1 ? dailyWorldIndex(day - 1, groups.length) : -1;
  const firstVehicle = hash(day, 1);

  // Two passes: the first refuses yesterday's world even when the solver turns
  // today's own down, the second accepts it rather than returning nothing.
  for (const allowYesterday of [false, true]) {
    for (let step = 0; step < groups.length; step++) {
      const index = (firstGroup + step) % groups.length;
      if (!allowYesterday && index === yesterdayGroup) continue;
      const group = groups[index] as readonly VehicleSuitability[];

      for (let pick = 0; pick < group.length; pick++) {
        const pairing = group[(firstVehicle + pick) % group.length] as VehicleSuitability;
        const ref: ExpeditionRef = { bodyId: pairing.bodyId, vehicleId: pairing.vehicleId, seed };
        if (certifyExpedition(ref).feasible) return pairing;
      }
    }
  }
  return null;
}

/** Certified picks, memoised by day — each one costs at least one full descent. */
const picks = new Map<number, VehicleSuitability | null>();

/**
 * The pairing for a given UTC day, certified.
 *
 * Never the same world two days running. With twenty-odd reachable bodies a
 * uniform draw repeats about once a month, and a daily that hands you
 * yesterday's world reads as a bug whatever the arithmetic says. The rotation
 * that guarantees it is `dailyWorldIndex`; a world can only come round twice
 * if the solver refuses every pairing on it, which the second pass allows
 * rather than offering no daily at all.
 *
 * Returns null only if nothing in the catalogue certifies, which would mean
 * the roster or the solver is broken — the caller shows the atlas without a
 * daily rather than crashing.
 */
export function dailyPairing(day: number): VehicleSuitability | null {
  const cached = picks.get(day);
  if (cached !== undefined) return cached;

  const pick = certifiedPick(day);
  picks.set(day, pick);
  return pick;
}

/** The expedition reference for a given UTC day, or null if none certified. */
export function dailyExpedition(day: number): ExpeditionRef | null {
  const pairing = dailyPairing(day);
  if (!pairing) return null;
  return {
    bodyId: pairing.bodyId,
    vehicleId: pairing.vehicleId,
    seed: seedForDay(day),
  };
}

/** The daily for a wall-clock instant. */
export function dailyExpeditionAt(nowMs: number): ExpeditionRef | null {
  return dailyExpedition(utcDayNumber(nowMs));
}

/** The daily's mission id, for the flight log and for sharing. */
export function dailyExpeditionId(nowMs: number): string | null {
  const ref = dailyExpeditionAt(nowMs);
  return ref ? encodeExpeditionId(ref) : null;
}

/** Milliseconds until the next daily. Drives the countdown on the atlas. */
export function millisUntilNextDaily(nowMs: number): number {
  const next = (utcDayNumber(nowMs) + 1) * MS_PER_DAY;
  return Math.max(0, next - nowMs);
}
