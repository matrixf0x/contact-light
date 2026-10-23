/**
 * Real spacecraft, with their real published performance.
 *
 * No invented ships. Every vehicle here flew (or is funded and building), and
 * every number is from a NASA/JPL/ISRO press kit or mission page. The point of
 * the game is that an Apollo LM handles like an Apollo LM: heavy, sluggish in
 * roll, and with a descent engine you must throttle through a real and awkward
 * restriction band.
 *
 * Where a vehicle has a genuinely strange constraint, we model the constraint
 * rather than smoothing it away — see `throttleBands` below.
 */

import { exp, log } from "./physics";

/** Standard gravity, the constant in the Isp-to-mass-flow relation. */
export const G0 = 9.80665;

/**
 * A usable throttle range, as a fraction of maximum thrust.
 *
 * Most engines have one band. The Apollo LM descent engine had two, separated
 * by a forbidden region — see APOLLO_LM.
 */
export interface ThrottleBand {
  readonly min: number;
  readonly max: number;
}

export interface LandingGear {
  /** Touchdown vertical speed the struts absorb without damage, m/s. */
  readonly maxVerticalSpeed_ms: number;
  /** Lateral speed at touchdown before the vehicle tips, m/s. */
  readonly maxHorizontalSpeed_ms: number;
  /** Tilt from local vertical the footprint tolerates, radians. */
  readonly maxTilt_rad: number;
  /** Footpad span, m. Wider forgives more slope. */
  readonly span_m: number;
}

export interface Vehicle {
  readonly id: string;
  readonly name: string;
  readonly operator: string;
  /** Year of the flight this configuration represents. */
  readonly year: number;
  /** Mass without usable descent propellant, kg. */
  readonly dryMass_kg: number;
  readonly propellantMass_kg: number;
  /** Thrust at 100% throttle, N. */
  readonly maxThrust_N: number;
  /** Specific impulse in vacuum, s. Sets propellant consumption. */
  readonly specificImpulse_s: number;
  readonly throttleBands: readonly ThrottleBand[];
  /** Attitude-control torque authority, N·m. */
  readonly rcsTorque_Nm: number;
  readonly dragCoefficient: number;
  readonly referenceArea_m2: number;
  /** Moment of inertia about the pitch axis, kg·m². */
  readonly momentOfInertia_kgm2: number;
  /** Structural half-width and half-height, m. Used for the collision shape. */
  readonly halfWidth_m: number;
  readonly halfHeight_m: number;
  readonly gear: LandingGear;
  readonly source: string;
  readonly note: string;
}

/**
 * Apollo Lunar Module, descent configuration at powered descent initiation.
 *
 * The throttle bands are the real ones and they are the most interesting
 * constraint in the game. The TRW descent engine could be throttled smoothly
 * between 10% and about 60%, and could run at full thrust — but the region in
 * between was forbidden, because sustained operation there eroded the throat.
 * So you cannot simply dial in the thrust you want.
 */
export const APOLLO_LM: Vehicle = {
  id: "apollo-lm",
  name: "Apollo Lunar Module",
  operator: "NASA",
  year: 1969,
  dryMass_kg: 6900,
  propellantMass_kg: 8200,
  maxThrust_N: 45_040,
  specificImpulse_s: 311,
  throttleBands: [
    { min: 0.1, max: 0.6 },
    { min: 0.925, max: 1.0 },
  ],
  rcsTorque_Nm: 1900,
  dragCoefficient: 1.2,
  referenceArea_m2: 21,
  momentOfInertia_kgm2: 42_000,
  halfWidth_m: 2.1,
  halfHeight_m: 2.2,
  gear: {
    maxVerticalSpeed_ms: 3.0,
    maxHorizontalSpeed_ms: 1.2,
    maxTilt_rad: 0.35,
    span_m: 9.4,
  },
  source: "NASA Apollo press kits; TRW LMDE performance data",
  note: "Throttle 10-60% or full. The band between is forbidden — the real engine eroded there.",
};

/**
 * Surveyor, the first US soft landing on the Moon.
 *
 * Tiny, light, and flown with three fixed verniers. Very little thrust margin,
 * which makes it the honest tutorial vehicle: you cannot brute-force it.
 */
export const SURVEYOR: Vehicle = {
  id: "surveyor",
  name: "Surveyor",
  operator: "NASA",
  year: 1966,
  dryMass_kg: 294,
  propellantMass_kg: 70,
  maxThrust_N: 1390,
  specificImpulse_s: 287,
  throttleBands: [{ min: 0.3, max: 1.0 }],
  rcsTorque_Nm: 60,
  dragCoefficient: 1.1,
  referenceArea_m2: 4.5,
  momentOfInertia_kgm2: 420,
  halfWidth_m: 1.7,
  halfHeight_m: 1.5,
  gear: {
    maxVerticalSpeed_ms: 4.3,
    maxHorizontalSpeed_ms: 1.5,
    maxTilt_rad: 0.44,
    span_m: 4.3,
  },
  source: "NASA NSSDCA Surveyor program data",
  note: "Light, sparse on propellant, and shock-absorbing legs rated for a firm arrival.",
};

