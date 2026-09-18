/**
 * The contingency formatters.
 *
 * Pure string and colour functions, tested here because the screens that use
 * them need Phaser and cannot be. Two rules are checked as rules rather than
 * as examples: every fault kind has a channel description (a missing one would
 * print `undefined` on the board), and nothing anywhere emits an emoji.
 */
import { CASES, type FaultEntry, type FaultKind } from "@engine/contingency";
import type { CaseStanding } from "../../store/contingencyLog";
import {
  abortColor,
  abortLine,
  boardLine,
  casebookHeader,
  durationLine,
  faultChannel,
  faultSummary,
  faultTimelineLine,
  outcomeColor,
  OUTCOME_LABELS,
  severityColor,
  severityMark,
  standingColor,
  standingLine,
  triggerLine,
} from "../contingencyFormat";
import { BAD, FAINT, GOOD, WARN } from "../theme";

const ALL_KINDS: readonly FaultKind[] = [
  "throttle-ceiling",
  "engine-dropout",
  "throttle-frozen",
  "attitude-jet-stuck",
  "attitude-loss",
  "thrust-offset",
  "altimeter-stale",
  "rate-blackout",
  "program-alarm",
];

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

function standing(overrides: Partial<CaseStanding> = {}): CaseStanding {
  return {
    caseId: CASES[0]!.id,
    outcome: overrides.outcome ?? "clean",
    objectiveMet: overrides.objectiveMet ?? true,
    time_s: overrides.time_s ?? 42,
    propellantRemaining_kg: overrides.propellantRemaining_kg ?? 90,
    faultsSeen: overrides.faultsSeen ?? 2,
    recordedAt_ms: overrides.recordedAt_ms ?? 0,
    attempts: overrides.attempts ?? 1,
  };
}

describe("severity", () => {
  it("colours a warning loudest", () => {
    expect(severityColor("warning")).toBe(BAD);
    expect(severityColor("caution")).toBe(WARN);
    expect(severityColor("advisory")).not.toBe(BAD);
  });

  it("marks severity with shapes as well as colour", () => {
    // Colour alone fails a screenshot, a monochrome display and a
    // red/green-blind player.
    const marks = new Set([
      severityMark("warning"),
      severityMark("caution"),
      severityMark("advisory"),
    ]);
    expect(marks.size).toBe(3);
  });
});

describe("faultChannel", () => {
  it("describes every kind the engine can produce", () => {
    for (const kind of ALL_KINDS) {
      expect(faultChannel(kind).length).toBeGreaterThan(5);
    }
  });
});

describe("triggerLine", () => {
  it("says where or when a fault arms", () => {
    expect(triggerLine({ kind: "start" })).toContain("lift-off");
    expect(triggerLine({ kind: "altitude", below_m: 195 })).toBe("below 195 m");
    expect(triggerLine({ kind: "time", at_s: 12 })).toBe("at T+12 s");
  });
});

describe("durationLine", () => {
  it("distinguishes a fault that clears from one that does not", () => {
    expect(durationLine(5)).toBe("5 s");
    expect(durationLine(undefined)).toBe("does not clear");
  });
});

describe("abortLine", () => {
  it("reads as unknown before the first tick", () => {
    expect(abortLine(null)).toBe("ABORT  —");
    expect(abortColor(null)).toBe(FAINT);
  });

  it("prints the margin as well as the verdict", () => {
    const line = abortLine({
      requiredDeltaV_ms: 40,
      availableDeltaV_ms: 120,
      margin_ms: 80,
      possible: true,
      secondsRemaining: 30,
      reason: "abort available",
    });
    // A gate open by 4 m/s and one open by 400 are the same word and a very
    // different decision, so the number has to be on the line.
    expect(line).toContain("80 m/s spare");
    expect(line).toContain("gate 30.0 s");
  });

  it("turns amber as the gate closes and red once it has", () => {
    const closing = {
      requiredDeltaV_ms: 40,
      availableDeltaV_ms: 45,
      margin_ms: 5,
      possible: true,
      secondsRemaining: 2,
      reason: "",
    };
    expect(abortColor(closing)).toBe(WARN);
    expect(abortColor({ ...closing, secondsRemaining: 40 })).toBe(GOOD);
    expect(
      abortColor({ ...closing, possible: false, margin_ms: -10, secondsRemaining: null })
    ).toBe(BAD);
  });

  it("gives the reason when an abort is off the table", () => {
    expect(
      abortLine({
        requiredDeltaV_ms: Infinity,
        availableDeltaV_ms: 12,
        margin_ms: -Infinity,
        possible: false,
        secondsRemaining: null,
        reason: "no thrust margin",
      })
    ).toContain("no thrust margin");
  });
});

