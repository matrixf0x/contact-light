/**
 * Solved missions, cached.
 *
 * "Solving" a mission used to mean flying it with a simulated autopilot: the
 * full 120 Hz guidance law, several times over if the first descent margin
 * arrived too hot. That solver (`engine/autopilot/`) was removed 2026-10-15 —
 * see `engine/expedition/par.ts`. Par is now a closed-form number, so the
 * cache below exists for simplicity (one object per mission, not recomputed
 * on every keypress) rather than for performance.
 */
import {
  certifyExpedition,
  certifyPairing,
  decodeExpeditionId,
  isCertificationCached,
  type MissionCertificate,
} from "@engine/expedition";
import type { MissionPar } from "@engine/mission/rating";
import { getMission, type Mission } from "./missions";

const solutions = new Map<string, MissionCertificate>();

/** Solve a mission, or return the answer from earlier in the session. */
export function getSolution(mission: Mission): MissionCertificate {
  const cached = solutions.get(mission.id);
  if (cached) return cached;

  // An expedition's solution *is* its certificate — see certification.ts. The
  // six authored missions and the eight contingency cases certify straight
  // off their body and vehicle instead.
  const ref = decodeExpeditionId(mission.id);
  const solution = ref ? certifyExpedition(ref) : certifyPairing(mission.body, mission.vehicle);
  solutions.set(mission.id, solution);
  return solution;
}

/** Same, by id — for screens that only carry the id across a scene boundary. */
export function getSolutionById(missionId: string): MissionCertificate {
  return getSolution(getMission(missionId));
}

/** The solution reduced to what `rateRun` needs. */
export function parFor(mission: Mission): MissionPar {
  const solution = getSolution(mission);
  return {
    propellantRemaining_kg: solution.parPropellantRemaining_kg,
    time_s: solution.parTime_s,
    feasible: solution.feasible,
  };
}

/**
 * True once this mission has been solved and a briefing can draw instantly.
 *
 * An expedition counts as solved the moment its certificate exists, even
 * though this module has not been asked for it yet — the outfit screen
 * certifies before it hands over, so the briefing that follows should not
 * print "computing optimal descent" over an answer it already has.
 */
export function isSolved(mission: Mission): boolean {
  if (solutions.has(mission.id)) return true;
  const ref = decodeExpeditionId(mission.id);
  return ref !== null && isCertificationCached(ref);
}
