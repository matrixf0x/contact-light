/**
 * The guidance law — a pilot made of arithmetic.
 *
 * Produces one `FlightInput` per tick from the state the simulation reports,
 * using only what a real descent guidance computer would have: the safe
 * descent rate from the suicide-burn relation, a hover reference from mass and
 * local gravity, and a bang-bang attitude loop that knows its own moment of
 * inertia. There is no cheating — it cannot see the future, it cannot set the
 * vehicle's state, and it is fed through `Flight.step` exactly like a human's
 * thumb is.
 *
 * That constraint is what makes its output useful. The journal it produces is
 * a legal journal: it can be stored, verified and replayed as a ghost the
 * player flies against, and its propellant figure is a par a human can
 * actually beat rather than an unreachable analytic bound.
 *
 * Three loops, in order of authority:
 *
 *  1. **Vertical** — hold the scheduled descent rate. The schedule is the safe
 *     rate at this altitude, scaled by a margin below 1 so there is always
 *     recovery authority left.
 *  2. **Lateral** — translate to the pad by tilting. Horizontal acceleration
 *     from a tilt of θ is about `g·θ` while holding altitude, so the tilt
 *     command is just the wanted acceleration divided by local gravity.
 *  3. **Attitude** — drive the tilt with the RCS, switching on the angle the
 *     vehicle would coast through while nulling its current rate. That is the
 *     time-optimal switching curve, and it tunes itself from `rcsTorque_Nm`
 *     and `momentOfInertia_kgm2`, so a Falcon 9 booster and a Surveyor both
 *     fly stably without per-vehicle constants.
 */
import { abs, clamp, sign } from "../mission/util";
import type { FlightInput, FlightState } from "../sim/flight";
import { resolveThrottle, type Vehicle } from "../sim/vehicles";
import { safeDescentRate } from "./suicideBurn";

export interface GuidanceTuning {
  /**
   * Fraction of the safe descent rate to actually fly, 0-1.
   *
   * 1.0 is the fuel-optimal hoverslam with zero margin: any disturbance and
   * the ground arrives first. Flying a little under it costs a few kilograms
   * and turns the solution from a knife-edge into a par a human can chase.
   */
  readonly descentMargin: number;
  /** Below this altitude the schedule stops and the vehicle simply settles. */
  readonly flareAltitude_m: number;
  /** Descent rate to hold through the flare, as a fraction of the gear limit. */
  readonly touchdownFraction: number;
  /** Ceiling on the scheduled descent rate, m/s. Stops dives on thick-air bodies. */
  readonly descentCap_ms: number;
  /** Ceiling on the lateral approach speed, m/s. */
  readonly approachSpeedCap_ms: number;
  /**
   * Propellant fraction below which the hover gate is abandoned.
   *
   * Holding altitude to finish a translation is only sane while there is fuel
   * to land with afterwards.
   */
  readonly holdReserveFraction: number;
  /** Largest tilt the lateral loop will command, radians. */
  readonly maxTilt_rad: number;
  /** Vertical loop gain, 1/s: descent-rate error to commanded acceleration. */
  readonly verticalGain: number;
  /** Attitude switching deadband, radians. Stops the RCS chattering. */
  readonly attitudeDeadband_rad: number;
}

export const DEFAULT_TUNING: GuidanceTuning = {
  descentMargin: 0.72,
  flareAltitude_m: 12,
  touchdownFraction: 0.3,
  descentCap_ms: 45,
  approachSpeedCap_ms: 18,
  holdReserveFraction: 0.12,
  maxTilt_rad: 0.3,
  verticalGain: 2.4,
  attitudeDeadband_rad: 0.008,
};

export interface GuidanceContext {
  readonly vehicle: Vehicle;
  readonly targetX_m: number;
  readonly tuning: GuidanceTuning;
}

/**
 * Reference throttle for the descent schedule.
 *
 * The schedule is computed against slightly less than full thrust so the loop
 * always has headroom above what it planned for. Planning against 100% leaves
 * nothing to correct with when the terrain rises under you.
 */
const SCHEDULE_THROTTLE = 0.9;

/**
 * Below this fraction of the engine's lowest usable throttle, command zero.
 *
 * On Enceladus the minimum throttle already out-thrusts the vehicle's weight
 * several times over, so a continuous hover setting does not exist. Snapping a
 * small request up to the band minimum would fly the lander back into space;
 * dropping it to zero instead makes the loop duty-cycle the engine, which is
 * what a pilot does there and what the mission brief tells them to do.
 */
const BAND_CUTOFF_FRACTION = 0.55;

/** Lowest throttle any of the vehicle's bands can deliver. */
function lowestBandMin(vehicle: Vehicle): number {
  let min = 1;
  for (const band of vehicle.throttleBands) if (band.min < min) min = band.min;
  return min;
}

