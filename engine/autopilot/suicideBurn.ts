/**
 * The suicide burn, solved properly.
 *
 * Every powered landing has a computable optimum: the latest possible moment
 * to light the engine such that you arrive at the surface with zero velocity.
 * Burn earlier and you hover, which costs propellant you do not have. Burn
 * later and you arrive at the surface at speed, which costs the vehicle.
 *
 * The usual back-of-envelope version assumes constant mass and gives
 * `h = v²/2a`. That is wrong by tens of percent for a real lander, because a
 * descent stage burns a third of its mass during the braking burn and the
 * acceleration at the end is far higher than at the start. So this solves the
 * mass-varying case in closed form and then inverts it numerically:
 *
 *   ṁ  = F / (Isp·g₀)                        constant mass flow at fixed thrust
 *   Δv(t) = Isp·g₀·ln(m₀ / (m₀ − ṁt)) − g·t  Tsiolkovsky, less gravity loss
 *   ∫Δv dt = Isp·g₀·[t − (m_f/ṁ)·ln(m₀/m_f)] − ½g·t²
 *
 * Burn time is the `t` where `Δv(t)` equals the descent speed to be killed,
 * found by bisection (monotone in `t`, so bisection always converges and is
 * bit-identical everywhere — Newton's iteration count would not be).
 *
 * Gravity is held constant over the burn. Even on Phobos a braking burn covers
 * a fraction of a percent of the radius, so `g` changes by less than the
 * numerical tolerance here; the simulation itself still varies it every tick.
 */
import { log } from "../sim/physics";
import { G0, massFlowRate, type Vehicle } from "../sim/vehicles";

/** Bisection tolerance on burn time, seconds. Well below one simulation tick. */
const TIME_TOLERANCE_S = 1e-4;

/** Bisection is capped rather than looped to convergence, so it cannot hang. */
const MAX_ITERATIONS = 80;

export interface BurnSolution {
  /** False when the propellant on board cannot null the descent at all. */
  readonly feasible: boolean;
  readonly burnTime_s: number;
  readonly propellant_kg: number;
  /**
   * Altitude at which the burn must start, m.
   *
   * This is the number the HUD's burn-now indicator is, and the number a
   * debrief compares your actual ignition against.
   */
  readonly ignitionAltitude_m: number;
  /** Ideal delta-v the burn spends, m/s — descent speed plus gravity loss. */
  readonly deltaV_ms: number;
  /** Thrust-to-weight at ignition. Below 1 and nothing can save the landing. */
  readonly thrustToWeight: number;
}

const INFEASIBLE: BurnSolution = {
  feasible: false,
  burnTime_s: 0,
  propellant_kg: 0,
  ignitionAltitude_m: 0,
  deltaV_ms: 0,
  thrustToWeight: 0,
};

/**
 * Velocity killed by burning for `t` seconds at fixed thrust.
 *
 * Tsiolkovsky minus the gravity loss accumulated while doing it.
 */
function deltaVOverBurn(
  exhaustVelocity_ms: number,
  mass_kg: number,
  massFlow_kgs: number,
  gravity_ms2: number,
  t: number
): number {
  const remaining = mass_kg - massFlow_kgs * t;
  if (remaining <= 0) return Infinity;
  return exhaustVelocity_ms * log(mass_kg / remaining) - gravity_ms2 * t;
}

/**
 * Altitude lost while the burn runs, m.
 *
 * The analytic integral of (descentSpeed − Δv(τ)) over the burn. Doing this in
 * closed form rather than by stepping keeps the answer independent of any
 * step size, which matters because the solver calls it thousands of times.
 */
function altitudeLost(
  exhaustVelocity_ms: number,
  mass_kg: number,
  massFlow_kgs: number,
  gravity_ms2: number,
  descentSpeed_ms: number,
  t: number
): number {
  const finalMass = mass_kg - massFlow_kgs * t;
  if (finalMass <= 0) return Infinity;
  const integratedDeltaV =
    exhaustVelocity_ms * (t - (finalMass / massFlow_kgs) * log(mass_kg / finalMass)) -
    0.5 * gravity_ms2 * t * t;
  return descentSpeed_ms * t - integratedDeltaV;
}

