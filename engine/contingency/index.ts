/**
 * Contingencies — descents with something broken on the vehicle.
 *
 * The one import a shell needs. Like the rest of `engine/`, nothing in here
 * knows about Phaser, Skia or the DOM, and nothing in here can reach the
 * flight model: a fault changes the commands the simulation receives and the
 * numbers the instruments show, never the physics itself.
 */
export * from "./types";
export {
  ABORT_HORIZON_S,
  abortAchieved,
  abortCapability,
  abortDeltaVRequired,
  secondsOfAbortMargin,
  type AbortState,
} from "./abort";
export {
  FRESH_SECONDS,
  annunciatorState,
  severityRank,
  shouldRingAlarm,
} from "./annunciator";
export {
  activeFaults,
  advanceFaults,
  durationTicks,
  firstSurpriseTick,
  isActive,
  triggerMet,
  type ArmingStep,
  type TriggerState,
} from "./arming";
export {
  assessContingency,
  faultLog,
  outcomeRank,
  type RunTermination,
} from "./assessment";
export { CASES, caseVehicle, commandFaultCount, getCase, hasCase } from "./casebook";
export {
  NO_EFFECTS,
  applyEffects,
  effectsFor,
  instrumentFaultsFor,
  isCommandFault,
  type FaultMemory,
} from "./faults";
export {
  CONTINGENCY_PREFIX,
  decodeContingencyId,
  encodeContingencyId,
  isContingencyId,
} from "./identity";
export { configForPlan, planContingency, type ContingencyPlan } from "./plan";
export { ContingencyRun, abortStateOf } from "./runtime";
