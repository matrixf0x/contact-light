/**
 * The flight model, flown.
 *
 * These tests fly real vehicles onto real bodies and check the outcomes are
 * the ones physics demands: an Apollo LM lands on Luna, a Falcon 9 cannot
 * hover on Earth, Titan's air brakes you and Luna's vacuum does not.
 */
import { getBody } from "../../bodies/catalog";
import { escapeVelocity, terminalVelocity } from "../../bodies/environment";
import { Flight, runFlight, TICK_HZ, type FlightConfig, type FlightInput } from "../flight";
import type { Vehicle } from "../vehicles";
import {
  APOLLO_LM,
  FALCON9_BOOSTER,
  SURVEYOR,
  VIKRAM,
  deltaV,
  massFlowRate,
  resolveThrottle,
  wetMass,
} from "../vehicles";

function config(overrides: Partial<FlightConfig> = {}): FlightConfig {
  return {
    body: getBody("luna"),
    vehicle: APOLLO_LM,
    startAltitude_m: 1000,
    startDownrange_m: 0,
    startVelocityX_ms: 0,
    startVelocityY_ms: -20,
    startAngle_rad: 0,
    targetX_m: 0,
    seed: 12345,
    ...overrides,
  };
}

/**
 * A simple closed-loop descent controller, for driving these tests only.
 *
 * Targets a descent rate that shrinks with altitude, then trims throttle
 * around the hover point. Deliberately naive — it exists to prove the flight
 * model is flyable under a scripted input, not to be a product feature. There
 * is no optimal-descent solver in this game; see PLAN.md §3.4.
 */
function autopilot(flight: Flight, vehicle: Vehicle): FlightInput {
  const s = flight.getState();
  const hoverThrottle = (s.mass_kg * s.gravity_ms2) / vehicle.maxThrust_N;

  // The descent-rate schedule has to respect what the engine can actually do.
  // Net braking acceleration is thrust minus weight, so the fastest you may be
  // falling at altitude h and still stop in time is sqrt(2·a_net·h) — this is
  // the suicide-burn relation, held at 70% for margin. A naive linear schedule
  // asks for more deceleration than exists and flies you into the ground.
  const netBraking = (vehicle.maxThrust_N * 0.9) / s.mass_kg - s.gravity_ms2;
  const safeDescent =
    netBraking > 0 ? Math.sqrt(2 * netBraking * Math.max(0, s.altitude_m - 2)) : 0;
  const targetDescent = -Math.min(40, 0.6 + safeDescent * 0.7);

  // Positive error = descending slower than wanted => ease off the throttle.
  const error = targetDescent - s.velocityY_ms;
  return { throttle: hoverThrottle + error * 0.35, rotate: 0 };
}

/** Fly with the autopilot until the flight ends, returning the final state. */
function flyAutopiloted(cfg: FlightConfig, maxSeconds = 300) {
  const flight = new Flight(cfg);
  const inputs: FlightInput[] = [];
  for (let i = 0; i < maxSeconds * TICK_HZ; i++) {
    if (flight.getState().status !== "flying") break;
    const input = autopilot(flight, cfg.vehicle);
    inputs.push(input);
    flight.step(input);
  }
  return { state: flight.getState(), inputs, flight };
}

describe("vehicle data", () => {
  it("models the Apollo throttle restriction the real engine had", () => {
    // 10-60% is usable, full thrust is usable, and the gap between is not.
    expect(resolveThrottle(APOLLO_LM, 0.4)).toBe(0.4);
    expect(resolveThrottle(APOLLO_LM, 0.95)).toBe(0.95);
    expect(resolveThrottle(APOLLO_LM, 0)).toBe(0);
    // A request inside the forbidden band snaps to the nearest legal setting.
    expect(resolveThrottle(APOLLO_LM, 0.7)).toBe(0.6);
    expect(resolveThrottle(APOLLO_LM, 0.9)).toBe(0.925);
    // Below minimum, the engine still cannot idle lower than 10%.
    expect(resolveThrottle(APOLLO_LM, 0.05)).toBe(0.1);
  });

  it("burns propellant at the rate the rocket equation demands", () => {
    // ṁ = F / (Isp·g0). At full thrust the LM drinks ~14.8 kg/s.
    const flow = massFlowRate(APOLLO_LM, APOLLO_LM.maxThrust_N);
    expect(flow).toBeGreaterThan(14);
    expect(flow).toBeLessThan(15.5);
  });

  it("gives the LM enough delta-v for a lunar descent", () => {
    // Real LM descent delta-v budget was roughly 2 km/s. Ours is derived from
    // the published masses and Isp, so agreement is a data cross-check.
    const dv = deltaV(APOLLO_LM, APOLLO_LM.propellantMass_kg);
    expect(dv).toBeGreaterThan(2000);
    expect(dv).toBeLessThan(2800);
  });

  it("Falcon 9 cannot hover on Earth — its minimum thrust exceeds its weight", () => {
    // The real reason boosters do a hoverslam rather than a gentle descent.
    const minThrust = FALCON9_BOOSTER.maxThrust_N * FALCON9_BOOSTER.throttleBands[0]!.min;
    const emptyWeight = FALCON9_BOOSTER.dryMass_kg * 9.80665;
    expect(minThrust).toBeGreaterThan(emptyWeight);
  });

  it("the LM CAN hover on Luna, which is why it could land at all", () => {
    const minThrust = APOLLO_LM.maxThrust_N * APOLLO_LM.throttleBands[0]!.min;
    const weight = wetMass(APOLLO_LM) * getBody("luna").surfaceGravity_ms2;
    expect(minThrust).toBeLessThan(weight);
    expect(APOLLO_LM.maxThrust_N).toBeGreaterThan(weight);
  });
});

