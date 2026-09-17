/**
 * The abort gate.
 *
 * This is the one computation in the module a pilot makes decisions on, so it
 * is checked against the algebra rather than against a recorded number: the
 * expectations below re-derive the finite-burn delta-v from the vehicle's
 * published thrust and the body's measured gravity, which is exactly what the
 * readout claims to be.
 */
import { getBody } from "../../bodies/catalog";
import { deltaV, getVehicle } from "../../sim/vehicles";
import {
  ABORT_HORIZON_S,
  abortAchieved,
  abortCapability,
  abortDeltaVRequired,
  secondsOfAbortMargin,
  type AbortState,
} from "../abort";
import type { AbortRule } from "../types";

const lm = getVehicle("apollo-lm");
const vikram = getVehicle("vikram");
const luna = getBody("luna");
const earth = getBody("earth");

const rule: AbortRule = { safeAltitude_m: 500, note: "climb out" };

function state(partial: Partial<AbortState> = {}): AbortState {
  const propellant = partial.propellant_kg ?? lm.propellantMass_kg;
  return {
    altitude_m: partial.altitude_m ?? 200,
    verticalSpeed_ms: partial.verticalSpeed_ms ?? -10,
    mass_kg: partial.mass_kg ?? lm.dryMass_kg + propellant,
    propellant_kg: propellant,
    gravity_ms2: partial.gravity_ms2 ?? luna.surfaceGravity_ms2,
  };
}

describe("abortDeltaVRequired", () => {
  it("matches the closed-form two-burn cost", () => {
    const s = state();
    const g = s.gravity_ms2;
    const a = lm.maxThrust_N / s.mass_kg;
    const net = a - g;
    const penalty = a / net;
    const arrest = 10 * penalty;
    const lost = 100 / (2 * net);
    const climb = Math.sqrt(2 * g * (rule.safeAltitude_m - (s.altitude_m - lost))) * penalty;

    expect(abortDeltaVRequired(s, lm, rule)).toBeCloseTo(arrest + climb, 6);
  });

  it("costs nothing when the vehicle is already safe and climbing", () => {
    expect(
      abortDeltaVRequired(state({ altitude_m: 600, verticalSpeed_ms: 4 }), lm, rule)
    ).toBe(0);
  });

  it("grows as the vehicle falls", () => {
    const high = abortDeltaVRequired(state({ altitude_m: 300 }), lm, rule);
    const low = abortDeltaVRequired(state({ altitude_m: 100 }), lm, rule);
    expect(low).toBeGreaterThan(high);
  });

  it("grows with the descent rate", () => {
    const slow = abortDeltaVRequired(state({ verticalSpeed_ms: -2 }), lm, rule);
    const fast = abortDeltaVRequired(state({ verticalSpeed_ms: -20 }), lm, rule);
    expect(fast).toBeGreaterThan(slow);
  });

  it("is infinite where the vehicle cannot lift itself", () => {
    // Vikram weighs 17 kN on Earth and pushes 3.2 — there is no abort from a
    // vehicle that cannot hold station, and the readout has to say so rather
    // than quoting a finite number nobody can spend.
    const onEarth = state({
      gravity_ms2: earth.surfaceGravity_ms2,
      mass_kg: vikram.dryMass_kg + vikram.propellantMass_kg,
      propellant_kg: vikram.propellantMass_kg,
    });
    expect(abortDeltaVRequired(onEarth, vikram, rule)).toBe(Infinity);
  });
});

describe("abortCapability", () => {
  it("is possible on a full tank and reports the margin", () => {
    const capability = abortCapability(state(), lm, rule);
    expect(capability.possible).toBe(true);
    expect(capability.availableDeltaV_ms).toBeCloseTo(deltaV(lm, lm.propellantMass_kg), 6);
    expect(capability.margin_ms).toBeCloseTo(
      capability.availableDeltaV_ms - capability.requiredDeltaV_ms,
      6
    );
    expect(capability.secondsRemaining).not.toBeNull();
  });

  it("shuts the gate when the tank can no longer pay for the climb", () => {
    const capability = abortCapability(state({ propellant_kg: 20, mass_kg: 6920 }), lm, rule);
    expect(capability.possible).toBe(false);
    expect(capability.secondsRemaining).toBeNull();
    expect(capability.reason).toContain("no longer");
  });

  it("says so when there is no thrust margin at all", () => {
    const capability = abortCapability(
      state({
        gravity_ms2: earth.surfaceGravity_ms2,
        mass_kg: vikram.dryMass_kg + vikram.propellantMass_kg,
        propellant_kg: vikram.propellantMass_kg,
      }),
      vikram,
      rule
    );
    expect(capability.possible).toBe(false);
    expect(capability.reason).toContain("cannot lift");
  });
});

describe("secondsOfAbortMargin", () => {
  it("counts down to the ground when the tank is generous", () => {
    // 200 m at 10 m/s down under 1.62 m/s²: the surface arrives in about
    // eleven seconds, and the full descent tank can pay for the climb from
    // anywhere above it.
    const seconds = secondsOfAbortMargin(state(), lm, rule);
    expect(seconds).toBeGreaterThan(10);
    expect(seconds).toBeLessThan(11.5);
  });

  it("closes well before the ground on a thin tank", () => {
    const thin = state({ altitude_m: 400, verticalSpeed_ms: -5, propellant_kg: 60, mass_kg: 6960 });
    const seconds = secondsOfAbortMargin(thin, lm, {
      safeAltitude_m: 450,
      note: "climb out",
    });
    expect(seconds).toBeGreaterThan(0);
    // The fall itself takes about twenty seconds; the decision does not last
    // anything like that long.
    expect(seconds).toBeLessThan(10);
  });

  it("caps at the horizon rather than projecting forever", () => {
    // Three kilometres up on Luna with a full descent tank: the ground is more
    // than a minute away and the gate is nowhere near closing, so the readout
    // stops counting instead of marching to the surface.
    const high = state({ altitude_m: 3000, verticalSpeed_ms: 0 });
    expect(secondsOfAbortMargin(high, lm, { safeAltitude_m: 100, note: "" })).toBe(
      ABORT_HORIZON_S
    );
  });
});

describe("abortAchieved", () => {
  it("needs both the altitude and a non-negative rate", () => {
    expect(abortAchieved(state({ altitude_m: 520, verticalSpeed_ms: 1 }), rule)).toBe(true);
    expect(abortAchieved(state({ altitude_m: 520, verticalSpeed_ms: 0 }), rule)).toBe(true);
    // Beresheet was above 150 m when it lost its engine and it still arrived:
    // passing through the altitude on the way down is not an abort.
    expect(abortAchieved(state({ altitude_m: 520, verticalSpeed_ms: -2 }), rule)).toBe(false);
    expect(abortAchieved(state({ altitude_m: 480, verticalSpeed_ms: 5 }), rule)).toBe(false);
  });
});
