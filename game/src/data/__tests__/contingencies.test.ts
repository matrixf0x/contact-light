/**
 * Contingencies dressed as missions.
 *
 * The property that has to hold, and that nothing else would catch, is that
 * `flightConfigFor(mission)` and the engine's `configForPlan` produce the same
 * flight. The mission is what the flight screen, the solver and the verifier
 * build their config from; the plan is what the engine's own tests and the
 * board's par come from. If the two ever differ by a field, every stored run
 * on a case would replay to a different hash and read as tampered.
 */
import { CASES, encodeContingencyId, getCase } from "@engine/contingency";
import { getVehicle } from "@engine/sim/vehicles";
import { MISSION_SEED, flightConfigFor } from "../flightConfig";
import {
  contingencyCaseFor,
  contingencyConfig,
  contingencyIdFor,
  contingencyMission,
  isKnownContingencyId,
  missionFor,
} from "../contingencies";
import { getMission, hasMission, MISSIONS } from "../missions";

const entry = getCase("one-nozzle");

describe("missionFor", () => {
  it("builds the identical flight config the engine's planner does", () => {
    const mission = missionFor(entry);
    const fromMission = flightConfigFor(mission);
    const fromPlan = contingencyConfig(entry);

    expect(fromMission.body).toBe(fromPlan.body);
    expect(fromMission.vehicle).toBe(fromPlan.vehicle);
    expect(fromMission.terrain).toBe(fromPlan.terrain);
    expect(fromMission.startAltitude_m).toBe(fromPlan.startAltitude_m);
    expect(fromMission.startDownrange_m).toBe(fromPlan.startDownrange_m);
    expect(fromMission.startVelocityX_ms).toBe(fromPlan.startVelocityX_ms);
    expect(fromMission.startVelocityY_ms).toBe(fromPlan.startVelocityY_ms);
    expect(fromMission.startAngle_rad).toBe(fromPlan.startAngle_rad);
    expect(fromMission.targetX_m).toBe(fromPlan.targetX_m);
    expect(fromMission.seed).toBe(fromPlan.seed);
    expect(fromMission.seed).toBe(MISSION_SEED);
  });

  it("caches, because planning one generates nine hundred terrain samples", () => {
    expect(missionFor(entry)).toBe(missionFor(entry));
  });

  it("carries the case's part-filled tank into the mission", () => {
    const light = CASES.find((c) => c.propellantFraction < 1)!;
    const mission = missionFor(light);
    const roster = getVehicle(light.vehicleId);
    expect(mission.vehicle.propellantMass_kg).toBeCloseTo(
      roster.propellantMass_kg * light.propellantFraction,
      6
    );
    // The roster entry itself must not have been touched — every other screen
    // reads the vehicle from there.
    expect(roster.propellantMass_kg).toBeGreaterThan(mission.vehicle.propellantMass_kg);
  });

  it("uses the case's own id, so a stored run finds its way back", () => {
    expect(missionFor(entry).id).toBe(encodeContingencyId(entry.id));
  });

  it("builds a mission for every case in the book", () => {
    for (const each of CASES) {
      const mission = missionFor(each);
      expect(mission.name).toBe(each.name);
      expect(mission.brief.length).toBeGreaterThan(20);
      expect(mission.terrain.elevations_m.length).toBeGreaterThan(0);
    }
  });
});

describe("contingencyMission", () => {
  it("resolves a contingency id", () => {
    expect(contingencyMission(contingencyIdFor(entry))!.id).toBe(contingencyIdFor(entry));
  });

  it("returns null for anything that is not one", () => {
    // These ids come out of localStorage, so a null is the only safe answer.
    expect(contingencyMission("cg:retired")).toBeNull();
    expect(contingencyMission("xp:luna:surveyor:1")).toBeNull();
    expect(contingencyMission(MISSIONS[0]!.id)).toBeNull();
    expect(contingencyMission("")).toBeNull();
  });
});

describe("contingencyCaseFor", () => {
  it("finds the case behind a mission id", () => {
    expect(contingencyCaseFor(contingencyIdFor(entry))).toBe(entry);
  });

  it("is null for an authored mission, so the flight screen stays healthy", () => {
    expect(contingencyCaseFor(MISSIONS[0]!.id)).toBeNull();
  });
});

describe("the mission resolver", () => {
  it("resolves contingency ids through getMission", () => {
    for (const each of CASES) {
      const id = contingencyIdFor(each);
      expect(getMission(id).id).toBe(id);
      expect(hasMission(id)).toBe(true);
    }
  });

  it("still rejects an unknown id", () => {
    expect(hasMission("cg:nothing-like-this")).toBe(false);
    expect(() => getMission("cg:nothing-like-this")).toThrow(/Unknown mission/);
  });

  it("agrees with isKnownContingencyId", () => {
    expect(isKnownContingencyId(contingencyIdFor(entry))).toBe(true);
    expect(isKnownContingencyId("cg:nope")).toBe(false);
  });
});