describe("faultTimelineLine", () => {
  const entry: FaultEntry = {
    id: "engine",
    label: "MAIN ENG",
    detail: "engine off",
    severity: "warning",
    armedTime_s: 12.34,
    armedAltitude_m: 194.6,
    clearedTime_s: 17.34,
  };

  it("carries the arming time, altitude and the clear", () => {
    const line = faultTimelineLine(entry);
    expect(line).toContain("T+12.3 s");
    expect(line).toContain("195 m");
    expect(line).toContain("cleared T+17.3 s");
  });

  it("says plainly when a fault never cleared", () => {
    expect(faultTimelineLine({ ...entry, clearedTime_s: null })).toContain(
      "still active at the end"
    );
  });
});

describe("standing", () => {
  it("reads as unattempted when there is nothing stored", () => {
    expect(standingLine(null)).toBe("not attempted");
    expect(standingColor(null)).toBe(FAINT);
  });

  it("counts attempts in the plural only when there are several", () => {
    expect(standingLine(standing({ attempts: 1 }))).toContain("1 attempt");
    expect(standingLine(standing({ attempts: 4 }))).toContain("4 attempts");
  });

  it("colours by outcome", () => {
    expect(standingColor(standing({ outcome: "clean" }))).toBe(outcomeColor("clean"));
    expect(outcomeColor("lost")).toBe(BAD);
  });
});

describe("faultSummary", () => {
  it("summarises without repeating a channel", () => {
    for (const entry of CASES) {
      const summary = faultSummary(entry);
      expect(summary.length).toBeGreaterThan(0);
      const parts = summary.split(", ");
      expect(new Set(parts).size).toBe(parts.length);
    }
  });
});

describe("boardLine", () => {
  it("phrases none, some and all differently", () => {
    expect(boardLine(0, 0, 8)).toContain("none survived");
    expect(boardLine(3, 3, 8)).toBe("3 of 8 anomalies survived");
    expect(boardLine(8, 8, 8)).toBe("all 8 anomalies survived");
  });

  it("credits an abort, which saves the vehicle without meeting the objective", () => {
    // The bug this covers: eight flown aborts read "none survived yet" while
    // every one of their reports said "Aborted — vehicle saved".
    expect(boardLine(0, 8, 8)).toBe("8 of 8 vehicles saved, no landing yet");
    expect(boardLine(0, 8, 8)).not.toContain("none survived");
    expect(boardLine(2, 5, 8)).toBe("2 of 8 landed, 5 vehicles saved");
  });
});

describe("casebookHeader", () => {
  it("shows the landings and the saves as separate counts", () => {
    expect(casebookHeader(0, 3, 8)).toBe("THE CASEBOOK  ·  0 OF 8 LANDED  ·  3 VEHICLES SAVED");
  });

  it("says one vehicle, not one vehicles", () => {
    // The first abort a pilot ever flies is the most likely state this header
    // is ever read in, and it was the one it got wrong.
    expect(casebookHeader(0, 1, 8)).toBe("THE CASEBOOK  ·  0 OF 8 LANDED  ·  1 VEHICLE SAVED");
  });
});

describe("the whole formatter surface", () => {
  it("emits no emoji anywhere", () => {
    const strings = [
      ...ALL_KINDS.map(faultChannel),
      ...CASES.map(faultSummary),
      ...Object.values(OUTCOME_LABELS),
      severityMark("warning"),
      severityMark("caution"),
      severityMark("advisory"),
      standingLine(null),
      standingLine(standing()),
      boardLine(0, 0, 8),
      boardLine(0, 8, 8),
      boardLine(2, 5, 8),
      boardLine(8, 8, 8),
      casebookHeader(1, 4, 8),
      abortLine(null),
      durationLine(5),
      triggerLine({ kind: "start" }),
    ];
    for (const value of strings) {
      expect(value).not.toMatch(EMOJI);
    }
  });
});
