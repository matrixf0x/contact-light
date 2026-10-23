/**
 * Expedition ids.
 *
 * An expedition has no authored record anywhere: the terrain, the pad and the
 * start state are all derived. That is only safe if the derivation's inputs
 * survive in the id itself, because the flight log stores a mission id and
 * nothing else — a run flown on an expedition last week has to still resolve
 * to the identical descent today, or its replay verifies against a mission
 * that no longer exists.
 *
 * So the id *is* the inputs: `xp:<bodyId>:<vehicleId>:<seed36>`, with an
 * optional fifth segment, `<cargo36>`, when the expedition carries cargo
 * (`sim/vehicles.ts#withCargo`, PLAN.md §4.2). Nothing is looked up, nothing
 * is stored server-side, and two players who type the same id are flying the
 * same ground. It doubles as the share code PLAN.md §4.3 wants for posting a
 * world.
 *
 * The fifth segment is omitted rather than written as zero for every
 * cargo-free expedition — which is every one of them before this field
 * existed — so every id anyone has already saved, shared or replayed still
 * decodes to the identical reference it always did.
 */
import { hasBody } from "../bodies/catalog";
import { hasVehicle } from "../sim/vehicles";
import type { ExpeditionRef } from "./types";

/** Distinguishes a derived expedition from an authored mission id. */
export const EXPEDITION_PREFIX = "xp";

const SEPARATOR = ":";

/**
 * Encode a reference.
 *
 * The seed is base-36 so a shareable id stays short enough to read aloud, and
 * it is masked to 32 bits unsigned because that is the width the terrain
 * generator's hash actually consumes — a seed of 2^33 and a seed of 2 would
 * otherwise produce the same ground under two different ids.
 */
export function encodeExpeditionId(ref: ExpeditionRef): string {
  const parts = [EXPEDITION_PREFIX, ref.bodyId, ref.vehicleId, (ref.seed >>> 0).toString(36)];
  if (ref.cargoMass_kg && ref.cargoMass_kg > 0) {
    parts.push(Math.round(ref.cargoMass_kg).toString(36));
  }
  return parts.join(SEPARATOR);
}

/** True when an id looks like an expedition rather than an authored mission. */
export function isExpeditionId(id: string): boolean {
  return id.startsWith(`${EXPEDITION_PREFIX}${SEPARATOR}`);
}

/**
 * Decode a reference, or null.
 *
 * Returns null rather than throwing for every kind of malformed input,
 * including ids naming a body or a vehicle this build does not have. The
 * flight log calls this on strings that came out of `localStorage`, which any
 * older build, other tab or hand-edit could have written, and a throw there
 * takes the whole log screen down with it.
 */
export function decodeExpeditionId(id: string): ExpeditionRef | null {
  if (!isExpeditionId(id)) return null;

  const parts = id.split(SEPARATOR);
  // Four segments is every id before cargo existed; five is one carrying
  // cargo. Anything else is malformed.
  if (parts.length !== 4 && parts.length !== 5) return null;

  const bodyId = parts[1] as string;
  const vehicleId = parts[2] as string;
  const seedText = parts[3] as string;

  if (!hasBody(bodyId)) return null;
  if (!hasVehicle(vehicleId)) return null;

  // `parseInt` happily reads "12zzz" as 12 and "" as NaN, so check the text
  // is nothing but base-36 digits before trusting the number.
  if (!/^[0-9a-z]{1,7}$/.test(seedText)) return null;
  const seed = Number.parseInt(seedText, 36);
  if (!Number.isFinite(seed) || seed < 0 || seed > 0xffffffff) return null;

  if (parts.length === 4) return { bodyId, vehicleId, seed: seed >>> 0 };

  const cargoText = parts[4] as string;
  if (!/^[0-9a-z]{1,6}$/.test(cargoText)) return null;
  const cargoMass_kg = Number.parseInt(cargoText, 36);
  if (!Number.isFinite(cargoMass_kg) || cargoMass_kg <= 0 || cargoMass_kg > MAX_CARGO_MASS_KG) {
    return null;
  }

  return { bodyId, vehicleId, seed: seed >>> 0, cargoMass_kg };
}

/**
 * Widest cargo mass an id will decode, kg.
 *
 * Not a balance limit — every pairing's suitability gate already rejects a
 * payload that makes the descent impossible. This is only the sanity bound on
 * the id's own five-segment form, generously above the heaviest vehicle in
 * the roster's own mass.
 */
const MAX_CARGO_MASS_KG = 1_000_000;

/**
 * A short human-readable tag for a seed, used to name the modelled site.
 *
 * Avalanched first, then truncated. Printing the seed's own low digits would
 * give consecutive re-rolls names like "0001" and "0002", which reads as a
 * counter rather than a place; mixing means every re-roll looks like somewhere
 * else. `Math.imul` is integer arithmetic, so this is identical everywhere.
 */
export function seedTag(seed: number): string {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h >>> 0)
    .toString(36)
    .toUpperCase()
    .padStart(7, "0")
    .slice(-4);
}