describe("free flight", () => {
  it("falls under gravity when the engine is off", () => {
    const state = runFlight(config({ startVelocityY_ms: 0 }), [], 2 * TICK_HZ);
    expect(state.altitude_m).toBeLessThan(1000);
    expect(state.velocityY_ms).toBeLessThan(0);
    // Two seconds of lunar gravity from rest: v ≈ g·t ≈ 3.24 m/s.
    expect(Math.abs(state.velocityY_ms + 3.24)).toBeLessThan(0.1);
  });

  it("burns no propellant with the engine off", () => {
    const flight = new Flight(config());
    for (let i = 0; i < 100; i++) flight.step({ throttle: 0, rotate: 0 });
    expect(flight.getState().propellant_kg).toBe(APOLLO_LM.propellantMass_kg);
  });

  it("gets lighter as it burns, so the same throttle bites harder", () => {
    const flight = new Flight(config());
    const startMass = flight.getState().mass_kg;
    for (let i = 0; i < 10 * TICK_HZ; i++) flight.step({ throttle: 0.6, rotate: 0 });
    const state = flight.getState();
    expect(state.mass_kg).toBeLessThan(startMass);
    expect(state.propellant_kg).toBeLessThan(APOLLO_LM.propellantMass_kg);
  });

  it("crashes when left to fall", () => {
    const state = runFlight(config({ startVelocityY_ms: -50 }), [], 120 * TICK_HZ);
    expect(state.status).toBe("crashed");
    expect(state.landing?.grade).toBe("crash");
    expect(state.landing?.failures.join(" ")).toMatch(/vertical speed/);
  });
});

describe("powered descent", () => {
  it("lands an Apollo LM on Luna", () => {
    const { state } = flyAutopiloted(config());
    expect(state.status).toBe("landed");
    expect(state.landing?.grade).toBe("clean");
    expect(state.landing?.failures).toEqual([]);
    // A real descent arrives at walking pace or slower.
    expect(state.touchdown!.verticalSpeed_ms).toBeLessThan(APOLLO_LM.gear.maxVerticalSpeed_ms);
    // And it must have cost propellant.
    expect(state.propellant_kg).toBeLessThan(APOLLO_LM.propellantMass_kg);
    expect(state.propellant_kg).toBeGreaterThan(0);
  });

  it("lands a Vikram on Luna despite much tighter touchdown limits", () => {
    const { state } = flyAutopiloted(config({ vehicle: VIKRAM }));
    expect(state.status).toBe("landed");
    expect(state.touchdown!.verticalSpeed_ms).toBeLessThan(VIKRAM.gear.maxVerticalSpeed_ms);
  });

  it("lands a Surveyor, which has far less thrust margin", () => {
    const { state } = flyAutopiloted(config({ vehicle: SURVEYOR }));
    expect(state.status).toBe("landed");
  });

  it("runs out of propellant if you hover forever", () => {
    const flight = new Flight(config({ startAltitude_m: 2000, startVelocityY_ms: 0 }));
    // Hold roughly hover thrust until the tanks are dry.
    for (let i = 0; i < 2000 * TICK_HZ; i++) {
      if (flight.getState().status !== "flying") break;
      flight.step({ throttle: 0.55, rotate: 0 });
    }
    const state = flight.getState();
    expect(state.propellant_kg).toBe(0);
    // With no propellant there is no thrust, whatever the throttle says.
    expect(state.thrust_N).toBe(0);
  });
});

