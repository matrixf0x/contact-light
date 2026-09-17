/**
 * Turning a case into a descent.
 *
 * The properties worth locking down are the ones that would quietly change a
 * case's difficulty without anyone noticing: the ground has to be the same
 * ground every time, the start has to be off to one side of the pad so there
 * is a translation to fly, and the start altitude has to be measured from the
 * landing site — because the case's trigger altitudes are quoted against it.
 */
import { DEFAULT_FLIGHT_SEED } from "../../sim/flight";
import { elevationAt, profileWidth } from "../../terrain/profile";
import { CASES, caseVehicle, getCase } from "../casebook";
import { configForPlan, planContingency } from "../plan";

const entry = getCase("touchdown-sensor");

describe("planContingency", () => {
  it("builds the same ground every time", () => {
    const first = planContingency(entry);
    const second = planContingency(entry);
    expect(second.terrain.elevations_m).toEqual(first.terrain.elevations_m);
    expect(second.targetX_m).toBe(first.targetX_m);
    expect(second.startAltitude_m).toBe(first.startAltitude_m);
  });

  it("marks the modelled terrain as modelled", () => {
    // REALISM.md: a generated profile must never claim to be a DEM.
    expect(planContingency(entry).terrain.measured).toBe(false);
  });

  it("loads the case's tank, not the roster's", () => {
    const light = CASES.find((c) => c.propellantFraction < 1)!;
    expect(planContingency(light).vehicle.propellantMass_kg).toBeCloseTo(
      caseVehicle(light).propellantMass_kg,
      6
    );
  });

  it("starts to one side of the pad, inside the profile", () => {
    for (const each of CASES) {
      const plan = planContingency(each);
      expect(plan.startDownrange_m).toBeLessThan(plan.targetX_m);
      expect(plan.startDownrange_m).toBeGreaterThan(0);
      expect(plan.targetX_m).toBeLessThan(profileWidth(plan.terrain));
    }
  });

  it("measures the start height above the landing site, not above the start", () => {
    for (const each of CASES) {
      const plan = planContingency(each);
      const padHeight = elevationAt(plan.terrain, plan.targetX_m);
      const startGround = elevationAt(plan.terrain, plan.startDownrange_m);
      const overPad = plan.startAltitude_m + startGround - padHeight;
      // Either the correction reproduced the case's figure exactly, or the
      // 60 m floor took over on ground that rises steeply towards the pad.
      expect(
        Math.abs(overPad - each.startAltitude_m) < 1e-6 || plan.startAltitude_m === 60
      ).toBe(true);
    }
  });

  it("keeps every fault trigger inside the descent it was written for", () => {
    for (const each of CASES) {
      const plan = planContingency(each);
      for (const fault of each.faults) {
        if (fault.trigger.kind !== "altitude") continue;
        expect(fault.trigger.below_m).toBeLessThan(plan.startAltitude_m);
      }
    }
  });
});

describe("configForPlan", () => {
  it("carries the plan and the case straight through", () => {
    const plan = planContingency(entry);
    const config = configForPlan(plan);
    expect(config.body).toBe(plan.body);
    expect(config.vehicle).toBe(plan.vehicle);
    expect(config.terrain).toBe(plan.terrain);
    expect(config.startAltitude_m).toBe(plan.startAltitude_m);
    expect(config.startDownrange_m).toBe(plan.startDownrange_m);
    expect(config.targetX_m).toBe(plan.targetX_m);
    expect(config.startVelocityX_ms).toBe(entry.startVelocityX_ms);
    expect(config.startVelocityY_ms).toBe(entry.startVelocityY_ms);
    expect(config.startAngle_rad).toBe(0);
  });

  it("defaults to the one flight seed the whole game shares", () => {
    // A second seed anywhere makes the par the solver computes a par for a
    // different descent than the one the player flies.
    expect(configForPlan(planContingency(entry)).seed).toBe(DEFAULT_FLIGHT_SEED);
  });
});
