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
 * Walk the day's candidates until one the autopilot can land.
 *
 * The walk is a rotation from a hashed starting point rather than a re-draw,
 * so it stays a pure function of the day: no retry counter, no clock, and the
 * same answer however many times it is called.
 */
function certifiedPick(day: number, avoidBodyId: string | null): VehicleSuitability | null {
  const groups = bodiesWithPairings();
  if (groups.length === 0) return null;

  const seed = seedForDay(day);
  const firstGroup = hash(day, 0) % groups.length;
  const firstVehicle = hash(day, 1);

  // Two passes: the first refuses yesterday's body, the second accepts it
  // rather than returning nothing at all.
  for (const allowAvoided of [false, true]) {
    for (let step = 0; step < groups.length; step++) {
      const group = groups[(firstGroup + step) % groups.length] as readonly VehicleSuitability[];
      const bodyId = (group[0] as VehicleSuitability).bodyId;
      if (!allowAvoided && bodyId === avoidBodyId) continue;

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
 * Never the same body two days running. With twenty-odd reachable bodies a
 * uniform pick repeats about once a month, and a daily that hands you
 * yesterday's world reads as a bug whatever the arithmetic says.
 *
 * Returns null only if nothing in the catalogue certifies, which would mean
 * the roster or the solver is broken — the caller shows the atlas without a
 * daily rather than crashing.
 */
export function dailyPairing(day: number): VehicleSuitability | null {
  const cached = picks.get(day);
  if (cached !== undefined) return cached;

  // Yesterday's pick is computed without a look-back of its own, which bounds
  // the recursion at one day instead of walking back to the epoch.
  const yesterday = certifiedPick(day - 1, null);
  const pick = certifiedPick(day, yesterday?.bodyId ?? null);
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