/**
 * Chandrayaan-3's Vikram lander.
 *
 * Modern, deeply throttleable, and the vehicle that made India the fourth
 * nation to land softly on the Moon. Four engines give real control authority.
 */
export const VIKRAM: Vehicle = {
  id: "vikram",
  name: "Vikram",
  operator: "ISRO",
  year: 2023,
  dryMass_kg: 1026,
  propellantMass_kg: 723,
  maxThrust_N: 3200,
  specificImpulse_s: 311,
  throttleBands: [{ min: 0.1, max: 1.0 }],
  rcsTorque_Nm: 240,
  dragCoefficient: 1.15,
  referenceArea_m2: 6,
  momentOfInertia_kgm2: 1600,
  halfWidth_m: 1.0,
  halfHeight_m: 1.2,
  gear: {
    maxVerticalSpeed_ms: 2.0,
    maxHorizontalSpeed_ms: 0.5,
    maxTilt_rad: 0.21,
    span_m: 4.0,
  },
  source: "ISRO Chandrayaan-3 mission documentation",
  note: "Four throttleable engines, but strict touchdown limits — precision matters more than power.",
};

/**
 * Phoenix, on its terminal descent to Vastitas Borealis.
 *
 * Added because the solver proved the rest of the roster cannot land on Mars.
 * An Apollo LM at powered-descent mass weighs 56 kN in 3.72 m/s² and its
 * descent engine produces 45 kN — thrust-to-weight of 0.8, so it cannot hold
 * itself up, let alone stop. That is not a tuning problem, it is the reason
 * Mars landers are small: Phoenix is a fifth of a tonne under twelve pulsed
 * monopropellant thrusters and arrives with T/W near 2.6.
 *
 * The thrusters are pulse-width modulated rather than throttled, which is why
 * the usable band starts as low as it does — the engine is either firing or it
 * is not, and the average is set by duty cycle.
 */
export const PHOENIX: Vehicle = {
  id: "phoenix",
  name: "Phoenix",
  operator: "NASA",
  year: 2008,
  dryMass_kg: 364,
  propellantMass_kg: 67,
  maxThrust_N: 3516,
  specificImpulse_s: 220,
  throttleBands: [{ min: 0.12, max: 1.0 }],
  rcsTorque_Nm: 520,
  dragCoefficient: 1.2,
  referenceArea_m2: 5.5,
  momentOfInertia_kgm2: 340,
  halfWidth_m: 1.1,
  halfHeight_m: 0.9,
  gear: {
    maxVerticalSpeed_ms: 2.4,
    maxHorizontalSpeed_ms: 1.0,
    maxTilt_rad: 0.3,
    span_m: 5.5,
  },
  source: "NASA Phoenix Mars Lander press kit; NSSDCA 2007-034A",
  note: "Twelve pulsed hydrazine thrusters. Small, because nothing large can hold itself up on Mars.",
};

/**
 * Falcon 9 first stage, landing configuration.
 *
 * The famous constraint is real and it is modelled exactly: a single Merlin at
 * minimum throttle still produces more thrust than the empty stage weighs on
 * Earth. Thrust-to-weight is above 1 even at idle, so the booster physically
 * cannot hover. It must arrive at zero velocity exactly at the surface — the
 * hoverslam. Get the burn a second early and you climb again with no fuel to
 * recover.
 */
export const FALCON9_BOOSTER: Vehicle = {
  id: "falcon9-booster",
  name: "Falcon 9 First Stage",
  operator: "SpaceX",
  year: 2015,
  dryMass_kg: 25_600,
  propellantMass_kg: 8000,
  maxThrust_N: 845_000,
  specificImpulse_s: 282,
  throttleBands: [{ min: 0.4, max: 1.0 }],
  rcsTorque_Nm: 190_000,
  dragCoefficient: 0.8,
  referenceArea_m2: 10.5,
  momentOfInertia_kgm2: 3_600_000,
  halfWidth_m: 1.83,
  halfHeight_m: 23,
  gear: {
    maxVerticalSpeed_ms: 6.0,
    maxHorizontalSpeed_ms: 2.0,
    maxTilt_rad: 0.09,
    span_m: 18,
  },
  source: "SpaceX published Falcon 9 performance; Merlin 1D sea-level rating",
  note: "Cannot hover on Earth — minimum throttle exceeds its own weight. Hoverslam or nothing.",
};

export const VEHICLES: readonly Vehicle[] = [
  SURVEYOR,
  APOLLO_LM,
  PHOENIX,
  VIKRAM,
  FALCON9_BOOSTER,
] as const;

const BY_ID: ReadonlyMap<string, Vehicle> = new Map(VEHICLES.map((v) => [v.id, v]));

export function getVehicle(id: string): Vehicle {
  const v = BY_ID.get(id);
  if (!v) {
    throw new Error(
      `Unknown vehicle "${id}". Known ids: ${VEHICLES.map((x) => x.id).join(", ")}`
    );
  }
  return v;
}

