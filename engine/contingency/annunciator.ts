/**
 * The caution and warning panel.
 *
 * A spacecraft does not tell you what went wrong, it lights a lamp and rings a
 * tone, and you work out the rest while still flying. This module turns the
 * armed fault set into that panel: one lamp per fault, a severity, and a
 * latched master alarm that stays on until the pilot acknowledges it.
 *
 * The master alarm is latched rather than momentary because that is the
 * behaviour that changes how the descent feels. An alarm you can silence is a
 * decision — hands off the controls for a moment to acknowledge, or fly on
 * with the tone — and Apollo crews made that exact trade under the 1202s.
 */
import { DT } from "../sim/flight";
import { activeFaults, durationTicks } from "./arming";
import type {
  AnnunciatorLight,
  AnnunciatorState,
  ArmedFault,
  FaultSeverity,
} from "./types";

/** How long a new lamp counts as fresh, s. Drives the flash in the renderer. */
export const FRESH_SECONDS = 2.5;

const SEVERITY_RANK: Readonly<Record<FaultSeverity, number>> = {
  advisory: 0,
  caution: 1,
  warning: 2,
};

/** Higher is louder. Used to order lamps and to pick the panel's colour. */
export function severityRank(severity: FaultSeverity): number {
  return SEVERITY_RANK[severity];
}

/**
 * Build the panel for this tick.
 *
 * Only active faults are lit — a cleared fault leaves the panel, because a
 * lamp that stays on after the problem has gone trains the pilot to ignore
 * lamps. The report keeps the full history instead.
 *
 * Lamps are ordered loudest-first and then oldest-first, so a warning never
 * hides below an advisory and the order does not shuffle as ages tick over.
 */
export function annunciatorState(
  faults: readonly ArmedFault[],
  tick: number,
  masterAlarm: boolean
): AnnunciatorState {
  const lights: AnnunciatorLight[] = activeFaults(faults)
    .map((fault) => toLight(fault, tick))
    .sort((a, b) => {
      const bySeverity = severityRank(b.severity) - severityRank(a.severity);
      return bySeverity !== 0 ? bySeverity : b.age_s - a.age_s;
    });

  let worst: FaultSeverity | null = null;
  for (const light of lights) {
    if (worst === null || severityRank(light.severity) > severityRank(worst)) {
      worst = light.severity;
    }
  }

  return { lights, masterAlarm, worstSeverity: worst };
}

function toLight(fault: ArmedFault, tick: number): AnnunciatorLight {
  const ageTicks = Math.max(0, tick - fault.armedTick);
  const duration = durationTicks(fault.spec);
  return {
    id: fault.spec.id,
    label: fault.spec.label,
    severity: fault.spec.severity,
    age_s: ageTicks * DT,
    clearsIn_s: duration === null ? null : Math.max(0, (duration - ageTicks) * DT),
    fresh: ageTicks * DT < FRESH_SECONDS,
  };
}

/**
 * True when anything armed on this tick should ring the master alarm.
 *
 * Advisories do not. A low-level propellant lamp that was already lit at
 * lift-off is information, not an emergency, and ringing for it would spend
 * the alarm's meaning before the descent had started.
 */
export function shouldRingAlarm(armed: readonly ArmedFault[]): boolean {
  return armed.some((fault) => fault.spec.severity !== "advisory");
}
