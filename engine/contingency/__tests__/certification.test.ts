/**
 * The feasibility gate for the casebook.
 *
 * PLAN.md §8: no mission enters the game until it certifies. The authored
 * missions get that from the briefing screen, derived expeditions get it from
 * `expedition/certification.ts`, and contingencies get it from here.
 *
 * The distinction this enforces is the one that separates a hard case from a
 * broken one. A contingency is meant to be hard *because of the fault*, so the
 * descent underneath it has to be landable with the vehicle healthy — same
 * body, same tank, no faults. If that does not certify, the case is not a
 * contingency, it is a scripted crash, and the board has no honest par to put
 * beside it.
 *
 * This used to fly a simulated guidance law (`engine/autopilot/`, removed
 * 2026-10-15) down every case, eight full 120 Hz descents. Certification is a
 * closed-form calculation now — see `engine/expedition/par.ts` — so this is
 * arithmetic over eight pairings rather than a physics run.
 */
import { certifyPairing } from "../../expedition/par";
import { CASES } from "../casebook";
import { planContingency } from "../plan";

describe("every case in the book", () => {
  it("is landable with the vehicle healthy", () => {
    const failures: string[] = [];

    for (const entry of CASES) {
      const plan = planContingency(entry);
      const solution = certifyPairing(plan.body, plan.vehicle);
      if (!solution.feasible) {
        failures.push(`${entry.id}: ${solution.failure}`);
        continue;
      }
      expect(solution.parPropellantRemaining_kg).toBeGreaterThan(0);
      expect(solution.parTime_s).toBeGreaterThan(0);
    }

    expect(failures).toEqual([]);
  });

  it("leaves the low-propellant case genuinely tight", () => {
    // The point of "Forty-Five Seconds" is that the tank is the whole problem.
    // If a change to the descent geometry ever gave it a comfortable margin,
    // the case would still pass the gate above while no longer being the case.
    const low = CASES.find((entry) => entry.id === "tranquillity-lowlevel")!;
    const plan = planContingency(low);
    const solution = certifyPairing(plan.body, plan.vehicle);
    expect(solution.feasible).toBe(true);
    expect(solution.margin).toBeLessThan(0.3);
  });
});
