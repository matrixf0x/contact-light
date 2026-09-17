/**
 * The descent a body and a vehicle imply, in closed form.
 *
 * The solver can tell you exactly what a descent costs, but it costs a full
 * 120 Hz simulation to ask — tens of milliseconds, several times over when the
 * retry ladder runs. The atlas has twenty-seven bodies and five vehicles to
 * rank, so it needs an answer in microseconds, for a hundred and thirty-five
 * pairings, before it can draw a single row.
 *
 * So this module does the algebra instead. Constant-acceleration kinematics
 * and the rocket equation, applied to the body's measured gravity and the
 * vehicle's published thrust:
 *
 *   available acceleration   a = F / m₀
 *   braking authority      net = a − g
 *   burn from v             t = v / net,  Δv = v · (1 + g/net)
 *
 * Two real effects are modelled because ignoring either produces a descent the
 * simulation cannot fly:
 *
 *  - **Terminal velocity caps the fall.** On Venus a Falcon 9 stage cannot
 *    exceed about 33 m/s no matter how far it falls, so designing the descent
 *    around the 241 m/s that constant-g kinematics predicts puts the start
 *    five kilometres up and the flight past the solver's three-minute limit.
 *  - **Escape velocity caps the entry speed.** On 67P escape is 0.6 m/s. A
 *    descent designed at 6·√g would be a departure.
 *
 * Everything here is deterministic and uses the kernel's `sqrt`, so the numbers
 * an iOS atlas prints are the numbers a Steam atlas prints.
 */
import type { CelestialBody } from "../bodies/types";
import { escapeVelocity, terminalVelocity } from "../bodies/environment";
import { clamp } from "../mission/util";
import { sqrt } from "../sim/physics";
import { deltaV, wetMass, type Vehicle } from "../sim/vehicles";
import type { DescentProfile } from "./types";

/**
 * How long a designed descent should take, s.
 *
 * Forty seconds is the loop length the whole product is built around — long
 * enough to contain a decision, short enough to retry on a phone. Holding it
 * roughly constant across bodies is what makes Enceladus and Venus feel like
 * the same game played against different physics, rather than one being a
 * five-second drop and the other a three-minute wait.
 */
export const TARGET_DESCENT_S = 40;

/** A descent with no unpowered fall at all is a hoverslam, not a landing. */
const MIN_COAST_S = 3;

/**
 * Entry speed as a multiple of √g, m/s.
 *
 * Dimensionally this is "fall for 6/√g seconds first", which keeps the opening
 * of the descent proportionate on a 0.113 m/s² moon and on Earth.
 */
const ENTRY_GRAVITY_COEFF = 6;

/** Nobody is releasing a lander at Mach 1 by hand. */
const MAX_ENTRY_SPEED_MS = 26;

/** Entry speed as a fraction of escape velocity — above this you are leaving. */
const ESCAPE_FRACTION = 0.3;

/** Entry speed as a fraction of terminal velocity, where there is air. */
const TERMINAL_FRACTION = 0.7;

/**
 * Seconds of hovering the budget forgives.
 *
 * A pilot hovers. The solver does not, which is why par is par; but a descent
 * whose ideal delta-v exactly equals the tank is one no human will ever land,
 * so the requirement carries five seconds of holding station against gravity.
 */
const HOVER_ALLOWANCE_S = 5;

/**
 * Lateral delta-v as a multiple of the crossrange closing speed.
 *
 * One to null the drift, and the rest for the attitude changes that put the
 * thrust vector sideways in the first place — tilting to translate costs
 * vertical authority, so the real bill is always more than the geometry says.
 */
const LATERAL_DV_FACTOR = 2.4;

/** Crossrange as a fraction of start altitude, and its absolute bounds, m. */
const CROSSRANGE_ALTITUDE_FRACTION = 0.4;
const MIN_CROSSRANGE_M = 10;
const MAX_CROSSRANGE_M = 420;

/** Clearance left under the vehicle at the end of the braking burn. */
const CLEARANCE_HULL_MULTIPLE = 4;
const MIN_CLEARANCE_M = 6;

/**
 * Below this escape velocity a powered descent is the wrong problem, m/s.
 *
 * Phobos escapes at 11 m/s and Bennu at 0.2. You do not land on those, you
 * anchor to them, and Contact Light has no harpoon, no anchor and no
 * cold-gas hold-down. Rather than shipping a descent that is trivially
 * survivable and secretly a departure, those bodies are marked unreachable
 * with the real reason attached — see `suitability.ts`.
 */
export const MIN_ESCAPE_VELOCITY_MS = 12;

/** A descent that cannot happen at all, so callers never see a NaN. */
function unflyable(thrustToWeight: number, budget_ms: number): DescentProfile {
  return {
    netDeceleration_ms2: 0,
    thrustToWeight,
    entrySpeed_ms: 0,
    ignitionSpeed_ms: 0,
    coastTime_s: 0,
    burnTime_s: 0,
    descentTime_s: 0,
    startAltitude_m: 0,
    ignitionAltitude_m: 0,
    deltaVRequired_ms: Infinity,
    deltaVBudget_ms: budget_ms,
    crossrange_m: 0,
  };
}