/** Angular acceleration the attitude control can produce, rad/s². */
function angularAcceleration(vehicle: Vehicle): number {
  return vehicle.rcsTorque_Nm / vehicle.momentOfInertia_kgm2;
}

/**
 * The lateral solution: how to get over the pad, and how long it will take.
 *
 * Structurally the same law as the vertical one. Horizontal acceleration is
 * bounded by how far the vehicle may lean, so the fastest it may be closing on
 * the pad and still stop over it is `sqrt(2·a_lat·distance)` — the suicide-burn
 * relation again, sideways. Tracking that approach speed rather than driving
 * position directly is what stops the lander sailing past the pad and having to
 * come back on propellant it needs for the landing.
 */
export interface LateralPlan {
  /** Horizontal acceleration wanted, m/s². Positive is downrange-positive. */
  readonly acceleration_ms2: number;
  readonly tilt_rad: number;
  /** Rough seconds until the vehicle is stopped over the pad. */
  readonly timeToArrive_s: number;
}

/** Tracking gain on the lateral approach-speed error, 1/s. */
const LATERAL_TRACKING_GAIN = 0.7;

/** Fraction of the lateral braking authority the approach speed plans against. */
const LATERAL_BRAKE_FRACTION = 0.55;

export function lateralPlan(state: FlightState, context: GuidanceContext): LateralPlan {
  const { tuning } = context;
  const gravity = Math.max(state.gravity_ms2, 1e-4);

  const limit = Math.min(tuning.maxTilt_rad, context.vehicle.gear.maxTilt_rad * 2);
  // Thrust roughly balances weight during a descent, so a lean of θ buys about
  // g·θ of horizontal acceleration. That inversion needs no trigonometry and,
  // usefully, scales itself: on Enceladus a 0.3 rad lean is worth 0.03 m/s²,
  // and the plan below knows to allow minutes for the translation.
  const lateralAuthority = gravity * limit;

  const offset = context.targetX_m - state.downrange_m;
  const distance = abs(offset);
  const approach =
    sign(offset) *
    Math.min(
      tuning.approachSpeedCap_ms,
      Math.sqrt(2 * lateralAuthority * LATERAL_BRAKE_FRACTION * distance)
    );

  const speedError = approach - state.velocityX_ms;
  const acceleration = clamp(
    speedError * LATERAL_TRACKING_GAIN,
    -lateralAuthority,
    lateralAuthority
  );

  // Authority tapers to nothing as the ground arrives: a lander still leaning
  // at contact tips over, and no amount of downrange accuracy is worth that.
  //
  // The taper is in *time* to contact, not altitude, and that distinction is
  // load-bearing. An altitude taper is a deadlock on a micro-gravity body: on
  // Enceladus the last thirty metres take a minute at the flare rate, so an
  // altitude-based cut-off removes the lateral loop while there is still a
  // minute of drift left to accumulate. What the taper is really protecting is
  // the seconds needed to roll back to level, which is a property of the RCS.
  const levelTime = 2 * Math.sqrt(limit / Math.max(angularAcceleration(context.vehicle), 1e-6));
  const descentRate = Math.max(0.05, -state.velocityY_ms);
  const timeToContact = state.altitude_m / descentRate;
  const authority = clamp(
    (timeToContact - levelTime * 1.2) / (levelTime * 1.5),
    0,
    1
  );
  const tilt = clamp(-acceleration / gravity, -limit, limit) * authority;

  // Cruise time plus the time still needed to null whatever sideways speed the
  // vehicle carries. Deliberately an estimate — it only has to be good enough
  // to stop the vertical channel arriving first.
  const cruise = distance / Math.max(abs(approach), 0.05);
  const settle = abs(state.velocityX_ms - approach) / lateralAuthority;

  return {
    acceleration_ms2: acceleration,
    tilt_rad: authority <= 0 ? 0 : tilt,
    timeToArrive_s: cruise + settle,
  };
}

/**
 * Descent rate the schedule wants at this altitude, m/s (positive = down).
 *
 * Two limits, whichever is lower. The first is the suicide-burn rate: fall any
 * faster and the engine cannot stop you. The second is the range limit: fall
 * any faster and you reach the ground before you are over the pad. Without the
 * second, a low-gravity body is unlandable-on-target — Enceladus gives a lander
 * 1.5 m/s² of thrust against 0.113 m/s² of weight, so it stops falling almost
 * instantly and then has a minute of sideways translation left to do with no
 * altitude left to do it in.
 *
 * Exported because the HUD draws it as a target bug beside the rate-of-descent
 * tape, and the debrief plots it against what the pilot actually flew.
 */
