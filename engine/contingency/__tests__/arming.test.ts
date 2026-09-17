/**
 * Fault arming.
 *
 * Two properties are worth more than the rest: a fault arms once and never
 * re-arms, and a cleared fault genuinely gives its channel back. Without the
 * first, a fault triggered on an altitude the vehicle crosses twice (an abort
 * climbs back through it) would fire again on the way up; without the second,
 * "clears after 5 s" would be a lie and the case would be unflyable.
 */
import { DT } from "../../sim/flight";
import {
  activeFaults,
  advanceFaults,
  durationTicks,
  firstSurpriseTick,
  triggerMet,
} from "../arming";
import type { FaultSpec } from "../types";

const dropout: FaultSpec = {
  id: "engine",
  kind: "engine-dropout",
  label: "MAIN ENG",
  detail: "engine off",
  severity: "warning",
  trigger: { kind: "altitude", below_m: 200 },
  clearsAfter_s: 5,
};

const lowLevel: FaultSpec = {
  id: "low",
  kind: "program-alarm",
  label: "PROP LOW",
  detail: "low level",
  severity: "advisory",
  trigger: { kind: "start" },
};

const timed: FaultSpec = {
  id: "timed",
  kind: "rate-blackout",
  label: "IMU",
  detail: "rates lost",
  severity: "caution",
  trigger: { kind: "time", at_s: 12 },
};

describe("triggerMet", () => {
  it("arms a start trigger immediately", () => {
    expect(triggerMet(lowLevel, { tick: 0, time_s: 0, altitude_m: 400 })).toBe(true);
  });

  it("arms an altitude trigger at or below the threshold", () => {
    expect(triggerMet(dropout, { tick: 1, time_s: 0, altitude_m: 201 })).toBe(false);
    expect(triggerMet(dropout, { tick: 1, time_s: 0, altitude_m: 200 })).toBe(true);
    expect(triggerMet(dropout, { tick: 1, time_s: 0, altitude_m: 10 })).toBe(true);
  });

  it("arms a time trigger at or after the mark", () => {
    expect(triggerMet(timed, { tick: 1, time_s: 11.9, altitude_m: 10 })).toBe(false);
    expect(triggerMet(timed, { tick: 1, time_s: 12, altitude_m: 10 })).toBe(true);
  });
});

describe("durationTicks", () => {
  it("is null for a fault that never clears", () => {
    expect(durationTicks(lowLevel)).toBeNull();
  });

  it("rounds to whole ticks and never to zero", () => {
    expect(durationTicks(dropout)).toBe(600);
    expect(durationTicks({ ...dropout, clearsAfter_s: 0.001 })).toBe(1);
  });
});

describe("advanceFaults", () => {
  it("arms nothing before the trigger", () => {
    const step = advanceFaults([dropout], [], { tick: 0, time_s: 0, altitude_m: 300 });
    expect(step.faults).toHaveLength(0);
    expect(step.armed).toHaveLength(0);
  });

  it("records where and when a fault armed", () => {
    const step = advanceFaults([dropout], [], { tick: 120, time_s: 1, altitude_m: 195 });
    expect(step.armed).toHaveLength(1);
    expect(step.faults[0]!.armedTick).toBe(120);
    expect(step.faults[0]!.armedAltitude_m).toBe(195);
    expect(step.faults[0]!.clearedTick).toBeNull();
  });

  it("clears the fault once its duration has run", () => {
    let faults = advanceFaults([dropout], [], { tick: 100, time_s: 100 * DT, altitude_m: 190 })
      .faults;

    const before = advanceFaults([dropout], faults, {
      tick: 699,
      time_s: 699 * DT,
      altitude_m: 120,
    });
    expect(activeFaults(before.faults)).toHaveLength(1);
    expect(before.cleared).toHaveLength(0);

    const after = advanceFaults([dropout], before.faults, {
      tick: 700,
      time_s: 700 * DT,
      altitude_m: 118,
    });
    expect(after.cleared).toHaveLength(1);
    expect(activeFaults(after.faults)).toHaveLength(0);
    faults = after.faults;

    // And it stays cleared even though the altitude condition is still true —
    // an abort that climbs back through 200 m must not re-arm it.
    const later = advanceFaults([dropout], faults, {
      tick: 900,
      time_s: 900 * DT,
      altitude_m: 199,
    });
    expect(later.armed).toHaveLength(0);
    expect(activeFaults(later.faults)).toHaveLength(0);
  });

  it("never mutates the list it was given", () => {
    const first = advanceFaults([dropout], [], { tick: 10, time_s: 0.08, altitude_m: 150 });
    const snapshot = [...first.faults];
    advanceFaults([dropout], first.faults, { tick: 700, time_s: 5.8, altitude_m: 100 });
    expect(first.faults).toEqual(snapshot);
  });

  it("keeps the order faults went wrong in", () => {
    const one = advanceFaults([lowLevel, dropout], [], {
      tick: 0,
      time_s: 0,
      altitude_m: 400,
    });
    const two = advanceFaults([lowLevel, dropout], one.faults, {
      tick: 50,
      time_s: 50 * DT,
      altitude_m: 180,
    });
    expect(two.faults.map((fault) => fault.spec.id)).toEqual(["low", "engine"]);
  });
});

describe("firstSurpriseTick", () => {
  it("ignores faults the descent started with", () => {
    const start = advanceFaults([lowLevel], [], { tick: 0, time_s: 0, altitude_m: 400 });
    expect(firstSurpriseTick(start.faults)).toBeNull();
  });

  it("is the earliest triggered fault", () => {
    const start = advanceFaults([lowLevel, dropout], [], {
      tick: 0,
      time_s: 0,
      altitude_m: 400,
    });
    const armed = advanceFaults([lowLevel, dropout], start.faults, {
      tick: 240,
      time_s: 2,
      altitude_m: 190,
    });
    expect(firstSurpriseTick(armed.faults)).toBe(240);
  });
});
