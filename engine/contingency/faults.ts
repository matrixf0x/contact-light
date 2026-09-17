/**
 * What a fault does to the commands the vehicle receives.
 *
 * Everything in here is a pure function of (active faults, pilot command,
 * latched values). No simulation state is written and no physics constant is
 * touched: the flight model still sees a perfectly ordinary `FlightInput`, and
 * that input is what gets journalled. A contingency run is therefore replayable
 * and hash-verifiable through exactly the same path as a healthy one — which is
 * the only reason faults can exist in a game with verified leaderboards at all.
 *
 * The approximations are named where they are made. The most significant one
 * is `thrust-offset`: the real failure is a thrust vector that no longer passes
 * through the centre of mass, and the flight model only accepts torque through
 * the attitude channel, so the disturbance is delivered as a full-authority
 * rotation command while the engine burns. The direction and the "you cannot
 * hold attitude and thrust at the same time" consequence are right; the
 * magnitude is the vehicle's own RCS torque rather than the offset moment.
 */
import { clamp, quantiseThrottle } from "../mission/util";
import type { FlightInput } from "../sim/flight";
import type { ArmedFault, CommandEffects, InstrumentFaults } from "./types";

/** No fault active. The identity element, and what a healthy vehicle gets. */
export const NO_EFFECTS: CommandEffects = {
  throttleCeiling: null,
  engineInhibited: false,
  throttleFrozen: false,
  forcedRotate: null,
  attitudeLost: false,
  thrustOffset: null,
  staleAltimeter: false,
  ratesLost: false,
};

/**
 * Values a fault has to remember across ticks.
 *
 * Latched rather than recomputed: a frozen throttle freezes at the setting the
 * pilot had when the valve stuck, and a stale altimeter repeats the last good
 * reading. Both are properties of the moment the fault armed, so they cannot
 * be derived from the current state.
 */
export interface FaultMemory {
  /** Throttle the lever was at when a `throttle-frozen` fault armed. */
  readonly latchedThrottle: number;
  /** Altitude the altimeter last read correctly, m. */
  readonly latchedAltitude_m: number;
}

/**
 * Fold the active faults into one set of effects.
 *
 * Deliberately order-independent: two faults on the same channel take the
 * more restrictive value, so the result does not depend on the order the
 * casebook happened to list them in. A `throttle-ceiling` of 0.5 next to one
 * of 0.3 leaves 0.3.
 */
export function effectsFor(active: readonly ArmedFault[]): CommandEffects {
  let throttleCeiling: number | null = null;
  let engineInhibited = false;
  let throttleFrozen = false;
  let forcedRotate: -1 | 1 | null = null;
  let attitudeLost = false;
  let thrustOffset: -1 | 1 | null = null;
  let staleAltimeter = false;
  let ratesLost = false;

  for (const fault of active) {
    const spec = fault.spec;
    switch (spec.kind) {
      case "throttle-ceiling": {
        // A ceiling with no figure would silently mean "no limit", which is
        // the one reading a broken engine must never get. Treat it as a dead
        // engine instead: the casebook is wrong, and failing loud is safer.
        const ceiling = clamp(spec.ceiling ?? 0, 0, 1);
        throttleCeiling = throttleCeiling === null ? ceiling : Math.min(throttleCeiling, ceiling);
        break;
      }
      case "engine-dropout":
        engineInhibited = true;
        break;
      case "throttle-frozen":
        throttleFrozen = true;
        break;
      case "attitude-jet-stuck":
        forcedRotate = spec.bias ?? 1;
        break;
      case "attitude-loss":
        attitudeLost = true;
        break;
      case "thrust-offset":
        thrustOffset = spec.bias ?? 1;
        break;
      case "altimeter-stale":
        staleAltimeter = true;
        break;
      case "rate-blackout":
        ratesLost = true;
        break;
      case "program-alarm":
        // Nothing. The alarm is real, the failure is not, and learning to tell
        // the difference under time pressure is the case.
        break;
    }
  }

  return {
    throttleCeiling,
    engineInhibited,
    throttleFrozen,
    forcedRotate,
    attitudeLost,
    thrustOffset,
    staleAltimeter,
    ratesLost,
  };
}

/**
 * Turn the pilot's command into the one the vehicle will actually execute.
 *
 * The result is quantised, because it is what goes in the journal: an
 * unquantised throttle would be re-quantised by the simulation and the stored
 * journal would then replay to a different flight than the one that was flown.
 */
export function applyEffects(
  pilot: FlightInput,
  effects: CommandEffects,
  memory: FaultMemory
): FlightInput {
  let throttle = effects.throttleFrozen ? memory.latchedThrottle : pilot.throttle;

  if (effects.throttleCeiling !== null) {
    throttle = Math.min(throttle, effects.throttleCeiling);
  }
  if (effects.engineInhibited) throttle = 0;
  throttle = quantiseThrottle(throttle);

  let rotate: -1 | 0 | 1 = pilot.rotate;
  if (effects.attitudeLost) {
    rotate = 0;
  } else if (effects.forcedRotate !== null) {
    rotate = effects.forcedRotate;
  } else if (effects.thrustOffset !== null && throttle > 0) {
    // Off-axis thrust only disturbs while the engine is producing it, so the
    // pilot can trade attitude for altitude — cut the engine, take the
    // attitude channel back, then burn again. That trade is the whole case.
    rotate = effects.thrustOffset;
  }

  return { throttle, rotate };
}

/** What the panel is allowed to display, given the active faults. */
export function instrumentFaultsFor(
  effects: CommandEffects,
  memory: FaultMemory
): InstrumentFaults {
  return {
    staleAltitude_m: effects.staleAltimeter ? memory.latchedAltitude_m : null,
    ratesLost: effects.ratesLost,
  };
}

/**
 * True when a fault changes what the vehicle does rather than what it shows.
 *
 * The report separates the two, because a pilot who lands through three
 * nuisance alarms has done something different from one who landed with a
 * dead thruster, and lumping them together flatters the first.
 */
export function isCommandFault(kind: ArmedFault["spec"]["kind"]): boolean {
  return (
    kind !== "altimeter-stale" && kind !== "rate-blackout" && kind !== "program-alarm"
  );
}