/**
 * The entry speed this pairing should start the descent at, m/s.
 *
 * Exported because the suitability notes quote it: "you will be doing 11 m/s
 * when the burn starts and the gear takes 2" is the single most useful thing
 * the atlas can tell a pilot about a world.
 */
export function entrySpeedFor(body: CelestialBody, vehicle: Vehicle): number {
  const g = body.surfaceGravity_ms2;
  let speed = Math.min(ENTRY_GRAVITY_COEFF * sqrt(g), MAX_ENTRY_SPEED_MS);
  speed = Math.min(speed, ESCAPE_FRACTION * escapeVelocity(body));

  const terminal = terminalVelocity(
    body,
    0,
    wetMass(vehicle),
    vehicle.dragCoefficient,
    vehicle.referenceArea_m2
  );
  if (terminal !== null) speed = Math.min(speed, TERMINAL_FRACTION * terminal);

  // A descent that starts at rest has no opening and the guidance law has
  // nothing to null, so keep a floor even on a comet.
  return Math.max(speed, 0.05);
}

/**
 * Work out the descent geometry for a body/vehicle pairing.
 *
 * Pure, cheap and total: every pairing returns a profile, including the ones
 * that cannot fly. `deltaVRequired_ms` is `Infinity` for those, which is what
 * `suitability.ts` reads to call them impossible.
 */
export function descentProfileFor(body: CelestialBody, vehicle: Vehicle): DescentProfile {
  const g = body.surfaceGravity_ms2;
  const mass = wetMass(vehicle);
  const accel = vehicle.maxThrust_N / mass;
  const net = accel - g;
  const thrustToWeight = accel / g;
  const budget = deltaV(vehicle, vehicle.propellantMass_kg);

  // Thrust below weight is not a hard descent, it is a fall with extra steps.
  if (net <= 0) return unflyable(thrustToWeight, budget);

  const entrySpeed = entrySpeedFor(body, vehicle);
  const terminal = terminalVelocity(
    body,
    0,
    mass,
    vehicle.dragCoefficient,
    vehicle.referenceArea_m2
  );

  // Split the target descent time between an unpowered fall and a full-thrust
  // burn. Solving `t_burn·(net + g) = v_entry + g·T` for the burn gives the
  // only split that both fills T and arrives at zero speed.
  let burnTime = (entrySpeed + g * TARGET_DESCENT_S) / accel;
  let coastTime = TARGET_DESCENT_S - burnTime;
  let ignitionSpeed = entrySpeed + g * coastTime;

  if (terminal !== null && ignitionSpeed > terminal) {
    // Drag will not let the fall get that fast, so brake from terminal and
    // give the remaining time back to the coast. Without this the designed
    // start altitude is the one constant-g predicts, which on Venus is five
    // kilometres up and two minutes of falling at 33 m/s.
    ignitionSpeed = terminal;
    burnTime = ignitionSpeed / net;
    coastTime = Math.max(MIN_COAST_S, TARGET_DESCENT_S - burnTime);
  } else if (coastTime < MIN_COAST_S) {
    // Braking alone fills the budget: a low-thrust vehicle on a heavy world.
    // Give it the minimum fall and let the descent run long — the delta-v
    // check below is what decides whether it is flyable at all.
    coastTime = MIN_COAST_S;
    ignitionSpeed = entrySpeed + g * coastTime;
    burnTime = ignitionSpeed / net;
  }

  // Average speed is exact under constant acceleration and conservative once
  // drag has capped the fall, which is the right direction to be wrong in.
  const coastDistance = 0.5 * (entrySpeed + ignitionSpeed) * coastTime;
  const brakingDistance = (ignitionSpeed * ignitionSpeed) / (2 * net);
  const clearance = Math.max(MIN_CLEARANCE_M, vehicle.halfHeight_m * CLEARANCE_HULL_MULTIPLE);

  const startAltitude = coastDistance + brakingDistance + clearance;
  const descentTime = coastTime + burnTime;
  const crossrange = clamp(
    startAltitude * CROSSRANGE_ALTITUDE_FRACTION,
    MIN_CROSSRANGE_M,
    MAX_CROSSRANGE_M
  );

  // Δv = v + g·t_burn: the speed you must remove plus the gravity you fight
  // while removing it. The second term is why a 1.1 T/W vehicle is hopeless.
  const verticalDeltaV = ignitionSpeed * (1 + g / net);
  const lateralDeltaV = LATERAL_DV_FACTOR * (crossrange / descentTime);
  const hoverDeltaV = HOVER_ALLOWANCE_S * g;

  return {
    netDeceleration_ms2: net,
    thrustToWeight,
    entrySpeed_ms: entrySpeed,
    ignitionSpeed_ms: ignitionSpeed,
    coastTime_s: coastTime,
    burnTime_s: burnTime,
    descentTime_s: descentTime,
    startAltitude_m: startAltitude,
    ignitionAltitude_m: brakingDistance + clearance,
    deltaVRequired_ms: verticalDeltaV + lateralDeltaV + hoverDeltaV,
    deltaVBudget_ms: budget,
    crossrange_m: crossrange,
  };
}
