/**
 * Certification — the solver's verdict on a derived descent.
 *
 * `suitability.ts` answers in microseconds and is right about physics. It is
 * not, and cannot be, right about *flyability*: whether the guidance law can
 * actually bring this vehicle down on this ground. Nine of the ninety-odd
 * pairings the algebra passes are ones the solver cannot land, and every one
 * of them is the Falcon 9 first stage on a low-gravity body — a twenty-three
 * metre stick whose footprint tolerates five degrees of tilt, on a world where
 * its engine at idle produces thirty times its own weight. Nothing short of
 * flying it finds that.
 *
 * So the solver is the gate of record, exactly as PLAN.md §8 requires of
 * authored missions: no expedition is offered as the daily until the autopilot
 * has landed it. The certificate is cached because `solveDescent` is a pure
 * function of the config and the config is a pure function of the reference —
 * the same expedition certifies the same way this session and every session.
 */
import { solveDescent } from "../autopilot/solver";
import type { MissionSolution } from "../autopilot/types";
import { DEFAULT_FLIGHT_SEED, type FlightConfig } from "../sim/flight";
import { encodeExpeditionId } from "./identity";
import { planExpedition } from "./planner";
import type { ExpeditionPlan, ExpeditionRef } from "./types";

/**
 * The flight configuration for a plan.
 *
 * One function builds it, because the certifier, the live flight, par and the
 * replay verifier must all use byte-identical configs or the tick hashes
 * diverge and every stored run on the expedition reads as tampered.
 */
export function configForPlan(plan: ExpeditionPlan, seed = DEFAULT_FLIGHT_SEED): FlightConfig {
  return {
    body: plan.body,
    vehicle: plan.vehicle,
    terrain: plan.terrain,
    startAltitude_m: plan.startAltitude_m,
    startDownrange_m: plan.startDownrange_m,
    startVelocityX_ms: plan.startVelocityX_ms,
    startVelocityY_ms: plan.startVelocityY_ms,
    startAngle_rad: 0,
    targetX_m: plan.targetX_m,
    seed,
  };
}

/** Certificates, keyed by expedition id. Deterministic, so never stale. */
const certificates = new Map<string, MissionSolution>();

/**
 * Fly the expedition with the autopilot and report what it managed.
 *
 * Costs a full simulated descent — tens of milliseconds, several times over
 * when the solver's retry ladder runs. Call it off the render path.
 */
export function certifyExpedition(ref: ExpeditionRef): MissionSolution {
  const id = encodeExpeditionId(ref);
  const cached = certificates.get(id);
  if (cached) return cached;

  const solution = solveDescent(configForPlan(planExpedition(ref)));
  certificates.set(id, solution);
  return solution;
}

/** True once the autopilot has landed this expedition without wrecking it. */
export function isExpeditionCertified(ref: ExpeditionRef): boolean {
  return certifyExpedition(ref).feasible;
}

/** True when this expedition has already been certified and costs nothing to read. */
export function isCertificationCached(ref: ExpeditionRef): boolean {
  return certificates.has(encodeExpeditionId(ref));
}
