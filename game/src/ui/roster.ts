/**
 * Which pairing the spacecraft roster should open on.
 *
 * The analytic `challenge` number orders a hundred and thirty pairings in
 * microseconds and is right about physics. Certification used to be a second,
 * stricter gate on top of it: a simulated guidance law (`engine/autopilot/`,
 * removed 2026-10-15) could refuse a pairing the algebra passed — a Falcon 9
 * first stage whose footprint tolerates five degrees of tilt against an idle
 * thrust many times its own weight, on some low-gravity worlds. Preselecting
 * one of those meant the first ENTER on that world always failed.
 *
 * Certification is a closed-form calculation now (see
 * `engine/expedition/par.ts`) and deliberately a *superset* of
 * `assessSuitability`'s verdict, so that extra refusal can no longer happen
 * in practice — every pairing this rule's `isRefused` sees as *not
 * impossible* now also certifies. The second input stays as a defensive
 * backstop rather than being ripped out: it costs one cache lookup, and it is
 * what keeps this rule correct again if certification and suitability are
 * ever allowed to diverge the other way.
 *
 * Kept out of the scene because a Phaser scene cannot be unit tested here, and
 * this is arithmetic over a list.
 */

/** Just the fields the rule reads, so a test does not have to build a survey. */
export interface RosterCandidate {
  readonly vehicleId: string;
  readonly verdict: string;
  readonly challenge: number;
}

/**
 * Index of the pairing to open on.
 *
 * Lowest challenge among the pairings that are neither impossible nor known to
 * have been refused by the solver. If every candidate is refused, the lowest
 * challenge among the merely possible ones — a screen that recommends nothing
 * is worse than one that recommends a pairing the player has already been told
 * about. If none are possible at all, the first row: the world is unreachable
 * and the roster says so on the row itself.
 */
export function bestPairingIndex(
  candidates: readonly RosterCandidate[],
  isRefused: (vehicleId: string) => boolean = () => false
): number {
  return (
    unrefusedPairingIndex(candidates, isRefused) ?? lowestChallenge(candidates, () => true) ?? 0
  );
}

/**
 * The same rule, but null rather than a fallback when nothing qualifies.
 *
 * What a refusal message needs: "try X instead" must not name a pairing this
 * site has already refused, and on a world where every possible pairing has
 * been refused there is no X to name.
 */
export function unrefusedPairingIndex(
  candidates: readonly RosterCandidate[],
  isRefused: (vehicleId: string) => boolean
): number | null {
  return lowestChallenge(candidates, (entry) => !isRefused(entry.vehicleId));
}

function lowestChallenge(
  candidates: readonly RosterCandidate[],
  admits: (entry: RosterCandidate) => boolean
): number | null {
  let best: number | null = null;
  let lowest = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i] as RosterCandidate;
    if (entry.verdict === "impossible") continue;
    if (!admits(entry)) continue;
    if (entry.challenge < lowest) {
      lowest = entry.challenge;
      best = i;
    }
  }
  return best;
}