/**
 * True when the roster has this vehicle.
 *
 * `getVehicle` throws, which is right for code that was handed an id by
 * another module. It is wrong for an id parsed out of a stored expedition
 * reference, whose text came from `localStorage` and could name a vehicle a
 * later build dropped. Callers that validate use this first.
 */
export function hasVehicle(id: string): boolean {
  return BY_ID.has(id);
}

/** Wet mass at ignition, kg. */
export function wetMass(vehicle: Vehicle): number {
  return vehicle.dryMass_kg + vehicle.propellantMass_kg;
}

/**
 * A vehicle carrying cargo, modelled as additional structural mass.
 *
 * This is the whole mechanic behind a cargo mission (PLAN.md §4.2): a payload
 * bolted to or racked inside the vehicle is extra mass that is never burned,
 * which is exactly what `dryMass_kg` already means everywhere in this module —
 * the rocket equation, thrust-to-weight, drag, gear load. So cargo needs no
 * new formula anywhere in the sim or the closed-form descent; it needs one
 * function that returns a heavier vehicle, and every caller that already
 * takes a `Vehicle` — `descentProfileFor`, `assessSuitability`,
 * `certifyPairing`, the `Flight` tick loop itself — accounts for it correctly
 * without being told cargo exists.
 *
 * Moment of inertia scales with the mass added, on the simplifying assumption
 * that a payload rack sits at roughly the vehicle's own radius of gyration —
 * exact for a payload distributed like the structure it is bolted to, and the
 * conservative direction to be wrong in for one bolted further out (a real
 * engineering trade the briefing screen does not need to teach). The
 * structural envelope (`halfWidth_m`/`halfHeight_m`), the gear and the engine
 * are unchanged: a cargo rack under the belly does not move the footprint or
 * reach the throttle.
 *
 * `id` and `name` are deliberately untouched. A loaded vehicle is not a new
 * entry in the roster — `getVehicle`, the suitability atlas and the outfit
 * screen all look vehicles up by id, and a cargo run still means "the Apollo
 * LM, carrying something" rather than a thirteenth spacecraft to list.
 */
export function withCargo(vehicle: Vehicle, cargoMass_kg: number): Vehicle {
  if (cargoMass_kg <= 0) return vehicle;
  const loadedDry = vehicle.dryMass_kg + cargoMass_kg;
  return {
    ...vehicle,
    dryMass_kg: loadedDry,
    momentOfInertia_kgm2: vehicle.momentOfInertia_kgm2 * (loadedDry / vehicle.dryMass_kg),
  };
}

/**
 * Snap a requested throttle to what the engine can actually deliver.
 *
 * Zero always means off. Otherwise the request is clamped into the nearest
 * usable band — which is how the Apollo restriction becomes something the
 * player feels rather than reads about.
 */
export function resolveThrottle(vehicle: Vehicle, requested: number): number {
  if (requested <= 0) return 0;
  const bands = vehicle.throttleBands;

  let best = 0;
  let bestDistance = Infinity;
  for (const band of bands) {
    if (requested >= band.min && requested <= band.max) return requested;
    const nearest = requested < band.min ? band.min : band.max;
    const distance = requested < band.min ? band.min - requested : requested - band.max;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = nearest;
    }
  }
  return best;
}

/**
 * Propellant mass flow at a given thrust, kg/s.
 *
 * `ṁ = F / (Isp · g0)`. This is why the vehicle accelerates harder as the tank
 * empties, and it is the core skill of the game.
 */
export function massFlowRate(vehicle: Vehicle, thrust_N: number): number {
  return thrust_N / (vehicle.specificImpulse_s * G0);
}

/**
 * Ideal delta-v available, m/s — the Tsiolkovsky rocket equation.
 *
 * Used by the mission briefing and by the expedition feasibility check.
 */
export function deltaV(vehicle: Vehicle, propellantRemaining_kg: number): number {
  const m0 = vehicle.dryMass_kg + propellantRemaining_kg;
  const m1 = vehicle.dryMass_kg;
  return vehicle.specificImpulse_s * G0 * log(m0 / m1);
}

/**
 * Propellant left after spending a given ideal delta-v, kg — the algebraic
 * inverse of `deltaV`.
 *
 * Solves the rocket equation for the final mass and subtracts the dry mass.
 * Used to turn the closed-form descent in `expedition/descent.ts` into a par
 * propellant figure without flying anything: `deltaV` asks "how much can a
 * full tank spend", this asks "how much is left after spending exactly this
 * much". Clamped at zero rather than going negative when the request exceeds
 * what a full tank could ever give.
 */
export function propellantForDeltaV(vehicle: Vehicle, deltaV_ms: number): number {
  const m0 = wetMass(vehicle);
  const m1 = m0 * exp(-deltaV_ms / (vehicle.specificImpulse_s * G0));
  return Math.max(0, m1 - vehicle.dryMass_kg);
}
