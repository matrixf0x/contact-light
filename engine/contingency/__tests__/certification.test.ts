/**
 * The feasibility gate for the casebook.
 *
 * PLAN.md §8: no mission enters the game until the solver has landed it. The
 * authored missions get that from the briefing screen, derived expeditions get
 * it from `expedition/certification.ts`, and contingencies get it from here.
 *
 * The distinction this enforces is the one that separates a hard case from a
 * broken one. A contingency is meant to be hard *because of the fault*, so the
 * descent underneath it has to be landable with the vehicle healthy — same
 * body, same tank, same start state, no faults. If the autopilot cannot land
 * that, the case is not a contingency, it is a scripted crash, and the board
 * has no honest par to put beside it.
 *
 * Eight full 120 Hz descents, about a second and a half. If a tank fraction or
 * a start state moves in a way that makes a case unlandable, this is what says
 * so.
 */
import { solveDescent } from "../../autopilot/solver";
import { CASES } from "../casebook";
import { configForPlan, planContingency } from "../plan";

jest.setTimeout(120_000);

describe("every case in the book", () => {
  it("is landable with the vehicle healthy", () => {
    const failures: string[] = [];

    for (const entry of CASES) {
      const solution = solveDescent(configForPlan(planContingency(entry)));
      if (!solution.feasible || solution.grade === "crash") {
        failures.push(`${entry.id}: ${solution.failure || solution.grade}`);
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
    const solution = solveDescent(configForPlan(planContingency(low)));
    expect(solution.feasible).toBe(true);
    expect(solution.margin).toBeLessThan(0.3);
  });
});
