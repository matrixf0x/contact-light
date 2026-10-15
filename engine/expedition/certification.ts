/**
 * Certification — the analytic verdict on a derived descent, cached.
 *
 * This used to fly a simulated guidance law (`engine/autopilot/`, removed
 * 2026-10-15 — see `par.ts`) to catch the handful of pairings where the
 * algebra says "enough thrust and delta-v" but the vehicle cannot actually be
 * flown down. That extra check went with the solver it needed. Certification
 * is now `certifyPairing`'s closed-form verdict, which is deliberately a
 * superset of what the roster's `assessSuitability` recommends — see
 * `par.ts` for why those two are not the same question.
 *
 * The function stays named `certifyExpedition` and the certificate stays
 * cached so every caller — the daily, the outfit screen, the briefing — keeps
 * working unchanged. It is cheap enough now that the cache exists for
 * simplicity rather than performance: a map lookup is still less to reason
 * about at each call site than "is this the first time anyone asked".
 */
import { certifyPairing, type MissionCertificate } from "./par";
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
const certificates = new Map<string, MissionCertificate>();

/** Certify the expedition's body/vehicle pairing and report its par. */
export function certifyExpedition(ref: ExpeditionRef): MissionCertificate {
  const id = encodeExpeditionId(ref);
  const cached = certificates.get(id);
  if (cached) return cached;

  const plan = planExpedition(ref);
  const solution = certifyPairing(plan.body, plan.vehicle);
  certificates.set(id, solution);
  return solution;
}

/** True once this expedition has certified as landable. */
export function isExpeditionCertified(ref: ExpeditionRef): boolean {
  return certifyExpedition(ref).feasible;
}

/** True when this expedition has already been certified and costs nothing to read. */
export function isCertificationCached(ref: ExpeditionRef): boolean {
  return certificates.has(encodeExpeditionId(ref));
}