export function scheduledDescentRate(
  state: FlightState,
  context: GuidanceContext,
  plan?: LateralPlan
): number {
  const { vehicle, tuning } = context;
  const touchdown_ms = vehicle.gear.maxVerticalSpeed_ms * tuning.touchdownFraction;

  const brakingAltitude = state.altitude_m - tuning.flareAltitude_m;
  if (brakingAltitude <= 0) return touchdown_ms;

  const safe = safeDescentRate(
    vehicle,
    state.mass_kg,
    state.gravity_ms2,
    brakingAltitude,
    SCHEDULE_THROTTLE
  );
  const scheduled = Math.min(tuning.descentCap_ms, touchdown_ms + safe * tuning.descentMargin);

  const lateral = plan ?? lateralPlan(state, context);
  const rangeLimited = state.altitude_m / Math.max(lateral.timeToArrive_s, 0.5);
  const wanted = Math.min(scheduled, rangeLimited);

  // --- The hover gate ----------------------------------------------------
  // Any sideways speed still present when the ground arrives is sideways speed
  // the lander touches down with, and lateral speed is what tips a lander over.
  // So while the translation is unfinished the floor on the descent rate is
  // zero: the vehicle simply holds altitude and finishes lining up, which is
  // what a real lander does when it comes to a hover over the site and then
  // descends straight down.
  //
  // Once it is lined up the floor becomes the flare rate, which is what stops
  // the range limit asymptotically approaching the surface and never reaching
  // it — `altitude / time` shrinks as fast as the altitude does.
  const gear = vehicle.gear;
  const offset = abs(context.targetX_m - state.downrange_m);
  const drift = abs(state.velocityX_ms);
  const lined = offset <= gear.span_m * 0.75 && drift <= gear.maxHorizontalSpeed_ms * 0.5;

  // The hold is abandoned once the tank is low enough that hovering is the
  // bigger risk. Landing beside the pad beats running out of propellant above
  // it, and a player watching the ghost should see it make that call too.
  const reserve = state.propellant_kg / vehicle.propellantMass_kg;
  const floor = lined || reserve <= tuning.holdReserveFraction ? touchdown_ms : 0;

  return clamp(wanted, Math.min(floor, scheduled), scheduled);
}

/** Tilt the lateral loop wants right now, radians. */
export function commandedTilt(state: FlightState, context: GuidanceContext): number {
  return lateralPlan(state, context).tilt_rad;
}

/**
 * One tick of guidance.
 *
 * Pure: same state and context in, same input out, on any platform.
 */
export function guidanceCommand(
  state: FlightState,
  context: GuidanceContext
): FlightInput {
  const { vehicle, tuning } = context;
  const plan = lateralPlan(state, context);

  // --- Vertical ----------------------------------------------------------
  const target = scheduledDescentRate(state, context, plan);
  const descent = -state.velocityY_ms;
  const rateError = descent - target;

  // Thrust acts along the vehicle axis, so a tilted lander gets less of it
  // pointing up. Without this division the loop under-throttles exactly when
  // it is translating hardest and sinks through its own schedule.
  const upright = Math.max(0.35, cosApprox(state.angle_rad));
  const wantedAcceleration = state.gravity_ms2 + rateError * tuning.verticalGain;
  const raw = (state.mass_kg * wantedAcceleration) / (vehicle.maxThrust_N * upright);

  const cutoff = lowestBandMin(vehicle) * BAND_CUTOFF_FRACTION;
  const throttle = raw < cutoff ? 0 : resolveThrottle(vehicle, clamp(raw, 0, 1));

  // --- Attitude ----------------------------------------------------------
  const wantedTilt = plan.tilt_rad;
  const angularAcceleration = vehicle.rcsTorque_Nm / vehicle.momentOfInertia_kgm2;
  const rate = state.angularVelocity_rads;
  // Angle the vehicle will coast through if the RCS starts stopping it now.
  // Switching on this rather than on angle alone is what stops it oscillating.
  const coast = (rate * abs(rate)) / (2 * Math.max(angularAcceleration, 1e-6));
  const attitudeError = wantedTilt - (state.angle_rad + coast);

  let rotate: -1 | 0 | 1 = 0;
  if (abs(attitudeError) > tuning.attitudeDeadband_rad) {
    // `rotate = +1` applies negative torque (see Flight.step), which decreases
    // the angle — so wanting a larger angle means commanding -1.
    rotate = attitudeError > 0 ? -1 : 1;
  }

  return { throttle, rotate };
}

/**
 * Cosine of a small tilt without calling a transcendental.
 *
 * Only used to scale the throttle for a lean the loop already limits to about
 * 0.3 rad, where the two-term series is accurate to under 0.2% — far inside
 * the loop's own gain margin. Calling the real `cos` would be correct but
 * would put another transcendental on the hot path for no visible difference.
 * Clamped at zero because the series goes negative past 1.6 rad.
 */
function cosApprox(angle_rad: number): number {
  const a = abs(angle_rad);
  if (a > 1.5) return 0;
  const a2 = a * a;
  return Math.max(0, 1 - a2 * 0.5 + a2 * a2 * 0.0416666666666666);
}
