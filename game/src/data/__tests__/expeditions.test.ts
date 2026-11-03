/**
 * Expeditions as missions.
 *
 * The assertion that matters most is the config one: `flightConfigFor` and the
 * engine's `configForPlan` must produce the identical `FlightConfig`, because
 * the certifier sets par with one and the player flies the other. A single
 * differing field and every stored expedition run fails hash verification.
 */
import { configForPlan, encodeExpeditionId, planExpedition } from "@engine/expedition";
import { flightConfigFor, MISSION_SEED } from "../flightConfig";
import { expeditionIdFor, expeditionMission, expeditionPlan, isKnownExpeditionId, missionFor, planFor } from "../expeditions";
import { getMission, hasMission, MISSIONS } from "../missions";

const ref = { bodyId: "titan", vehicleId: "surveyor", seed: 7331 };
const id = encodeExpeditionId(ref);

describe("the flight configuration", () => {
  it("is byte-identical to the one the certifier flew", () => {
    const mission = missionFor(ref);
    expect(flightConfigFor(mission)).toEqual(configForPlan(planExpedition(ref)));
  });

  it("shares one seed with the engine", () => {
    expect(MISSION_SEED).toBe(configForPlan(planExpedition(ref)).seed);
  });
});

describe("missionFor", () => {
  it("names the pairing, and the modelled site separately", () => {
    const mission = missionFor(ref);
    expect(mission.name).toBe("Surveyor on Titan");
    expect(mission.site).toMatch(/^Survey site [0-9A-Z]{4}$/);
  });

  it("carries the plan's ground and start state", () => {
    const plan = planFor(ref);
    const mission = missionFor(ref);
    expect(mission.terrain).toBe(plan.terrain);
    expect(mission.startAltitude_m).toBe(plan.startAltitude_m);
    expect(mission.targetX_m).toBe(plan.targetX_m);
    expect(mission.brief).toBe(plan.brief);
  });

  it("uses the canonical id, so the flight log can find its own runs", () => {
    expect(missionFor(ref).id).toBe(expeditionIdFor(ref));
    // A non-canonical spelling of the same seed must resolve to the same
    // mission object, or a stored best would go missing.
    const padded = "xp:titna:surveyor:0005";
    expect(expeditionMission(padded)).toBeNull();
    expect(expeditionMission("xp:titan:surveyor:0005")?.id).toBe("xp:titan:surveyor:5");
  });

  it("caches, because building one generates terrain and searches it", () => {
    expect(missionFor(ref)).toBe(missionFor(ref));
    expect(planFor(ref)).toBe(planFor(ref));
  });
});

describe("expeditionMission", () => {
  it("returns null for an authored mission id", () => {
    expect(expeditionMission("luna-tranquillitatis")).toBeNull();
  });

  it("returns null for a body or vehicle this build dropped", () => {
    expect(expeditionMission("xp:tatooine:surveyor:1")).toBeNull();
    expect(expeditionMission("xp:luna:x-wing:1")).toBeNull();
  });
});

describe("expeditionPlan", () => {
  it("exposes the suitability the outfit screen prints", () => {
    const plan = expeditionPlan(id);
    expect(plan?.suitability.bodyId).toBe("titan");
    expect(plan?.suitability.notes.length).toBeGreaterThan(0);
  });

  it("is null for anything that is not an expedition id", () => {
    expect(expeditionPlan("mars-jezero")).toBeNull();
  });
});

describe("the mission registry", () => {
  it("resolves both kinds through one lookup", () => {
    expect(getMission("luna-tranquillitatis").id).toBe("luna-tranquillitatis");
    expect(getMission(id).id).toBe(id);
  });

  it("still throws for an id that is neither", () => {
    expect(() => getMission("not-a-mission")).toThrow(/Unknown mission/);
  });

  it("recognises both kinds without building either", () => {
    expect(hasMission("luna-tranquillitatis")).toBe(true);
    expect(hasMission(id)).toBe(true);
    expect(hasMission("xp:luna:x-wing:1")).toBe(false);
    expect(hasMission("")).toBe(false);
  });

  it("leaves the authored list untouched", () => {
    // The atlas adds worlds; it must not quietly add mission-select rows.
    // 11, not 6: the survey mission ("luna-survey-highlands"), the Surveyor
    // mission ("luna-procellarum"), and the Ceres/Mercury/Pluto missions
    // ("ceres-occator", "mercury-caloris", "pluto-sputnik") are all authored too.
    expect(MISSIONS).toHaveLength(11);
    expect(MISSIONS.every((m) => !isKnownExpeditionId(m.id))).toBe(true);
  });
});
