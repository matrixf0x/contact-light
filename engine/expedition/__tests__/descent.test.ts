/**
 * The descent algebra.
 *
 * These are arithmetic assertions against real spacecraft and real worlds, so
 * a failure means either the constants moved or the kinematics are wrong —
 * both of which invalidate every certified expedition and every stored run on
 * one.
 */
import { getBody } from "../../bodies/catalog";
import { escapeVelocity, terminalVelocity } from "../../bodies/environment";
import { getVehicle, wetMass } from "../../sim/vehicles";
import { descentProfileFor, entrySpeedFor, TARGET_DESCENT_S } from "../descent";

const luna = getBody("luna");
const mars = getBody("mars");
const venus = getBody("venus");
const titan = getBody("titan");
const bennu = getBody("bennu");

const apollo = getVehicle("apollo-lm");
const surveyor = getVehicle("surveyor");
const phoenix = getVehicle("phoenix");
const falcon = getVehicle("falcon9-booster");

describe("thrust-to-weight", () => {
  it("matches the published Apollo numbers on Luna", () => {
    const profile = descentProfileFor(luna, apollo);
    // 45.04 kN against 15 100 kg at 1.62 m/s² = 24.5 kN of weight.
    expect(profile.thrustToWeight).toBeCloseTo(45040 / (wetMass(apollo) * 1.62), 6);
    expect(profile.thrustToWeight).toBeGreaterThan(1.8);
  });

  it("is below one for an Apollo LM on Mars, which is why Phoenix exists", () => {
    const profile = descentProfileFor(mars, apollo);
    expect(profile.thrustToWeight).toBeLessThan(1);
    // No descent at all, so the caller gets an explicit impossibility rather
    // than a negative braking distance or a NaN.
    expect(profile.netDeceleration_ms2).toBe(0);
    expect(profile.deltaVRequired_ms).toBe(Infinity);
    expect(profile.startAltitude_m).toBe(0);
  });

  it("still reports the delta-v budget for a pairing that cannot fly", () => {
    // The atlas prints the budget beside the requirement, so it must survive
    // even when the requirement is infinite.
    expect(descentProfileFor(mars, apollo).deltaVBudget_ms).toBeGreaterThan(2000);
  });
});

describe("entry speed", () => {
  it("scales with the square root of gravity", () => {
    const light = entrySpeedFor(getBody("iapetus"), surveyor);
    const heavy = entrySpeedFor(mars, phoenix);
    expect(heavy).toBeGreaterThan(light);
  });

  it("never exceeds a third of escape velocity", () => {
    // Otherwise the "descent" is a departure. Bennu escapes at 0.17 m/s.
    const speed = entrySpeedFor(bennu, surveyor);
    expect(speed).toBeLessThanOrEqual(0.3 * escapeVelocity(bennu) + 1e-9);
  });

  it("never exceeds what the air will allow", () => {
    const terminal = terminalVelocity(
      titan,
      0,
      wetMass(surveyor),
      surveyor.dragCoefficient,
      surveyor.referenceArea_m2
    );
    expect(terminal).not.toBeNull();
    expect(entrySpeedFor(titan, surveyor)).toBeLessThan(terminal as number);
  });

  it("stays above zero even on a comet", () => {
    expect(entrySpeedFor(getBody("churyumov"), surveyor)).toBeGreaterThan(0);
  });
});

describe("the time split", () => {
  it("fills the target descent time", () => {
    const profile = descentProfileFor(luna, surveyor);
    expect(profile.coastTime_s + profile.burnTime_s).toBeCloseTo(profile.descentTime_s, 9);
    expect(profile.descentTime_s).toBeCloseTo(TARGET_DESCENT_S, 6);
  });

  it("arrives at the surface having removed exactly the speed it built up", () => {
    const profile = descentProfileFor(luna, surveyor);
    // Free fall: v_ignition = v_entry + g·t_coast.
    expect(profile.ignitionSpeed_ms).toBeCloseTo(
      profile.entrySpeed_ms + luna.surfaceGravity_ms2 * profile.coastTime_s,
      6
    );
    // Braking: t_burn = v_ignition / net deceleration.
    expect(profile.burnTime_s).toBeCloseTo(
      profile.ignitionSpeed_ms / profile.netDeceleration_ms2,
      6
    );
  });

  it("starts the burn below the start altitude", () => {
    for (const [body, vehicle] of [
      [luna, surveyor],
      [titan, surveyor],
      [mars, phoenix],
      [venus, falcon],
    ] as const) {
      const profile = descentProfileFor(body, vehicle);
      expect(profile.ignitionAltitude_m).toBeGreaterThan(0);
      expect(profile.ignitionAltitude_m).toBeLessThan(profile.startAltitude_m);
    }
  });

  it("brakes from terminal velocity where the air caps the fall", () => {
    // Venus is the case that forced this: constant-g kinematics predict
    // 241 m/s at ignition, and 65 kg/m³ of carbon dioxide will not permit it.
    const profile = descentProfileFor(venus, falcon);
    const terminal = terminalVelocity(
      venus,
      0,
      wetMass(falcon),
      falcon.dragCoefficient,
      falcon.referenceArea_m2
    ) as number;
    expect(profile.ignitionSpeed_ms).toBeCloseTo(terminal, 6);
    expect(profile.startAltitude_m).toBeLessThan(2000);
  });

  it("gives a low-thrust vehicle a longer descent rather than a negative coast", () => {
    // Vikram on Titan brakes for most of the flight; the coast must not go
    // negative, which would put the ignition altitude above the start.
    const profile = descentProfileFor(titan, getVehicle("vikram"));
    expect(profile.coastTime_s).toBeGreaterThanOrEqual(3);
    expect(profile.ignitionAltitude_m).toBeLessThan(profile.startAltitude_m);
  });
});

describe("delta-v", () => {
  it("charges for the gravity fought during the burn", () => {
    const profile = descentProfileFor(luna, surveyor);
    // Δv must exceed the speed removed, because gravity keeps pulling while
    // the engine works. Anything less means the gravity-loss term is missing.
    expect(profile.deltaVRequired_ms).toBeGreaterThan(profile.ignitionSpeed_ms);
  });

  it("costs more on a heavier world with the same vehicle", () => {
    const light = descentProfileFor(getBody("callisto"), surveyor);
    const heavy = descentProfileFor(luna, surveyor);
    expect(heavy.deltaVRequired_ms).toBeGreaterThan(light.deltaVRequired_ms);
  });

  it("is a finite fraction of the tank for every pairing that can brake", () => {
    const profile = descentProfileFor(luna, apollo);
    expect(Number.isFinite(profile.deltaVRequired_ms)).toBe(true);
    expect(profile.deltaVRequired_ms).toBeLessThan(profile.deltaVBudget_ms);
  });
});

describe("crossrange", () => {
  it("stays inside its bounds on the smallest and largest descents", () => {
    for (const [body, vehicle] of [
      [getBody("mimas"), surveyor],
      [mars, falcon],
    ] as const) {
      const profile = descentProfileFor(body, vehicle);
      expect(profile.crossrange_m).toBeGreaterThanOrEqual(10);
      expect(profile.crossrange_m).toBeLessThanOrEqual(420);
    }
  });
});
