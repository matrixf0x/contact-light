/**
 * The feasibility gate.
 *
 * PLAN.md §8: no mission enters the game until the solver has landed it. The
 * authored missions get that from `solveDescent` being run on the briefing
 * screen; derived expeditions get it from here.
 *
 * The important test is the last one. It flies the autopilot down the easiest
 * pairing on every reachable body in the catalogue and insists it survives —
 * twenty-one full 120 Hz descents, about two and a half seconds. If a constant
 * in `descent.ts` or `planner.ts` moves in a way that makes a world unlandable,
 * this is what says so.
 */
import { surveyCatalogue } from "../catalogue";
import { certifyExpedition, configForPlan, isCertificationCached, isExpeditionCertified } from "../certification";
import { planExpedition } from "../planner";
import type { ExpeditionRef } from "../types";

jest.setTimeout(120_000);

const luna: ExpeditionRef = { bodyId: "luna", vehicleId: "surveyor", seed: 4242 };

describe("configForPlan", () => {
  it("carries the plan's start state through unchanged", () => {
    const plan = planExpedition(luna);
    const config = configForPlan(plan);
    expect(config.body).toBe(plan.body);
    expect(config.vehicle).toBe(plan.vehicle);
    expect(config.terrain).toBe(plan.terrain);
    expect(config.startAltitude_m).toBe(plan.startAltitude_m);
    expect(config.startDownrange_m).toBe(plan.startDownrange_m);
    expect(config.startVelocityX_ms).toBe(plan.startVelocityX_ms);
    expect(config.startVelocityY_ms).toBe(plan.startVelocityY_ms);
    expect(config.targetX_m).toBe(plan.targetX_m);
  });

  it("defaults to the one flight seed the whole game shares", () => {
    // A second seed anywhere would make the certifier's descent a different
    // descent to the one the player flies, and par would be a lie.
    expect(configForPlan(planExpedition(luna)).seed).toBe(20260915);
  });
});

describe("certifyExpedition", () => {
  it("lands the reference expedition and reports par", () => {
    const solution = certifyExpedition(luna);
    expect(solution.feasible).toBe(true);
    expect(solution.grade).not.toBe("crash");
    expect(solution.parPropellantRemaining_kg).toBeGreaterThan(0);
    expect(solution.parTime_s).toBeGreaterThan(0);
    expect(solution.journal.length).toBeGreaterThan(0);
  });

  it("caches, because each certificate costs a full simulated descent", () => {
    const ref: ExpeditionRef = { bodyId: "callisto", vehicleId: "surveyor", seed: 31 };
    expect(isCertificationCached(ref)).toBe(false);
    const first = certifyExpedition(ref);
    expect(isCertificationCached(ref)).toBe(true);
    expect(certifyExpedition(ref)).toBe(first);
  });

  it("refuses a pairing the algebra passes and the guidance law cannot fly", () => {
    // A Falcon 9 first stage on Enceladus: thrust and propellant to spare,
    // but its footprint tolerates five degrees of tilt and its engine at idle
    // makes eighty times the stage's weight there. Nothing short of flying it
    // finds this, which is the whole reason certification exists.
    const ref: ExpeditionRef = { bodyId: "enceladus", vehicleId: "falcon9-booster", seed: 12345 };
    const suitability = planExpedition(ref).suitability;
    expect(suitability.verdict).not.toBe("impossible");
    expect(certifyExpedition(ref).feasible).toBe(false);
    expect(isExpeditionCertified(ref)).toBe(false);
  });
});

describe("the catalogue gate", () => {
  it("certifies the easiest pairing on every reachable body", () => {
    const failures: string[] = [];
    for (const survey of surveyCatalogue()) {
      if (survey.unreachable) continue;
      const easiest = survey.easiest as { bodyId: string; vehicleId: string };
      const ref: ExpeditionRef = {
        bodyId: easiest.bodyId,
        vehicleId: easiest.vehicleId,
        seed: 20260917,
      };
      const solution = certifyExpedition(ref);
      if (!solution.feasible) {
        failures.push(`${ref.bodyId}/${ref.vehicleId}: ${solution.failure}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("gives every certified descent a par a human could aim at", () => {
    const ref: ExpeditionRef = { bodyId: "titan", vehicleId: "surveyor", seed: 808 };
    const solution = certifyExpedition(ref);
    expect(solution.feasible).toBe(true);
    // Par has to leave propellant in the tank, or the three-star threshold
    // (80% of par) is zero and every landing scores three stars.
    expect(solution.parPropellantRemaining_kg).toBeGreaterThan(1);
    expect(solution.margin).toBeGreaterThan(0);
  });
});
