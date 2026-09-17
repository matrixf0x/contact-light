/**
 * Solved missions, cached.
 *
 * Solving a mission means flying it: the solver runs the full 120 Hz
 * simulation, several times over if the first descent margin arrives too hot.
 * That is tens of milliseconds, which is nothing once but everything if the
 * briefing screen did it on every keypress. So each mission is solved at most
 * once per session and the answer is kept.
 *
 * The cache is safe to keep because `solveDescent` is deterministic: the same
 * config always produces the same par, this session and every session.
 */
import { solveDescent } from "@engine/autopilot/solver";
import type { MissionSolution } from "@engine/autopilot/types";
import type { MissionPar } from "@engine/mission/rating";
import { sampleTelemetry } from "@engine/replay/telemetry";
import type { TelemetrySeries } from "@engine/replay/types";
import { flightConfigFor } from "./flightConfig";
import { getMission, type Mission } from "./missions";

const solutions = new Map<string, MissionSolution>();
const ghosts = new Map<string, TelemetrySeries>();

/** Solve a mission, or return the answer from earlier in the session. */
export function getSolution(mission: Mission): MissionSolution {
  const cached = solutions.get(mission.id);
  if (cached) return cached;

  const solution = solveDescent(flightConfigFor(mission));
  solutions.set(mission.id, solution);
  return solution;
}

/** Same, by id — for screens that only carry the id across a scene boundary. */
export function getSolutionById(missionId: string): MissionSolution {
  return getSolution(getMission(missionId));
}

/**
 * The solver's own descent, sampled for the debrief's ghost trace.
 *
 * Separate from the solution because most screens only want the numbers, and
 * sampling a flight costs another full simulation.
 */
export function getGhostSeries(mission: Mission): TelemetrySeries {
  const cached = ghosts.get(mission.id);
  if (cached) return cached;

  const series = sampleTelemetry(flightConfigFor(mission), getSolution(mission).journal);
  ghosts.set(mission.id, series);
  return series;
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

/** True once this mission has been solved and a briefing can draw instantly. */
export function isSolved(mission: Mission): boolean {
  return solutions.has(mission.id);
}
