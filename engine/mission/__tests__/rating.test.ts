/**
 * Star ratings.
 *
 * The rule under test is that stars are cumulative and that every one of them
 * is measured against the solver's par, not a constant.
 */
import { APOLLO_LM } from "../../sim/vehicles";
import { rateRun, starGlyphs, type MissionPar, type RunPerformance } from "../rating";

const GEAR = APOLLO_LM.gear;

const PAR: MissionPar = {
  propellantRemaining_kg: 4000,
  time_s: 60,
  feasible: true,
};

function run(overrides: Partial<RunPerformance> = {}): RunPerformance {
  return {
    grade: "clean",
    propellantRemaining_kg: 3800,
    time_s: 64,
    missDistance_m: 4,
    verticalSpeed_ms: 1.1,
    ...overrides,
  };
}

describe("rateRun", () => {
  it("gives three stars for a clean, on-pad, efficient descent", () => {
    const rating = rateRun(PAR, run(), GEAR);
    expect(rating.stars).toBe(3);
    expect(rating.label).toBe("Textbook descent");
  });

  it("gives no stars for a crash and names the limit that did it", () => {
    const rating = rateRun(PAR, run({ grade: "crash", verticalSpeed_ms: 7.4 }), GEAR);
    expect(rating.stars).toBe(0);
    expect(rating.notes.join(" ")).toContain("7.4 m/s");
  });

  it("gives one star for a hard landing, however accurate", () => {
    const rating = rateRun(PAR, run({ grade: "hard", missDistance_m: 0.2 }), GEAR);
    expect(rating.stars).toBe(1);
  });

  it("withholds the third star for landing off the pad, and says by how much", () => {
    const rating = rateRun(PAR, run({ missDistance_m: 140 }), GEAR);
    expect(rating.stars).toBe(2);
    expect(rating.notes.join(" ")).toContain("140 m out");
  });

  it("withholds the third star for wasted propellant, and says how much was needed", () => {
    const rating = rateRun(PAR, run({ propellantRemaining_kg: 1200 }), GEAR);
    expect(rating.stars).toBe(2);
    expect(rating.notes.join(" ")).toContain("3200 kg");
  });

  it("measures against par rather than against the tank", () => {
    // Same absolute propellant, two different pars: the rating must differ.
    const generous = rateRun(PAR, run({ propellantRemaining_kg: 2000 }), GEAR);
    const tight = rateRun({ ...PAR, propellantRemaining_kg: 2200 }, run({ propellantRemaining_kg: 2000 }), GEAR);
    expect(generous.stars).toBe(2);
    expect(tight.stars).toBe(3);
  });

  it("never awards the third star on a mission the solver could not land", () => {
    const rating = rateRun({ ...PAR, feasible: false }, run(), GEAR);
    expect(rating.stars).toBe(2);
  });

  it("reports ratios the debrief can print", () => {
    const rating = rateRun(PAR, run({ propellantRemaining_kg: 2000, time_s: 30 }), GEAR);
    expect(rating.fuelRatio).toBeCloseTo(0.5, 9);
    expect(rating.timeRatio).toBeCloseTo(0.5, 9);
  });
});

describe("starGlyphs", () => {
  it("is typography, never emoji", () => {
    expect(starGlyphs(3)).toBe("●●●");
    expect(starGlyphs(1)).toBe("●○○");
    expect(starGlyphs(0)).toBe("○○○");
  });
});
