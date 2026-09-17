/**
 * The solver, flown.
 *
 * These are the feasibility gate. Each case is one of the campaign's shipped
 * missions, rebuilt from the same body, vehicle and start state, and the test
 * asserts the solver can actually land it. If one of these ever fails, the
 * mission is unwinnable and must not ship — that is the whole point of having
 * a solver rather than a designer's opinion.
 */
import { getBody } from "../../bodies/catalog";
import { elevationAt, findFlattestPad, generateProfile } from "../../terrain/profile";
import { runFlight, type FlightConfig } from "../../sim/flight";
import { getVehicle } from "../../sim/vehicles";
import { gradeDifficulty, solveDescent } from "../solver";

const SAMPLE_COUNT = 900;
const SAMPLE_SPACING_M = 6;

interface Case {
  readonly id: string;
  readonly bodyId: string;
  readonly vehicleId: string;
  readonly relief_m: number;
  readonly roughness: number;
  readonly startAltitude_m: number;
  readonly startVelocityX_ms: number;
  readonly startVelocityY_ms: number;
}

/** Mirrors `game/src/data/missions.ts`. Keep the two in step. */
const CASES: readonly Case[] = [
  {
    id: "luna-tranquillitatis",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    relief_m: 40,
    roughness: 0.42,
    startAltitude_m: 320,
    startVelocityX_ms: -6,
    startVelocityY_ms: -12,
  },
  {
    id: "luna-shackleton",
    bodyId: "luna",
    vehicleId: "vikram",
    relief_m: 150,
    roughness: 0.58,
    startAltitude_m: 340,
    startVelocityX_ms: 6,
    startVelocityY_ms: -7,
  },
  {
    id: "mars-jezero",
    bodyId: "mars",
    vehicleId: "phoenix",
    relief_m: 180,
    roughness: 0.5,
    startAltitude_m: 420,
    startVelocityX_ms: -11,
    startVelocityY_ms: -20,
  },
  {
    id: "titan-shore",
    bodyId: "titan",
    vehicleId: "vikram",
    relief_m: 90,
    roughness: 0.35,
    startAltitude_m: 400,
    startVelocityX_ms: 5,
    startVelocityY_ms: -9,
  },
  {
    id: "europa-fractures",
    bodyId: "europa",
    vehicleId: "vikram",
    relief_m: 120,
    roughness: 0.62,
    startAltitude_m: 300,
    startVelocityX_ms: -7,
    startVelocityY_ms: -11,
  },
  {
    id: "enceladus-tiger",
    bodyId: "enceladus",
    vehicleId: "vikram",
    relief_m: 70,
    roughness: 0.55,
    startAltitude_m: 260,
    startVelocityX_ms: 3,
    startVelocityY_ms: -6,
  },
];

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function configFor(spec: Case): FlightConfig {
  const terrain = generateProfile({
    id: `${spec.id}-terrain`,
    name: spec.id,
    bodyId: spec.bodyId,
    seed: hashString(spec.id),
    sampleCount: SAMPLE_COUNT,
    sampleSpacing_m: SAMPLE_SPACING_M,
    relief_m: spec.relief_m,
    roughness: spec.roughness,
  });

  const vehicle = getVehicle(spec.vehicleId);
  const pad = findFlattestPad(
    terrain,
    vehicle.gear.span_m * 3,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.35,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.65
  );

  const startX = pad.centerX_m - 160;
  const startClearance_m = Math.max(
    60,
    spec.startAltitude_m + elevationAt(terrain, pad.centerX_m) - elevationAt(terrain, startX)
  );

  return {
    body: getBody(spec.bodyId),
    vehicle,
    terrain,
    startAltitude_m: startClearance_m,
    startDownrange_m: startX,
    startVelocityX_ms: spec.startVelocityX_ms,
    startVelocityY_ms: spec.startVelocityY_ms,
    startAngle_rad: 0,
    targetX_m: pad.centerX_m,
    seed: 20260915,
  };
}

describe("mission feasibility gate", () => {
  for (const spec of CASES) {
    it(`lands ${spec.id}`, () => {
      const solution = solveDescent(configFor(spec));

      expect(solution.failure).toBe("");
      expect(solution.feasible).toBe(true);
      expect(solution.grade).toBe("clean");
      expect(solution.parPropellantRemaining_kg).toBeGreaterThan(0);
      expect(solution.parTime_s).toBeGreaterThan(1);
      // Par has to be reachable. A solution that stops 300 m from the pad
      // gives the accuracy term nothing to measure against.
      expect(solution.missDistance_m).toBeLessThan(60);
    });
  }
});

describe("solveDescent", () => {
  const config = configFor(CASES[0] as Case);

  it("is deterministic — same config, same par", () => {
    const a = solveDescent(config);
    const b = solveDescent(config);
    expect(b.parPropellantRemaining_kg).toBe(a.parPropellantRemaining_kg);
    expect(b.parTime_s).toBe(a.parTime_s);
    expect(b.journal.length).toBe(a.journal.length);
  });

  it("produces a journal that replays to the same landing", () => {
    const solution = solveDescent(config);
    const replayed = runFlight(config, solution.journal, solution.journal.length + 600);

    expect(replayed.status).toBe("landed");
    expect(replayed.propellant_kg).toBeCloseTo(solution.parPropellantRemaining_kg, 9);
    expect(replayed.time_s).toBeCloseTo(solution.parTime_s, 9);
  });

  it("spends less delta-v than the tank holds", () => {
    const solution = solveDescent(config);
    expect(solution.deltaVUsed_ms).toBeGreaterThan(0);
    expect(solution.deltaVUsed_ms).toBeLessThan(solution.deltaVBudget_ms);
  });

  it("reports an ignition altitude the descent could actually use", () => {
    const solution = solveDescent(config);
    expect(solution.ignitionAltitude_m).toBeGreaterThan(0);
    expect(solution.ignitionAltitude_m).toBeLessThan(config.startAltitude_m);
  });

  it("refuses a mission that starts too low to stop", () => {
    // 20 m up at 80 m/s: no vehicle stops in twenty metres from that.
    const doomed = { ...config, startAltitude_m: 20, startVelocityY_ms: -80 };
    const solution = solveDescent(doomed);
    expect(solution.feasible).toBe(false);
    expect(solution.failure.length).toBeGreaterThan(0);
  });
});

describe("gradeDifficulty", () => {
  it("orders by measured margin, not by reputation", () => {
    expect(gradeDifficulty(0.62)).toBe("routine");
    expect(gradeDifficulty(0.3)).toBe("demanding");
    expect(gradeDifficulty(0.12)).toBe("marginal");
    expect(gradeDifficulty(0.02)).toBe("knife-edge");
  });
});
