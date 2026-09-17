/**
 * Grading a contingency.
 *
 * The point under test is that there are two ways to end well. A pilot who
 * recognises an unflyable descent and climbs out has done the right thing, and
 * a system that only scored landings would mark that as a failure — which is
 * how most of the flights in the casebook were actually lost.
 */
import { DT } from "../../sim/flight";
import { advanceFaults } from "../arming";
import { assessContingency, faultLog, outcomeRank, type RunTermination } from "../assessment";
import { getCase } from "../casebook";
import type { ArmedFault, ContingencyCase } from "../types";

const cleanCase = getCase("tranquillity-1202");
const hardCase = getCase("one-nozzle");

function termination(partial: Partial<RunTermination> = {}): RunTermination {
  return {
    status: partial.status ?? "landed",
    grade: partial.grade ?? "clean",
    time_s: partial.time_s ?? 42,
    altitude_m: partial.altitude_m ?? 0,
    propellantRemaining_kg: partial.propellantRemaining_kg ?? 1200,
    abortDeclaredTime_s: partial.abortDeclaredTime_s ?? null,
    abortAchieved: partial.abortAchieved ?? false,
    reactionTime_s: partial.reactionTime_s ?? null,
  };
}

/** Arm a case's faults by walking the altitudes they trigger at. */
function armAll(entry: ContingencyCase): readonly ArmedFault[] {
  let faults: readonly ArmedFault[] = [];
  let tick = 0;
  for (const altitude of [entry.startAltitude_m, ...entry.faults.map(triggerAltitude)]) {
    faults = advanceFaults(entry.faults, faults, {
      tick,
      time_s: tick * DT,
      altitude_m: altitude,
    }).faults;
    tick += 60;
  }
  return faults;
}

function triggerAltitude(fault: ContingencyCase["faults"][number]): number {
  return fault.trigger.kind === "altitude" ? fault.trigger.below_m : 0;
}

describe("assessContingency", () => {
  it("meets a clean-objective case only on a clean landing", () => {
    const faults = armAll(cleanCase);
    expect(assessContingency(cleanCase, faults, termination()).objectiveMet).toBe(true);
    expect(
      assessContingency(cleanCase, faults, termination({ grade: "hard" })).objectiveMet
    ).toBe(false);
  });

  it("meets a hard-objective case on a hard landing", () => {
    const faults = armAll(hardCase);
    const result = assessContingency(hardCase, faults, termination({ grade: "hard" }));
    expect(result.outcome).toBe("damaged");
    expect(result.objectiveMet).toBe(true);
  });

  it("counts an achieved abort as saving the vehicle, not as meeting the case", () => {
    const result = assessContingency(
      cleanCase,
      armAll(cleanCase),
      termination({
        status: "flying",
        grade: "none",
        altitude_m: 540,
        abortDeclaredTime_s: 18,
        abortAchieved: true,
      })
    );
    expect(result.outcome).toBe("aborted");
    expect(result.objectiveMet).toBe(false);
    expect(result.notes[0]).toContain("vehicle lives");
  });

  it("says what a declared abort that did not work cost", () => {
    const result = assessContingency(
      cleanCase,
      armAll(cleanCase),
      termination({
        status: "crashed",
        grade: "crash",
        abortDeclaredTime_s: 30,
        abortAchieved: false,
      })
    );
    expect(result.outcome).toBe("lost");
    expect(result.notes.join(" ")).toContain("called the abort at T+30.0 s");
  });

  it("separates instrument faults from vehicle failures", () => {
    const instrumentsOnly = getCase("shackleton-stale");
    const result = assessContingency(
      instrumentsOnly,
      armAll(instrumentsOnly),
      termination({ grade: "hard" })
    );
    expect(result.notes.join(" ")).toContain("nothing wrong with the vehicle at all");
  });

  it("reports a reaction time as a measurement, not a mark", () => {
    const result = assessContingency(
      cleanCase,
      armAll(cleanCase),
      termination({ reactionTime_s: 1.4 })
    );
    expect(result.notes.join(" ")).toContain("1.4 s after the first alarm");
    expect(result.notes.join(" ")).toContain("not a mark");
  });

  it("notices a pilot who never touched anything", () => {
    const result = assessContingency(cleanCase, armAll(cleanCase), termination());
    expect(result.notes.join(" ")).toContain("never changed a command");
  });

  it("copes with a flight that ended before anything armed", () => {
    const result = assessContingency(
      cleanCase,
      [],
      termination({ status: "flying", grade: "none", abortAchieved: true, altitude_m: 600 })
    );
    expect(result.notes.join(" ")).toContain("before anything armed");
  });

  it("carries the fault log through with times and altitudes", () => {
    const result = assessContingency(cleanCase, armAll(cleanCase), termination());
    expect(result.faults).toHaveLength(cleanCase.faults.length);
    for (const entry of result.faults) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.armedAltitude_m).toBeGreaterThan(0);
    }
  });
});

describe("faultLog", () => {
  it("converts a cleared tick into seconds and leaves an active fault null", () => {
    const [spec] = cleanCase.faults;
    const armed: ArmedFault[] = [
      {
        spec: spec!,
        armedTick: 120,
        armedTime_s: 1,
        armedAltitude_m: 250,
        clearedTick: 360,
      },
      {
        spec: cleanCase.faults[1]!,
        armedTick: 240,
        armedTime_s: 2,
        armedAltitude_m: 180,
        clearedTick: null,
      },
    ];
    const log = faultLog(armed);
    expect(log[0]!.clearedTime_s).toBeCloseTo(3, 6);
    expect(log[1]!.clearedTime_s).toBeNull();
  });
});

describe("outcomeRank", () => {
  it("ranks a clean landing over a damaged one over an abort over a loss", () => {
    expect(outcomeRank("clean")).toBeGreaterThan(outcomeRank("damaged"));
    expect(outcomeRank("damaged")).toBeGreaterThan(outcomeRank("aborted"));
    expect(outcomeRank("aborted")).toBeGreaterThan(outcomeRank("lost"));
  });
});
