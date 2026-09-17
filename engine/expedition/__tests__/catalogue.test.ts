/**
 * The surveyed catalogue.
 *
 * The atlas draws directly off these functions on every cursor move, so they
 * have to be both cheap and totally ordered — a list that reshuffles itself
 * between two identical calls would make the cursor jump.
 */
import { BODIES } from "../../bodies/catalog";
import { VEHICLES } from "../../sim/vehicles";
import { atlasOrder, flyablePairings, refFor, suitabilityFor, surveyBody, surveyCatalogue } from "../catalogue";
import type { BodySurvey, VehicleSuitability } from "../types";

/** Look a survey up or fail the test with the id, rather than casting. */
function survey(bodyId: string): BodySurvey {
  const found = surveyCatalogue().find((entry) => entry.body.id === bodyId);
  if (!found) throw new Error(`no survey for "${bodyId}"`);
  return found;
}

/** The easiest pairing, or fail — callers have already asserted reachability. */
function easiest(entry: BodySurvey): VehicleSuitability {
  if (!entry.easiest) throw new Error(`${entry.body.id} has no flyable pairing`);
  return entry.easiest;
}

describe("surveyBody", () => {
  it("assesses every vehicle in the roster, in roster order", () => {
    const survey = surveyBody(BODIES[0]!);
    expect(survey.suitability).toHaveLength(VEHICLES.length);
    expect(survey.suitability.map((s) => s.vehicleId)).toEqual(VEHICLES.map((v) => v.id));
  });

  it("picks the lowest-challenge pairing that is not impossible", () => {
    for (const entry of surveyCatalogue()) {
      if (entry.unreachable) {
        expect(entry.easiest).toBeNull();
        continue;
      }
      const best = easiest(entry);
      expect(best.verdict).not.toBe("impossible");
      for (const pairing of entry.suitability) {
        if (pairing.verdict === "impossible") continue;
        expect(pairing.challenge).toBeGreaterThanOrEqual(best.challenge);
      }
    }
  });

  it("counts only the comfortable pairings as viable", () => {
    for (const entry of surveyCatalogue()) {
      const viable = entry.suitability.filter((s) => s.verdict === "viable").length;
      expect(entry.viableCount).toBe(viable);
    }
  });

  it("returns the identical survey on a second call", () => {
    const first = surveyBody(BODIES[3]!);
    expect(surveyBody(BODIES[3]!)).toBe(first);
  });
});

describe("the reachable catalogue", () => {
  it("leaves the small bodies unreachable, with the reason attached", () => {
    // Phobos, Deimos, Eros, Bennu and 67P are anchoring problems, and Earth
    // needs an entry phase. All six are listed, none is flyable.
    for (const id of ["phobos", "deimos", "eros", "bennu", "churyumov", "earth"]) {
      const entry = survey(id);
      expect(entry.unreachable).toBe(true);
      for (const pairing of entry.suitability) {
        expect(pairing.notes.length).toBeGreaterThan(0);
      }
    }
  });

  it("still leaves most of the catalogue flyable", () => {
    const reachable = surveyCatalogue().filter((s) => !s.unreachable);
    // Twenty-one of twenty-seven. If this drops sharply a constant moved.
    expect(reachable.length).toBeGreaterThanOrEqual(18);
    expect(reachable.length).toBeLessThan(BODIES.length);
  });

  it("reaches every body that has an authored mission", () => {
    // The six authored missions are proof these pairings fly, so a gate that
    // excluded one of them would be wrong by construction.
    for (const id of ["luna", "mars", "titan", "europa", "enceladus"]) {
      expect(survey(id).unreachable).toBe(false);
    }
  });
});

describe("atlasOrder", () => {
  it("keeps catalogue order in system mode", () => {
    expect(atlasOrder("system").map((s) => s.body.id)).toEqual(BODIES.map((b) => b.id));
  });

  it("sorts by challenge and pushes the unreachable to the end", () => {
    const ordered = atlasOrder("challenge");
    expect(ordered).toHaveLength(BODIES.length);

    let seenUnreachable = false;
    let previous = -Infinity;
    for (const entry of ordered) {
      if (entry.unreachable) {
        seenUnreachable = true;
        continue;
      }
      expect(seenUnreachable).toBe(false);
      const challenge = easiest(entry).challenge;
      expect(challenge).toBeGreaterThanOrEqual(previous);
      previous = challenge;
    }
    expect(seenUnreachable).toBe(true);
  });

  it("is stable: two identical calls give the identical order", () => {
    expect(atlasOrder("challenge").map((s) => s.body.id)).toEqual(
      atlasOrder("challenge").map((s) => s.body.id)
    );
  });
});

describe("flyablePairings", () => {
  it("contains no impossible pairing", () => {
    for (const pairing of flyablePairings()) {
      expect(pairing.verdict).not.toBe("impossible");
    }
  });

  it("is sorted easiest first", () => {
    const pairings = flyablePairings();
    for (let i = 1; i < pairings.length; i++) {
      expect(pairings[i]!.challenge).toBeGreaterThanOrEqual(pairings[i - 1]!.challenge);
    }
  });

  it("covers every reachable body", () => {
    const bodies = new Set(flyablePairings().map((p) => p.bodyId));
    for (const entry of surveyCatalogue()) {
      expect(bodies.has(entry.body.id)).toBe(!entry.unreachable);
    }
  });
});

describe("suitabilityFor", () => {
  it("finds a pairing by its two ids", () => {
    const entry = suitabilityFor("titan", "vikram");
    expect(entry?.bodyId).toBe("titan");
    expect(entry?.vehicleId).toBe("vikram");
  });

  it("returns null for ids this build does not have", () => {
    expect(suitabilityFor("tatooine", "vikram")).toBeNull();
    expect(suitabilityFor("titan", "x-wing")).toBeNull();
  });
});

describe("refFor", () => {
  it("masks the seed to 32 bits so the id and the terrain agree", () => {
    const pairing = flyablePairings()[0]!;
    expect(refFor(pairing, 2 ** 32 + 5).seed).toBe(5);
  });
});
