/**
 * Which pairing the spacecraft roster should open on.
 *
 * The analytic `challenge` number orders a hundred and thirty pairings in
 * microseconds and is right about physics. It is silent about flyability: the
 * solver is the gate of record, and on some worlds the lowest-challenge
 * pairing is one the autopilot cannot actually bring down. Mercury is the
 * worked example — the Falcon 9 first stage scores the lowest challenge there
 * and the solver loses it on tilt every time, while Phoenix, a little further
 * up the list, certifies. Preselecting the refused one meant the first ENTER on
 * that world always failed.
 *
 * So the rule takes a second input: the pairings already *known* to be refused.
 * Known is the operative word — a certificate costs a full simulated descent,
 * so the scene may only report what the certification cache already holds, and
 * a cold session still opens on the lowest-challenge pairing. What this fixes
 * is the second look: once a world has refused a pairing, the roster stops
 * offering it as the recommendation.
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
