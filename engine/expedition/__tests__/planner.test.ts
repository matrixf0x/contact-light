/**
 * The planner.
 *
 * Determinism is the contract that matters here. The flight log stores a
 * reference and replays a journal against whatever `planExpedition` rebuilds,
 * so a plan that differed by one elevation sample between sessions would fail
 * hash verification on a run the player flew perfectly well.
 */
import { elevationAt, profileWidth } from "../../terrain/profile";
import { planExpedition, siteNameFor } from "../planner";
import type { ExpeditionRef } from "../types";

const luna: ExpeditionRef = { bodyId: "luna", vehicleId: "surveyor", seed: 4242 };
const titan: ExpeditionRef = { bodyId: "titan", vehicleId: "vikram", seed: 99 };

describe("determinism", () => {
  it("rebuilds an identical plan from the same reference", () => {
    const first = planExpedition(luna);
    const second = planExpedition(luna);
    expect(second.terrain.elevations_m).toEqual(first.terrain.elevations_m);
    expect(second.startAltitude_m).toBe(first.startAltitude_m);
    expect(second.startDownrange_m).toBe(first.startDownrange_m);
    expect(second.startVelocityX_ms).toBe(first.startVelocityX_ms);
    expect(second.startVelocityY_ms).toBe(first.startVelocityY_ms);
    expect(second.targetX_m).toBe(first.targetX_m);
  });

  it("changes the ground when the seed changes", () => {
    const rerolled = planExpedition({ ...luna, seed: 4243 });
    const original = planExpedition(luna);
    expect(rerolled.terrain.elevations_m).not.toEqual(original.terrain.elevations_m);
    expect(rerolled.siteName).not.toBe(original.siteName);
  });

  it("keeps the same body and vehicle across a re-roll", () => {
    const rerolled = planExpedition({ ...luna, seed: 777 });
    expect(rerolled.body.id).toBe("luna");
    expect(rerolled.vehicle.id).toBe("surveyor");
  });
});

describe("the site", () => {
  it("is named honestly as a modelled survey site", () => {
    expect(planExpedition(luna).siteName).toBe(siteNameFor(luna));
    expect(planExpedition(luna).siteName).toMatch(/^Survey site [0-9A-Z]{4}$/);
  });

  it("is marked as not measured, because no DEM has been imported", () => {
    expect(planExpedition(luna).terrain.measured).toBe(false);
  });

  it("carries the body id the flight model will look up", () => {
    expect(planExpedition(titan).terrain.bodyId).toBe("titan");
  });
});

describe("the start state", () => {
  it("puts the pad inside the middle of the profile", () => {
    const plan = planExpedition(luna);
    const width = profileWidth(plan.terrain);
    expect(plan.targetX_m).toBeGreaterThan(width * 0.3);
    expect(plan.targetX_m).toBeLessThan(width * 0.7);
  });

  it("starts off to one side so there is a translation to fly", () => {
    const plan = planExpedition(luna);
    expect(Math.abs(plan.startDownrange_m - plan.targetX_m)).toBeGreaterThan(5);
  });

  it("starts inside the profile, never off the end of the ground", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planExpedition({ ...luna, seed });
      expect(plan.startDownrange_m).toBeGreaterThan(0);
      expect(plan.startDownrange_m).toBeLessThan(profileWidth(plan.terrain));
    }
  });

  it("approaches from both sides across a set of seeds", () => {
    // One-sided approaches would make every re-roll the same flight with a
    // different skyline.
    const sides = new Set<boolean>();
    for (let seed = 1; seed <= 24; seed++) {
      const plan = planExpedition({ ...luna, seed });
      sides.add(plan.startDownrange_m < plan.targetX_m);
    }
    expect(sides.size).toBe(2);
  });

  it("aims the initial drift at the pad", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const plan = planExpedition({ ...luna, seed });
      const toward = plan.targetX_m - plan.startDownrange_m;
      expect(Math.sign(plan.startVelocityX_ms)).toBe(Math.sign(toward));
    }
  });

  it("descends rather than climbs", () => {
    expect(planExpedition(luna).startVelocityY_ms).toBeLessThan(0);
  });

  it("clears the ground under the start point, not under the pad", () => {
    // The sim measures altitude above whatever is directly below. A start
    // sitting in a hollow needs the difference added back, or the descent ends
    // below the target and flies into the rising slope.
    for (let seed = 1; seed <= 16; seed++) {
      const plan = planExpedition({ ...luna, seed });
      const groundAtStart = elevationAt(plan.terrain, plan.startDownrange_m);
      const groundAtPad = elevationAt(plan.terrain, plan.targetX_m);
      const absoluteStart = groundAtStart + plan.startAltitude_m;
      expect(absoluteStart).toBeGreaterThan(groundAtPad + plan.vehicle.halfHeight_m);
    }
  });
});

describe("terrain scale", () => {
  it("scales the map with the descent rather than fixing it in metres", () => {
    // Mimas asks for a 116 m descent and Mars a three-kilometre one; a single
    // sample spacing cannot serve both.
    const small = planExpedition({ bodyId: "mimas", vehicleId: "surveyor", seed: 5 });
    const large = planExpedition({ bodyId: "mars", vehicleId: "phoenix", seed: 5 });
    expect(large.terrain.sampleSpacing_m).toBeGreaterThan(small.terrain.sampleSpacing_m);
    expect(profileWidth(large.terrain)).toBeGreaterThan(profileWidth(small.terrain));
  });

  it("never builds ground taller than the descent that flies over it", () => {
    // `generateProfile` sums octaves, so the finished peak-to-trough range is
    // several times the amplitude it is handed. Terrain that outgrew the
    // descent would put the pad above the release point.
    for (const ref of [
      { bodyId: "mars", vehicleId: "falcon9-booster", seed: 5 },
      { bodyId: "luna", vehicleId: "apollo-lm", seed: 5 },
      { bodyId: "mimas", vehicleId: "surveyor", seed: 5 },
      { bodyId: "venus", vehicleId: "falcon9-booster", seed: 5 },
    ]) {
      const plan = planExpedition(ref);
      const elevations = plan.terrain.elevations_m;
      const relief = Math.max(...elevations) - Math.min(...elevations);
      expect(relief).toBeLessThan(plan.startAltitude_m);
    }
  });
});

describe("the brief", () => {
  it("leads with the verdict and adds the binding constraints", () => {
    const plan = planExpedition(titan);
    expect(plan.brief.startsWith(plan.suitability.headline)).toBe(true);
    expect(plan.brief.length).toBeGreaterThan(plan.suitability.headline.length);
  });

  it("exists even for a pairing that cannot fly", () => {
    const plan = planExpedition({ bodyId: "mars", vehicleId: "apollo-lm", seed: 1 });
    expect(plan.suitability.verdict).toBe("impossible");
    expect(plan.brief).toMatch(/cannot hold itself up/);
    // The screen still draws the ground it would have flown against, so the
    // plan must not be degenerate.
    expect(plan.startAltitude_m).toBeGreaterThan(0);
    expect(plan.terrain.elevations_m.length).toBeGreaterThan(0);
  });
});