/**
 * Solve the braking burn that arrives at zero vertical velocity.
 *
 * `throttle` is the fraction of maximum thrust the burn is flown at; the
 * optimal burn is always full throttle, but the guidance law asks about
 * reduced settings when it is checking how much margin it has left.
 */
export function suicideBurn(
  vehicle: Vehicle,
  mass_kg: number,
  propellant_kg: number,
  gravity_ms2: number,
  descentSpeed_ms: number,
  throttle = 1
): BurnSolution {
  if (descentSpeed_ms <= 0) {
    return { ...INFEASIBLE, feasible: true, thrustToWeight: 0 };
  }

  const thrust_N = vehicle.maxThrust_N * throttle;
  if (thrust_N <= 0 || propellant_kg <= 0 || mass_kg <= 0) return INFEASIBLE;

  const thrustToWeight = thrust_N / (mass_kg * gravity_ms2);
  // Below unity the engine cannot even hold the vehicle up, let alone stop it.
  // Reporting this separately matters: it is the difference between "burn
  // sooner" and "this vehicle cannot land here at all".
  if (thrustToWeight <= 1) return { ...INFEASIBLE, thrustToWeight };

  const exhaustVelocity_ms = vehicle.specificImpulse_s * G0;
  const massFlow_kgs = massFlowRate(vehicle, thrust_N);
  // Leave a sliver of propellant so the mass never reaches zero inside the
  // logarithm, which would return infinity and poison the bisection.
  const maxBurn_s = (propellant_kg * 0.999) / massFlow_kgs;

  const deltaVAtMax = deltaVOverBurn(
    exhaustVelocity_ms,
    mass_kg,
    massFlow_kgs,
    gravity_ms2,
    maxBurn_s
  );
  if (deltaVAtMax < descentSpeed_ms) {
    // Even burning the tank dry does not null the descent.
    return { ...INFEASIBLE, thrustToWeight };
  }

  let low = 0;
  let high = maxBurn_s;
  for (let i = 0; i < MAX_ITERATIONS && high - low > TIME_TOLERANCE_S; i++) {
    const mid = (low + high) * 0.5;
    const dv = deltaVOverBurn(exhaustVelocity_ms, mass_kg, massFlow_kgs, gravity_ms2, mid);
    if (dv < descentSpeed_ms) low = mid;
    else high = mid;
  }

  const burnTime_s = high;
  return {
    feasible: true,
    burnTime_s,
    propellant_kg: massFlow_kgs * burnTime_s,
    ignitionAltitude_m: altitudeLost(
      exhaustVelocity_ms,
      mass_kg,
      massFlow_kgs,
      gravity_ms2,
      descentSpeed_ms,
      burnTime_s
    ),
    deltaV_ms: descentSpeed_ms + gravity_ms2 * burnTime_s,
    thrustToWeight,
  };
}

/**
 * The fastest you may be falling at this altitude and still stop in time, m/s.
 *
 * The inverse of the burn solution and the heart of the guidance law: fly the
 * descent rate that keeps this number just above your own, and the landing is
 * both fuel-optimal and survivable. The constant-mass form is used here on
 * purpose — it is conservative (it understates the acceleration available once
 * the tank lightens), and being conservative in the direction of "brake a
 * little early" is what you want in a schedule evaluated every tick.
 */
export function safeDescentRate(
  vehicle: Vehicle,
  mass_kg: number,
  gravity_ms2: number,
  altitude_m: number,
  throttle = 1
): number {
  if (altitude_m <= 0) return 0;
  const netBraking = (vehicle.maxThrust_N * throttle) / mass_kg - gravity_ms2;
  if (netBraking <= 0) return 0;
  return Math.sqrt(2 * netBraking * altitude_m);
}
