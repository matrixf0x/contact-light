/**
 * The layer between the pilot and the simulation.
 *
 * One instance per contingency flight. The shell calls `command` once per
 * simulation tick with what the pilot asked for and the state the simulation
 * is about to advance from; it gets back the command the vehicle will actually
 * execute, and that is the command it journals. Everything else the screen
 * needs — the annunciator panel, the lying instruments, the abort readout — is
 * read off the same object, so the panel can never disagree with the flight.
 *
 * The class is deliberately not a subclass or a wrapper of `Flight`. Faults
 * must not be able to reach the physics: if this module could touch the
 * simulation, a contingency run would stop being verifiable by the same
 * replay path as every other run, and the leaderboard would have two classes
 * of evidence in it.
 */
import { quantiseThrottle } from "../mission/util";
import { DT, type FlightInput, type FlightState } from "../sim/flight";
import type { Vehicle } from "../sim/vehicles";
import { abortAchieved, abortCapability, type AbortState } from "./abort";
import { activeFaults, advanceFaults, firstSurpriseTick } from "./arming";
import { annunciatorState, shouldRingAlarm } from "./annunciator";
import {
  applyEffects,
  effectsFor,
  instrumentFaultsFor,
  NO_EFFECTS,
  type FaultMemory,
} from "./faults";
import { assessContingency } from "./assessment";
import type {
  AbortCapability,
  AnnunciatorState,
  ArmedFault,
  CommandEffects,
  ContingencyCase,
  ContingencyResult,
  InstrumentFaults,
} from "./types";

export class ContingencyRun {
  private readonly entry: ContingencyCase;
  private readonly vehicle: Vehicle;

  private faults: readonly ArmedFault[] = [];
  private effects: CommandEffects = NO_EFFECTS;
  private memory: FaultMemory = { latchedThrottle: 0, latchedAltitude_m: 0 };

  private masterAlarm = false;
  private abortDeclaredTick: number | null = null;
  private abortAchievedTick: number | null = null;

  /** The pilot's command on the tick the first surprise armed. */
  private commandAtSurprise: FlightInput | null = null;
  private reactionTick: number | null = null;

  private capability: AbortCapability | null = null;
  private lastTick = 0;

  constructor(entry: ContingencyCase, vehicle: Vehicle) {
    this.entry = entry;
    this.vehicle = vehicle;
  }

  /**
   * Turn one tick of pilot intent into the command the vehicle executes.
   *
   * Order matters and is load-bearing:
   *
   *  1. latch the values a fault would freeze, *while they are still healthy*
   *  2. arm and clear faults against this tick's state
   *  3. recompute the effects from the active set
   *  4. transform the command
   *
   * Doing (1) after (2) would freeze the throttle at the value the fault
   * itself produced, which is zero for a dropout — the frozen lever would
   * latch shut instead of latching where the pilot left it.
   */
  command(pilot: FlightInput, state: FlightState): FlightInput {
    this.lastTick = state.tick;

    if (!this.effects.throttleFrozen) {
      this.memory = {
        ...this.memory,
        latchedThrottle: quantiseThrottle(pilot.throttle),
      };
    }
    if (!this.effects.staleAltimeter) {
      this.memory = { ...this.memory, latchedAltitude_m: state.altitude_m };
    }

    const step = advanceFaults(this.entry.faults, this.faults, {
      tick: state.tick,
      time_s: state.time_s,
      altitude_m: state.altitude_m,
    });
    this.faults = step.faults;
    if (shouldRingAlarm(step.armed)) this.masterAlarm = true;

    this.effects = effectsFor(activeFaults(this.faults));

    this.trackReaction(pilot, state.tick);
    this.capability = abortCapability(abortStateOf(state), this.vehicle, this.entry.abort);

    if (
      this.abortDeclaredTick !== null &&
      this.abortAchievedTick === null &&
      abortAchieved(abortStateOf(state), this.entry.abort)
    ) {
      this.abortAchievedTick = state.tick;
    }

    return applyEffects(pilot, this.effects, this.memory);
  }

  /**
   * How long the pilot took to do something different.
   *
   * Measured against the command held on the tick the first unexpected fault
   * armed, not against "any input at all": a pilot holding a steady throttle
   * through the alarm has not reacted, and counting the held command as a
   * response would report every flight as reacting instantly.
   */
  private trackReaction(pilot: FlightInput, tick: number): void {
    const surprise = firstSurpriseTick(this.faults);
    if (surprise === null) return;

    if (this.commandAtSurprise === null) {
      this.commandAtSurprise = pilot;
      return;
    }
    if (this.reactionTick !== null) return;

    const base = this.commandAtSurprise;
    if (pilot.throttle !== base.throttle || pilot.rotate !== base.rotate) {
      this.reactionTick = tick;
    }
  }

  /**
   * Commit to the abort.
   *
   * Accepted even when the gate has already shut, because that is a decision
   * a pilot is allowed to make and watching it fail is the lesson. It is
   * refused only once the abort has already succeeded, so the declaration
   * time in the report stays the moment the call was made.
   */
  declareAbort(state: FlightState): boolean {
    if (this.abortAchievedTick !== null) return false;
    if (this.abortDeclaredTick !== null) return false;
    this.abortDeclaredTick = state.tick;
    return true;
  }

  /** Silence the master alarm. Does nothing to the fault itself. */
  acknowledgeAlarm(): void {
    this.masterAlarm = false;
  }

  annunciator(): AnnunciatorState {
    return annunciatorState(this.faults, this.lastTick, this.masterAlarm);
  }

  instruments(): InstrumentFaults {
    return instrumentFaultsFor(this.effects, this.memory);
  }

  /** The latest abort picture, or null before the first tick. */
  abortStatus(): AbortCapability | null {
    return this.capability;
  }

  abortDeclared(): boolean {
    return this.abortDeclaredTick !== null;
  }

  /** True once the abort has been achieved and the flight should stop. */
  isComplete(): boolean {
    return this.abortAchievedTick !== null;
  }

  armedFaults(): readonly ArmedFault[] {
    return this.faults;
  }

  /** Everything the report needs, from the final simulation state. */
  result(state: FlightState): ContingencyResult {
    const surprise = firstSurpriseTick(this.faults);
    const reaction =
      this.reactionTick !== null && surprise !== null
        ? (this.reactionTick - surprise) * DT
        : null;

    return assessContingency(this.entry, this.faults, {
      status: state.status,
      grade: state.landing ? state.landing.grade : "none",
      time_s: state.time_s,
      altitude_m: state.altitude_m,
      propellantRemaining_kg: state.propellant_kg,
      abortDeclaredTime_s:
        this.abortDeclaredTick === null ? null : this.abortDeclaredTick * DT,
      abortAchieved: this.abortAchievedTick !== null,
      reactionTime_s: reaction,
    });
  }
}

/** The part of a flight state the abort computation reads. */
export function abortStateOf(state: FlightState): AbortState {
  return {
    altitude_m: state.altitude_m,
    verticalSpeed_ms: state.velocityY_ms,
    mass_kg: state.mass_kg,
    propellant_kg: state.propellant_kg,
    gravity_ms2: state.gravity_ms2,
  };
}
