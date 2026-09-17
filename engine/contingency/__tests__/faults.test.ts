/**
 * The command channel under fault.
 *
 * The property that matters most here is the one the whole design rests on:
 * whatever a fault does, the thing handed to the simulation is still a plain,
 * quantised `FlightInput`. If that ever stopped being true, a contingency run
 * would journal a command the replay could not reproduce and every stored run
 * on the case would read as tampered.
 */
import { quantiseThrottle } from "../../mission/util";
import { applyEffects, effectsFor, instrumentFaultsFor, isCommandFault, NO_EFFECTS } from "../faults";
import type { ArmedFault, FaultSpec } from "../types";

function armed(spec: FaultSpec): ArmedFault {
  return { spec, armedTick: 0, armedTime_s: 0, armedAltitude_m: 100, clearedTick: null };
}

function spec(partial: Partial<FaultSpec> & Pick<FaultSpec, "kind">): FaultSpec {
  return {
    id: partial.id ?? partial.kind,
    kind: partial.kind,
    label: partial.label ?? "TEST",
    detail: partial.detail ?? "test fault",
    severity: partial.severity ?? "warning",
    trigger: partial.trigger ?? { kind: "start" },
    ...(partial.ceiling === undefined ? {} : { ceiling: partial.ceiling }),
    ...(partial.bias === undefined ? {} : { bias: partial.bias }),
    ...(partial.clearsAfter_s === undefined ? {} : { clearsAfter_s: partial.clearsAfter_s }),
  };
}

const memory = { latchedThrottle: 0.5, latchedAltitude_m: 120 };

describe("effectsFor", () => {
  it("is the identity when nothing is active", () => {
    expect(effectsFor([])).toEqual(NO_EFFECTS);
  });

  it("takes the lowest ceiling when two engine faults overlap", () => {
    const effects = effectsFor([
      armed(spec({ kind: "throttle-ceiling", id: "a", ceiling: 0.5 })),
      armed(spec({ kind: "throttle-ceiling", id: "b", ceiling: 0.3 })),
    ]);
    expect(effects.throttleCeiling).toBeCloseTo(0.3);
  });

  it("does not depend on the order the faults are listed in", () => {
    const a = armed(spec({ kind: "throttle-ceiling", id: "a", ceiling: 0.5 }));
    const b = armed(spec({ kind: "throttle-ceiling", id: "b", ceiling: 0.3 }));
    expect(effectsFor([a, b])).toEqual(effectsFor([b, a]));
  });

  it("treats a ceiling fault with no figure as a dead engine, not as no limit", () => {
    // Reading a missing ceiling as "unlimited" is the one failure mode a
    // broken engine must never have.
    expect(effectsFor([armed(spec({ kind: "throttle-ceiling" }))]).throttleCeiling).toBe(0);
  });

  it("leaves every channel alone for a program alarm", () => {
    expect(effectsFor([armed(spec({ kind: "program-alarm", severity: "caution" }))])).toEqual(
      NO_EFFECTS
    );
  });
});

describe("applyEffects", () => {
  it("passes a healthy command through untouched", () => {
    const input = { throttle: 0.375, rotate: -1 as const };
    expect(applyEffects(input, NO_EFFECTS, memory)).toEqual(input);
  });

  it("clamps the throttle to the ceiling", () => {
    const effects = effectsFor([armed(spec({ kind: "throttle-ceiling", ceiling: 0.4 }))]);
    expect(applyEffects({ throttle: 1, rotate: 0 }, effects, memory).throttle).toBeCloseTo(0.40625);
  });

  it("commands the engine off on a dropout whatever the lever says", () => {
    const effects = effectsFor([armed(spec({ kind: "engine-dropout" }))]);
    expect(applyEffects({ throttle: 1, rotate: 0 }, effects, memory).throttle).toBe(0);
  });

  it("holds a frozen throttle at the latched value", () => {
    const effects = effectsFor([armed(spec({ kind: "throttle-frozen" }))]);
    expect(applyEffects({ throttle: 0, rotate: 0 }, effects, memory).throttle).toBe(0.5);
    expect(applyEffects({ throttle: 1, rotate: 0 }, effects, memory).throttle).toBe(0.5);
  });

  it("forces rotation for a stuck jet regardless of the pilot", () => {
    const effects = effectsFor([armed(spec({ kind: "attitude-jet-stuck", bias: -1 }))]);
    expect(applyEffects({ throttle: 0.2, rotate: 1 }, effects, memory).rotate).toBe(-1);
  });

  it("kills the rotation channel on an attitude loss", () => {
    const effects = effectsFor([armed(spec({ kind: "attitude-loss" }))]);
    expect(applyEffects({ throttle: 0.2, rotate: 1 }, effects, memory).rotate).toBe(0);
  });

  it("only disturbs attitude while an offset engine is firing", () => {
    const effects = effectsFor([armed(spec({ kind: "thrust-offset", bias: 1 }))]);
    // The trade the case is built on: cut the engine and the pilot gets the
    // attitude channel back.
    expect(applyEffects({ throttle: 0.4, rotate: -1 }, effects, memory).rotate).toBe(1);
    expect(applyEffects({ throttle: 0, rotate: -1 }, effects, memory).rotate).toBe(-1);
  });

  it("lets a dead attitude channel win over a stuck jet", () => {
    const effects = effectsFor([
      armed(spec({ kind: "attitude-jet-stuck", id: "jet", bias: 1 })),
      armed(spec({ kind: "attitude-loss", id: "dead" })),
    ]);
    expect(applyEffects({ throttle: 0.5, rotate: -1 }, effects, memory).rotate).toBe(0);
  });

  it("always produces a journal-representable command", () => {
    const effects = effectsFor([armed(spec({ kind: "throttle-ceiling", ceiling: 0.3141592 }))]);
    for (const throttle of [0, 0.017, 0.31, 0.5, 0.9999, 1]) {
      const out = applyEffects({ throttle, rotate: 0 }, effects, memory);
      expect(out.throttle).toBe(quantiseThrottle(out.throttle));
    }
  });
});

describe("instrumentFaultsFor", () => {
  it("shows the latched altitude only while the altimeter is stale", () => {
    expect(instrumentFaultsFor(NO_EFFECTS, memory).staleAltitude_m).toBeNull();
    const stale = effectsFor([armed(spec({ kind: "altimeter-stale" }))]);
    expect(instrumentFaultsFor(stale, memory).staleAltitude_m).toBe(120);
  });

  it("reports lost rates", () => {
    const blackout = effectsFor([armed(spec({ kind: "rate-blackout" }))]);
    expect(instrumentFaultsFor(blackout, memory).ratesLost).toBe(true);
  });
});

describe("isCommandFault", () => {
  it("separates what the vehicle does from what the pilot can see", () => {
    expect(isCommandFault("engine-dropout")).toBe(true);
    expect(isCommandFault("thrust-offset")).toBe(true);
    expect(isCommandFault("altimeter-stale")).toBe(false);
    expect(isCommandFault("rate-blackout")).toBe(false);
    expect(isCommandFault("program-alarm")).toBe(false);
  });
});
