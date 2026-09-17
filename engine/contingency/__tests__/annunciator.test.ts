/**
 * The caution and warning panel.
 *
 * Lamps are ordered loudest-first because the panel is read under time
 * pressure, and a warning that sorted below an advisory would be the one thing
 * the pilot missed. The master alarm latches, which is what makes silencing it
 * a decision rather than a formality.
 */
import { DT } from "../../sim/flight";
import { annunciatorState, FRESH_SECONDS, severityRank, shouldRingAlarm } from "../annunciator";
import { advanceFaults } from "../arming";
import type { ArmedFault, FaultSpec } from "../types";

const advisory: FaultSpec = {
  id: "low",
  kind: "program-alarm",
  label: "PROP LOW",
  detail: "low level",
  severity: "advisory",
  trigger: { kind: "start" },
};

const warning: FaultSpec = {
  id: "engine",
  kind: "engine-dropout",
  label: "MAIN ENG",
  detail: "engine off",
  severity: "warning",
  trigger: { kind: "altitude", below_m: 200 },
  clearsAfter_s: 5,
};

function arm(specs: readonly FaultSpec[], altitude_m: number, tick: number): readonly ArmedFault[] {
  return advanceFaults(specs, [], { tick, time_s: tick * DT, altitude_m }).faults;
}

describe("severityRank", () => {
  it("orders advisory below caution below warning", () => {
    expect(severityRank("advisory")).toBeLessThan(severityRank("caution"));
    expect(severityRank("caution")).toBeLessThan(severityRank("warning"));
  });
});

describe("annunciatorState", () => {
  it("is empty with nothing armed", () => {
    const panel = annunciatorState([], 0, false);
    expect(panel.lights).toHaveLength(0);
    expect(panel.worstSeverity).toBeNull();
  });

  it("puts the warning above the advisory", () => {
    const faults = arm([advisory, warning], 180, 100);
    const panel = annunciatorState(faults, 100, true);
    expect(panel.lights.map((light) => light.id)).toEqual(["engine", "low"]);
    expect(panel.worstSeverity).toBe("warning");
    expect(panel.masterAlarm).toBe(true);
  });

  it("ages a lamp out of freshness and counts it down", () => {
    const faults = arm([warning], 180, 0);
    const fresh = annunciatorState(faults, 0, false).lights[0]!;
    expect(fresh.fresh).toBe(true);
    expect(fresh.age_s).toBe(0);
    expect(fresh.clearsIn_s).toBeCloseTo(5, 6);

    const later = annunciatorState(faults, Math.ceil(FRESH_SECONDS / DT), false).lights[0]!;
    expect(later.fresh).toBe(false);
    expect(later.clearsIn_s).toBeLessThan(5 - FRESH_SECONDS + 0.01);
  });

  it("has no countdown on a fault that never clears", () => {
    const faults = arm([advisory], 400, 0);
    expect(annunciatorState(faults, 0, false).lights[0]!.clearsIn_s).toBeNull();
  });

  it("drops a cleared fault off the panel", () => {
    const armed = arm([warning], 180, 0);
    const cleared = advanceFaults([warning], armed, {
      tick: 601,
      time_s: 601 * DT,
      altitude_m: 100,
    }).faults;
    expect(annunciatorState(cleared, 601, false).lights).toHaveLength(0);
  });
});

describe("shouldRingAlarm", () => {
  it("does not ring for an advisory that was lit at lift-off", () => {
    expect(shouldRingAlarm(arm([advisory], 400, 0))).toBe(false);
  });

  it("rings for anything louder", () => {
    expect(shouldRingAlarm(arm([warning], 180, 0))).toBe(true);
  });
});
