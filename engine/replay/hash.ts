/**
 * Tick hashing — the proof that two runs are the same run.
 *
 * A replay in Contact Light is nothing but the input journal (see `journal.ts`).
 * That only works if replaying the journal reproduces the flight exactly, and
 * "exactly" has to be checkable rather than assumed. So every tick folds the
 * whole dynamic state into a running FNV-1a hash, and two flights are the same
 * flight if and only if their hash streams agree.
 *
 * The state is hashed as raw IEEE-754 bits, not as rounded decimals. Rounding
 * first would hide exactly the class of bug this exists to catch: a libm
 * transcendental that differs in the last two bits between ARM64 (iOS) and
 * x86-64 (Steam), which then compounds over 7,000 ticks into a different
 * landing. See `scripts/check-determinism.cjs`.
 *
 * Both shipping architectures are little-endian, so reading a float's bits
 * through a Uint32Array view gives the same two words on each. A big-endian
 * target would need the word order swapped here before its hashes could be
 * compared with anyone else's.
 */
import type { FlightState } from "../sim/flight";

/** FNV-1a 32-bit offset basis. */
export const HASH_SEED = 0x811c9dc5;

const FNV_PRIME = 16777619;

/** Scratch buffer for reading float bits. Reused so hashing allocates nothing. */
const FLOAT_BITS = new Float64Array(1);
const WORD_VIEW = new Uint32Array(FLOAT_BITS.buffer);

/** Fold one byte into a running FNV-1a hash. */
export function hashByte(hash: number, byte: number): number {
  return Math.imul(hash ^ (byte & 0xff), FNV_PRIME) >>> 0;
}

/** Fold a 32-bit word in, byte at a time, least significant first. */
export function hashWord(hash: number, word: number): number {
  let h = hash;
  h = hashByte(h, word);
  h = hashByte(h, word >>> 8);
  h = hashByte(h, word >>> 16);
  h = hashByte(h, word >>> 24);
  return h;
}

/**
 * Fold a float's exact bit pattern in.
 *
 * `-0` and `0` hash differently, which is correct: they are distinguishable
 * values and a solver that produces one where the other is expected has
 * diverged.
 */
export function hashFloat(hash: number, value: number): number {
  FLOAT_BITS[0] = value;
  return hashWord(hashWord(hash, WORD_VIEW[0] as number), WORD_VIEW[1] as number);
}

/**
 * Fold one tick of flight state in.
 *
 * Only the integrated state is hashed — position, velocity, attitude, mass.
 * Derived readouts (gravity, density, thrust) are pure functions of those, so
 * hashing them too would add cost without adding detection.
 */
export function hashFlightState(hash: number, state: FlightState): number {
  let h = hashWord(hash, state.tick);
  h = hashFloat(h, state.altitude_m);
  h = hashFloat(h, state.downrange_m);
  h = hashFloat(h, state.velocityX_ms);
  h = hashFloat(h, state.velocityY_ms);
  h = hashFloat(h, state.angle_rad);
  h = hashFloat(h, state.angularVelocity_rads);
  h = hashFloat(h, state.propellant_kg);
  return h;
}

/** Fold a string in, one UTF-16 code unit at a time. */
export function hashString(hash: number, value: string): number {
  let h = hash;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    h = hashByte(h, code);
    h = hashByte(h, code >>> 8);
  }
  return h;
}

/** Render a hash as the eight-character hex string that goes in a record. */
export function formatHash(hash: number): string {
  return (hash >>> 0).toString(16).padStart(8, "0");
}