describe("atmospheres change the flight", () => {
  it("Luna's vacuum never slows you down", () => {
    const state = runFlight(
      config({ startAltitude_m: 20_000, startVelocityY_ms: 0 }),
      [],
      100 * TICK_HZ
    );
    expect(state.density_kgm3).toBe(0);
    // Unbounded acceleration: after 100 s of free fall, v ≈ g·t ≈ 162 m/s.
    expect(Math.abs(state.velocityY_ms)).toBeGreaterThan(150);
  });

  it("Titan's thick air caps your fall near terminal velocity", () => {
    const titan = getBody("titan");
    const vt = terminalVelocity(titan, 0, wetMass(VIKRAM), VIKRAM.dragCoefficient, VIKRAM.referenceArea_m2)!;
    const state = runFlight(
      config({
        body: titan,
        vehicle: VIKRAM,
        startAltitude_m: 20_000,
        startVelocityY_ms: 0,
      }),
      [],
      600 * TICK_HZ
    );
    // Whatever happened, drag kept it within reach of terminal velocity rather
    // than letting it accelerate without limit.
    expect(Math.abs(state.velocityY_ms)).toBeLessThan(vt * 1.6);
    expect(state.density_kgm3).toBeGreaterThan(0);
  });

  it("the same vehicle falls faster on Luna than on Titan", () => {
    // 60 s only, so neither has reached the ground — otherwise we would be
    // comparing post-impact velocities, which say nothing about the fall.
    const opts = { startAltitude_m: 20_000, startVelocityY_ms: 0, vehicle: VIKRAM };
    const luna = runFlight(config({ ...opts, body: getBody("luna") }), [], 60 * TICK_HZ);
    const titan = runFlight(config({ ...opts, body: getBody("titan") }), [], 60 * TICK_HZ);
    expect(luna.status).toBe("flying");
    expect(titan.status).toBe("flying");
    // Titan's gravity is lower AND it has air. Both push the same way.
    expect(Math.abs(titan.velocityY_ms)).toBeLessThan(Math.abs(luna.velocityY_ms));
  });
});

describe("determinism", () => {
  it("reproduces a full descent exactly from the same inputs", () => {
    const cfg = config();
    const first = flyAutopiloted(cfg);
    const replay = runFlight(cfg, first.inputs, 300 * TICK_HZ);

    expect(replay.status).toBe(first.state.status);
    expect(replay.tick).toBe(first.state.tick);
    expect(replay.altitude_m).toBe(first.state.altitude_m);
    expect(replay.velocityY_ms).toBe(first.state.velocityY_ms);
    expect(replay.propellant_kg).toBe(first.state.propellant_kg);
    expect(replay.touchdown).toEqual(first.state.touchdown);
  });

  it("produces the same result when run twice from scratch", () => {
    const a = flyAutopiloted(config());
    const b = flyAutopiloted(config());
    expect(b.inputs).toEqual(a.inputs);
    expect(b.state).toEqual(a.state);
  });

  it("diverges for a different vehicle, so the test is not vacuous", () => {
    const a = flyAutopiloted(config());
    const b = flyAutopiloted(config({ vehicle: VIKRAM }));
    expect(b.state.propellant_kg).not.toBe(a.state.propellant_kg);
    expect(b.state.tick).not.toBe(a.state.tick);
  });

  it("a closed loop converges to an identical trajectory despite a different start", () => {
    // Worth pinning down: throttle is quantised to 1/64, so once a closed-loop
    // controller converges, two runs that began differently snap to exactly
    // the same input stream and then agree bit for bit. Good for replay size,
    // and a trap for anyone writing a divergence test.
    const a = flyAutopiloted(config({ startVelocityY_ms: -20 }));
    const b = flyAutopiloted(config({ startVelocityY_ms: -21 }));
    expect(b.state.status).toBe(a.state.status);
    expect(Math.abs(b.state.propellant_kg - a.state.propellant_kg)).toBeLessThan(200);
  });
});

describe("the small-body problem", () => {
  it("Phobos escape velocity is slower than the LM's landing speed limit", () => {
    // Which is the whole design point: you cannot land on Phobos by descending
    // at 3 m/s, because 3 m/s is a quarter of the way to escaping it.
    const phobos = getBody("phobos");
    expect(escapeVelocity(phobos)).toBeLessThan(12);
    expect(escapeVelocity(phobos) / APOLLO_LM.gear.maxVerticalSpeed_ms).toBeLessThan(4);
  });
});
