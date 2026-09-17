/**
 * When a fault fires.
 *
 * Triggers are read from the simulation state — mission time and altitude
 * above the site — and nothing else. There is no random draw anywhere in this
 * module, on purpose: a contingency that fired at a different altitude for
 * each pilot would be unrankable, unshareable and impossible to argue about,
 * and arguing about where the alarm came in is half of why anyone reads an
 * accident report.
 *
 * Arming is monotone. A fault arms once, runs for its duration, clears, and
 * never comes back — so a pilot who has paid for a failure keeps the channel
 * they bought back.
 */
import { DT } from "../sim/flight";
import type { ArmedFault, FaultSpec } from "./types";

/** The three fields a trigger can see. Deliberately not the whole state. */
export interface TriggerState {
  readonly tick: number;
  readonly time_s: number;
  readonly altitude_m: number;
}

/** True when this spec's trigger condition is met by this state. */
export function triggerMet(spec: FaultSpec, state: TriggerState): boolean {
  const trigger = spec.trigger;
  switch (trigger.kind) {
    case "start":
      return true;
    case "altitude":
      return state.altitude_m <= trigger.below_m;
    case "time":
      return state.time_s >= trigger.at_s;
  }
}

/** Ticks a fault runs for, or null when it never clears. */
export function durationTicks(spec: FaultSpec): number | null {
  const seconds = spec.clearsAfter_s;
  if (seconds === undefined) return null;
  // Round rather than floor: a 1.5 s dropout at 120 Hz is 180 ticks exactly,
  // and flooring a value that lands a hair under an integer after the divide
  // would quietly hand the pilot a tick of engine back.
  return Math.max(1, Math.round(seconds / DT));
}

/** True when this fault is still doing something on this tick. */
export function isActive(fault: ArmedFault): boolean {
  return fault.clearedTick === null;
}

export interface ArmingStep {
  /** The full fault list after this tick: armed, still active, and cleared. */
  readonly faults: readonly ArmedFault[];
  /** Faults that armed on this tick. Drives the master alarm. */
  readonly armed: readonly ArmedFault[];
  /** Faults that cleared on this tick. */
  readonly cleared: readonly ArmedFault[];
}

/**
 * Advance the fault set by one tick.
 *
 * Returns a new list rather than mutating the one it was given: the runtime
 * keeps the previous tick's list for the report, and a mutated array would
 * rewrite history every tick.
 */
export function advanceFaults(
  specs: readonly FaultSpec[],
  previous: readonly ArmedFault[],
  state: TriggerState
): ArmingStep {
  const byId = new Map(previous.map((fault) => [fault.spec.id, fault]));
  const faults: ArmedFault[] = [];
  const armed: ArmedFault[] = [];
  const cleared: ArmedFault[] = [];

  // Carry every already-known fault forward, clearing the ones whose time is
  // up. Iterating the previous list rather than the specs keeps the report's
  // ordering stable at "the order they went wrong in".
  for (const fault of previous) {
    if (fault.clearedTick !== null) {
      faults.push(fault);
      continue;
    }
    const duration = durationTicks(fault.spec);
    if (duration !== null && state.tick - fault.armedTick >= duration) {
      const done: ArmedFault = { ...fault, clearedTick: state.tick };
      faults.push(done);
      cleared.push(done);
      continue;
    }
    faults.push(fault);
  }

  for (const spec of specs) {
    if (byId.has(spec.id)) continue;
    if (!triggerMet(spec, state)) continue;
    const fault: ArmedFault = {
      spec,
      armedTick: state.tick,
      armedTime_s: state.time_s,
      armedAltitude_m: state.altitude_m,
      clearedTick: null,
    };
    faults.push(fault);
    armed.push(fault);
  }

  return { faults, armed, cleared };
}

/** The faults currently doing something. */
export function activeFaults(faults: readonly ArmedFault[]): ArmedFault[] {
  return faults.filter(isActive);
}

/**
 * Tick the first fault of the case armed on, or null.
 *
 * The report measures the pilot's reaction from here. Faults that arm at the
 * start are excluded: a low-level warning that was lit before the descent
 * began is a briefing item, not a surprise, and counting a reaction to it
 * would make every such case read as an instant response.
 */
export function firstSurpriseTick(faults: readonly ArmedFault[]): number | null {
  let earliest: number | null = null;
  for (const fault of faults) {
    if (fault.spec.trigger.kind === "start") continue;
    if (earliest === null || fault.armedTick < earliest) earliest = fault.armedTick;
  }
  return earliest;
}
