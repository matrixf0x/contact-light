/**
 * The roster's opening pairing.
 *
 * The case that earns this module its keep is Mercury, whose real numbers are
 * used below: `falcon9-booster` has the lowest analytic challenge of the five
 * and the solver loses it on tilt every time; `phoenix` is next and certifies.
 * The old rule — lowest challenge among the not-impossible — recommended the
 * one the solver refuses, so the first ENTER on that world always failed.
 */
import { bestPairingIndex, type RosterCandidate } from "../roster";

/** Mercury's roster, verdicts and challenge numbers as the engine reports them. */
const MERCURY: readonly RosterCandidate[] = [
  { vehicleId: "surveyor", verdict: "impossible", challenge: 1 },
  { vehicleId: "apollo-lm", verdict: "impossible", challenge: 1 },
  { vehicleId: "phoenix", verdict: "hazardous", challenge: 0.3374588939729882 },
  { vehicleId: "vikram", verdict: "impossible", challenge: 1 },
  { vehicleId: "falcon9-booster", verdict: "hazardous", challenge: 0.253508468858849 },
];

describe("bestPairingIndex", () => {
  it("takes the lowest challenge that is not impossible when nothing is known to be refused", () => {
    // A cold session cannot know: a certificate is a full simulated descent,
    // so the opening pick is still the analytic one.
    expect(bestPairingIndex(MERCURY)).toBe(4);
  });

  it("skips over the whole roster's impossible rows", () => {
    const rows: readonly RosterCandidate[] = [
      { vehicleId: "surveyor", verdict: "impossible", challenge: 0.01 },
      { vehicleId: "vikram", verdict: "viable", challenge: 0.4 },
    ];
    expect(bestPairingIndex(rows)).toBe(1);
  });

  it("moves off a pairing the solver has already refused", () => {
    const refused = (id: string): boolean => id === "falcon9-booster";
    // Phoenix: the next-lowest challenge, and the one that certifies here.
    expect(bestPairingIndex(MERCURY, refused)).toBe(2);
  });

  it("keeps recommending something when every pairing has been refused", () => {
    expect(bestPairingIndex(MERCURY, () => true)).toBe(4);
  });

  it("returns the first row on a world nothing can reach", () => {
    const rows: readonly RosterCandidate[] = [
      { vehicleId: "surveyor", verdict: "impossible", challenge: 1 },
      { vehicleId: "vikram", verdict: "impossible", challenge: 1 },
    ];
    expect(bestPairingIndex(rows)).toBe(0);
    expect(bestPairingIndex([])).toBe(0);
  });
});
