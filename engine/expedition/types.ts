/**
 * Types for expeditions — a flyable descent on any body in the catalogue.
 *
 * The six authored missions pair a body, a vehicle and a start state by hand.
 * An expedition derives all three from the body's measured numbers and the
 * vehicle's published performance, so every one of the catalogue's worlds
 * becomes reachable without anyone authoring a start state for it.
 *
 * Nothing here is a tuning knob dressed up as data. The descent geometry comes
 * out of the rocket equation and constant-acceleration kinematics applied to
 * real constants, and where a pairing is not flyable the reason is a physical
 * statement about the vehicle and the world — not a difficulty gate.
 */
import type { CelestialBody } from "../bodies/types";
import type { TerrainProfile } from "../terrain/profile";
import type { Vehicle } from "../sim/vehicles";

/**
 * The three things that identify an expedition.
 *
 * This is all that is stored: the terrain, the pad and the start state are
 * rebuilt from it deterministically, which is what lets a flight-log record
 * from last week still be replayed today (see `identity.ts`).
 */
export interface ExpeditionRef {
  readonly bodyId: string;
  readonly vehicleId: string;
  /** Unsigned 32-bit terrain seed. Re-rolling it moves the landing site. */
  readonly seed: number;
  /**
   * Non-propellant payload the vehicle carries down, kg. Optional and
   * defaulted to zero everywhere it is read, so every expedition that never
   * mentions cargo keeps flying exactly as it did before this field existed.
   * Folded into the vehicle's dry mass by `sim/vehicles.ts#withCargo` —
   * see `planner.ts` — so it changes the descent, the suitability verdict
   * and the par figure through the same mass term everything else already
   * reads, rather than needing its own formula anywhere.
   */
  readonly cargoMass_kg?: number;
}

/**
 * The closed-form descent this pairing implies.
 *
 * Derived once and shared by the suitability verdict and the planner, because
 * a verdict computed from different numbers than the descent it is judging is
 * worse than no verdict at all.
 */
export interface DescentProfile {
  /** Net upward acceleration at full thrust and full tank, m/s². Positive. */
  readonly netDeceleration_ms2: number;
  readonly thrustToWeight: number;
  /** Vertical speed the descent is designed to start at, m/s (magnitude). */
  readonly entrySpeed_ms: number;
  /** Vertical speed when the braking burn must begin, m/s (magnitude). */
  readonly ignitionSpeed_ms: number;
  /** Unpowered fall before ignition, s. */
  readonly coastTime_s: number;
  /** Full-thrust braking burn, s. */
  readonly burnTime_s: number;
  readonly descentTime_s: number;
  /** Altitude the descent starts from, above the landing site, m. */
  readonly startAltitude_m: number;
  /** Altitude the braking burn must begin at, m. */
  readonly ignitionAltitude_m: number;
  /** Ideal delta-v the descent needs, m/s — braking, translation and slack. */
  readonly deltaVRequired_ms: number;
  /** Ideal delta-v a full tank provides, m/s. */
  readonly deltaVBudget_ms: number;
  /** Horizontal offset from the pad at the start, m. */
  readonly crossrange_m: number;
}

/**
 * Whether a vehicle can fly a descent on a body at all.
 *
 * Three states rather than two: "hazardous" is the interesting one, and it is
 * where most of the real spacecraft/world pairings land. A Falcon 9 stage on
 * Enceladus is not impossible, it is simply unable to hover — which is a thing
 * the player needs told before they hold the throttle down.
 */
export type SuitabilityVerdict = "viable" | "hazardous" | "impossible";

export interface VehicleSuitability {
  readonly bodyId: string;
  readonly vehicleId: string;
  readonly verdict: SuitabilityVerdict;
  /** One line, already phrased for a screen. */
  readonly headline: string;
  /** Everything else worth knowing, longest-standing constraint first. */
  readonly notes: readonly string[];
  /** Fraction of maximum thrust needed to hover on a full tank. */
  readonly hoverThrottle: number;
  /** Lowest throttle the engine will hold. Above `hoverThrottle` means no hover. */
  readonly minThrottle: number;
  readonly canHover: boolean;
  /** Propellant left over as a fraction of the budget, 0-1. Negative is clipped. */
  readonly deltaVMargin: number;
  /** Unpowered steady-state fall speed at the surface, or null with no air. */
  readonly terminalVelocity_ms: number | null;
  /**
   * Analytic difficulty, 0 easy to 1 brutal.
   *
   * Computed from the pairing's physics, not from a solved descent — the
   * solver's `margin` is the measured metric and costs a full simulation. This
   * one exists so the atlas can order a hundred and thirty pairings instantly.
   */
  readonly challenge: number;
  readonly descent: DescentProfile;
}

/** A body with the roster's verdict on it, for the atlas list. */
export interface BodySurvey {
  readonly body: CelestialBody;
  /** One entry per vehicle in the roster, in roster order. */
  readonly suitability: readonly VehicleSuitability[];
  /** The pairing with the lowest challenge that is not impossible, or null. */
  readonly easiest: VehicleSuitability | null;
  readonly viableCount: number;
  /** True when no vehicle in the roster can fly here. */
  readonly unreachable: boolean;
}

/** Everything a shell needs to turn an expedition into a flight. */
export interface ExpeditionPlan {
  readonly ref: ExpeditionRef;
  readonly body: CelestialBody;
  readonly vehicle: Vehicle;
  readonly terrain: TerrainProfile;
  /** Display name for the modelled site, e.g. "Survey site 4K7Q". */
  readonly siteName: string;
  readonly startAltitude_m: number;
  readonly startDownrange_m: number;
  readonly startVelocityX_ms: number;
  readonly startVelocityY_ms: number;
  readonly targetX_m: number;
  readonly suitability: VehicleSuitability;
  /** One paragraph naming what will actually kill you here. */
  readonly brief: string;
}
