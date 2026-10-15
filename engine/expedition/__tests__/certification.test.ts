/**
 * The feasibility gate.
 *
 * PLAN.md §8: no mission enters the game until it certifies. The authored
 * missions get that from `certifyPairing` being run on the briefing screen;
 * derived expeditions get it from here.
 *
 * This used to fly a simulated guidance law (`engine/autopilot/`, removed
 * 2026-10-15) down every pairing and could catch a handful the algebra passed
 * but the guidance law could not actually control down — a Falcon 9 first
 * stage's tilt tolerance against its own idle thrust, on some low-gravity
 * worlds. That extra check went with the solver it needed: certification is
 * now `certifyPairing`'s own closed-form verdict (see `../par.ts`), a
 * deliberate *superset* of `assessSuitability`'s — so "the catalogue gate"
 * test below is arithmetic over a hundred and thirty pairings rather than
 * twenty-one full 120 Hz descents.
 */
import { surveyCatalogue } from "../catalogue";
import { certifyExpedition, configForPlan, isCertificationCached, isExpeditionCertified } from "../certification";
import { planExpedition } from "../planner";
import type { ExpeditionRef } from "../types";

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
  it("certifies the reference expedition and reports par", () => {
    const solution = certifyExpedition(luna);
    expect(solution.feasible).toBe(true);
    expect(solution.parPropellantRemaining_kg).toBeGreaterThan(0);
    expect(solution.parTime_s).toBeGreaterThan(0);
  });

  it("caches, because the certificate is looked up by expedition id", () => {
    const ref: ExpeditionRef = { bodyId: "callisto", vehicleId: "surveyor", seed: 31 };
    expect(isCertificationCached(ref)).toBe(false);
    const first = certifyExpedition(ref);
    expect(isCertificationCached(ref)).toBe(true);
    expect(certifyExpedition(ref)).toBe(first);
  });

  it("certifies at least everything the roster calls not-impossible", () => {
    // Certification is a superset of `assessSuitability`'s verdict (see the
    // file doc), so the implication only runs one way: not-impossible must
    // certify, but a certified pairing may still be one the roster is more
    // conservative about recommending.
    for (const survey of surveyCatalogue()) {
      for (const pairing of survey.suitability) {
        if (pairing.verdict === "impossible") continue;
        const ref: ExpeditionRef = { bodyId: pairing.bodyId, vehicleId: pairing.vehicleId, seed: 12345 };
        expect(isExpeditionCertified(ref)).toBe(true);
      }
    }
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
