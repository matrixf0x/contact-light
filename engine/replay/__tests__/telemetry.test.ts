/**
 * Telemetry and the timeline.
 *
 * The debrief screen is only as honest as this module. If an event is missing
 * the player is told nothing happened; if a sample is wrong they are shown a
 * descent they did not fly.
 */
import { getBody } from "../../bodies/catalog";
import { solveDescent } from "../../autopilot/solver";
import { flatProfile } from "../../terrain/profile";
import { TICK_HZ, type FlightConfig, type FlightInput } from "../../sim/flight";
import { APOLLO_LM, PHOENIX, VIKRAM } from "../../sim/vehicles";
import {
  CHANNELS,
  CHANNEL_ORDER,
  channelRange,
  sampleAtTick,
  sampleTelemetry,
} from "../telemetry";

const TERRAIN = flatProfile("test-plain", "luna", 400, 6);

function config(overrides: Partial<FlightConfig> = {}): FlightConfig {
  return {
    body: getBody("luna"),
    vehicle: APOLLO_LM,
    terrain: TERRAIN,
    startAltitude_m: 400,
    startDownrange_m: 1200,
    startVelocityX_ms: -4,
    startVelocityY_ms: -10,
    startAngle_rad: 0,
    targetX_m: 1200,
    seed: 20260917,
    ...overrides,
  };
}

function hold(throttle: number, seconds: number): FlightInput[] {
  return new Array(Math.round(seconds * TICK_HZ)).fill({ throttle, rotate: 0 as const });
}

describe("sampleTelemetry", () => {
  const solution = solveDescent(config());
  const series = sampleTelemetry(config(), solution.journal);

  it("samples the whole flight at the requested stride", () => {
    expect(series.samples.length).toBeGreaterThan(20);
    expect(series.samples[0]!.tick).toBe(0);
    // The final instant is always kept, whatever the stride landed on.
    expect(series.samples[series.samples.length - 1]!.tick).toBe(series.ticks);
  });

  it("starts at the mission's start state", () => {
    const first = series.samples[0]!;
    expect(first.altitude_m).toBeCloseTo(400, 3);
    expect(first.verticalSpeed_ms).toBeCloseTo(-10, 6);
  });

  it("marks ignition and touchdown", () => {
    const kinds = series.events.map((e) => e.kind);
    expect(kinds).toContain("ignition");
    expect(kinds).toContain("touchdown");
    expect(kinds).toContain("peak-descent");
  });

  it("orders the timeline", () => {
    const ticks = series.events.map((e) => e.tick);
    expect([...ticks].sort((a, b) => a - b)).toEqual(ticks);
  });

  it("reports zero dynamic pressure on an airless body", () => {
    expect(series.maxDynamicPressure_Pa).toBe(0);
    expect(series.events.some((e) => e.kind === "max-q")).toBe(false);
  });

  it("measures dynamic pressure where there is air", () => {
    const titan = config({ body: getBody("titan"), vehicle: VIKRAM });
    const solved = solveDescent(titan);
    const withAir = sampleTelemetry(titan, solved.journal);
    expect(withAir.maxDynamicPressure_Pa).toBeGreaterThan(0);
    expect(withAir.events.some((e) => e.kind === "max-q")).toBe(true);
  });

  it("names the flame-out when the tank runs dry", () => {
    // Phoenix carries 67 kg and burns 1.6 kg/s: held wide open it runs dry in
    // about forty seconds, well before nine kilometres of fall are used up.
    const dry = sampleTelemetry(
      config({ vehicle: PHOENIX, startAltitude_m: 9000 }),
      hold(1, 60)
    );
    expect(dry.events.some((e) => e.kind === "flameout")).toBe(true);
  });

  it("warns when the descent rate is still over the gear limit near the ground", () => {
    const dropped = sampleTelemetry(config({ startVelocityY_ms: -40 }), []);
    const warning = dropped.events.find((e) => e.kind === "gear-limit");
    expect(warning).toBeDefined();
    expect(warning!.altitude_m).toBeLessThan(50);
  });

  it("accumulates the impulse the engine actually delivered", () => {
    expect(series.totalImpulse_Ns).toBeGreaterThan(0);
    // Impulse and propellant are the same statement twice: I = ṁ·Isp·g0·t.
    const burned = APOLLO_LM.propellantMass_kg - solution.parPropellantRemaining_kg;
    expect(series.totalImpulse_Ns).toBeCloseTo(burned * APOLLO_LM.specificImpulse_s * 9.80665, 0);
  });
});

describe("sampleAtTick", () => {
  const solution = solveDescent(config());
  const series = sampleTelemetry(config(), solution.journal, { stride: 10 });

  it("clamps to the ends", () => {
    expect(sampleAtTick(series, -50)!.tick).toBe(0);
    expect(sampleAtTick(series, 10_000_000)!.tick).toBe(series.ticks);
  });

  it("returns the sample at or just before the requested tick", () => {
    const found = sampleAtTick(series, 105)!;
    expect(found.tick).toBeLessThanOrEqual(105);
    expect(found.tick).toBeGreaterThan(95);
  });
});

describe("channels", () => {
  const solution = solveDescent(config());
  const series = sampleTelemetry(config(), solution.journal);

  it("exposes every channel the debrief cycles through", () => {
    for (const channel of CHANNEL_ORDER) {
      expect(CHANNELS[channel]).toBeDefined();
      expect(CHANNELS[channel].label.length).toBeGreaterThan(0);
    }
  });

  it("gives a usable range for a flat channel rather than dividing by zero", () => {
    const range = channelRange("dynamicPressure", [series]);
    expect(range.max).toBeGreaterThan(range.min);
  });

  it("spans both series when two are compared", () => {
    const shallow = sampleTelemetry(config({ startAltitude_m: 120 }), solution.journal);
    const combined = channelRange("altitude", [series, shallow]);
    const deep = channelRange("altitude", [series]);
    expect(combined.max).toBeGreaterThanOrEqual(deep.max);
  });
});
