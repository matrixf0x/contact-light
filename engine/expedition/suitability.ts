/**
 * Can this spacecraft land on this world?
 *
 * The answer is usually no, and the reasons are the most interesting content
 * in the catalogue. An Apollo LM cannot land on Mars — its descent engine
 * produces 45 kN and the vehicle weighs 56 kN there, so it cannot hold itself
 * up. A Falcon 9 first stage cannot hover on Earth, because one Merlin at its
 * 40 % floor already out-pushes the stage's own weight. Both of those are real
 * facts about real hardware, and both fall out of the numbers rather than being
 * written down anywhere.
 *
 * So the atlas does not hide the pairings that fail. It lists them with the
 * arithmetic that condemns them, which is the only part of this game that
 * teaches orbital mechanics without a tutorial.
 */
import type { CelestialBody } from "../bodies/types";
import { densityAt, escapeVelocity, terminalVelocity } from "../bodies/environment";
import { clamp } from "../mission/util";
import { wetMass, type Vehicle } from "../sim/vehicles";
import { descentProfileFor, MIN_ESCAPE_VELOCITY_MS } from "./descent";
import type { DescentProfile, SuitabilityVerdict, VehicleSuitability } from "./types";

/**
 * Least thrust-to-weight worth flying.
 *
 * Exactly 1.0 hovers and never slows down; the braking term `g/net` goes to
 * infinity as T/W approaches one, so the delta-v check would reject these
 * anyway. Naming a floor gives the screen a straight answer instead of a
 * number with fourteen digits in it.
 */
const MIN_THRUST_TO_WEIGHT = 1.12;

/**
 * Most of the tank the ideal descent may consume.
 *
 * Above this there is no room for the pilot to be human. The remaining
 * quarter is not slack in the physics, it is the difference between a descent
 * the solver can fly and one a person can.
 */
const MAX_BUDGET_FRACTION = 0.72;

/**
 * A descent longer than this does not finish inside the simulation window.
 *
 * Exported because `par.ts` reuses it as a hard scope limit (the flight loop
 * will not run forever), as distinct from `MAX_BUDGET_FRACTION` below, which
 * is a roster-recommendation margin rather than a physical one.
 */
export const MAX_DESCENT_S = 130;

/**
 * Fastest the braking burn may open at, m/s.
 *
 * Above this the descent is an atmospheric entry, not a landing: it needs a
 * heat shield, a drogue, a parachute and aerodynamic attitude control, and
 * Contact Light models the terminal phase only. Earth is the pairing this
 * excludes — a Falcon 9 stage would reach 250 m/s falling the five kilometres
 * the kinematics ask for, and every real Earth landing starts with an entry
 * burn this game does not simulate.
 *
 * Exported for the same reason as `MAX_DESCENT_S`: this is a scope limit
 * (the game does not model an entry phase), not a margin-for-humans one.
 */
export const MAX_IGNITION_SPEED_MS = 180;

/** Below this thrust-to-weight every correction costs altitude you do not have. */
const TIGHT_THRUST_TO_WEIGHT = 1.5;

/** Below this delta-v margin the descent has no room for a second attempt. */
const TIGHT_DELTAV_MARGIN = 0.45;

/** Air this dense shoves a lander around as much as it slows it. */
const THICK_AIR_KGM3 = 1;

/**
 * Terminal velocity within this multiple of the gear rating counts as help.
 *
 * Titan is the case: a Surveyor falls at 6.1 m/s through 5.4 kg/m³ of cold
 * nitrogen against gear rated for 4.3, so the atmosphere has done all but the
 * last of the braking. Calling that "thick air fights you" would be true and
 * useless.
 */
const NEAR_GEAR_TERMINAL_MULTIPLE = 3;

/** Surface this hot has no thermal model in this build, and the UI must say so. */
const HOT_SURFACE_K = 600;

/** Weights of the analytic challenge index. They sum to one. */
const CHALLENGE_WEIGHTS = {
  propellant: 0.42,
  thrust: 0.24,
  hover: 0.14,
  gear: 0.1,
  air: 0.1,
} as const;

/** Lowest throttle the engine will hold, as a fraction of maximum thrust. */
export function minimumThrottle(vehicle: Vehicle): number {
  let lowest = 1;
  for (const band of vehicle.throttleBands) {
    if (band.min < lowest) lowest = band.min;
  }
  return lowest;
}

/**
 * True when the engine can actually be held at this setting.
 *
 * `minimumThrottle` is not the whole answer, because a band minimum is only a
 * floor when there is one band. The Apollo LM descent engine has two — 10-60 %
 * and 92.5-100 % — and the region between them is a real lockout that
 * `resolveThrottle` snaps a request out of, exactly as the throat of the real
 * engine did. A pairing whose hover setting lands in that gap cannot hold
 * station however far above the floor the number looks, so asking "is it above
 * the floor?" would tell the player the opposite of the truth.
 */
export function canHoldThrottle(vehicle: Vehicle, fraction: number): boolean {
  for (const band of vehicle.throttleBands) {
    if (fraction >= band.min && fraction <= band.max) return true;
  }
  return false;
}

/**
 * The forbidden region a setting falls inside, or null when it is holdable or
 * simply below the floor.
 *
 * Both edges are returned because both are what a note has to name: the top of
 * the band underneath is the most thrust you can hold, and the bottom of the
 * band above is the least you can step up to.
 */
export function throttleLockout(
  vehicle: Vehicle,
  fraction: number
): { readonly below: number; readonly above: number } | null {
  if (canHoldThrottle(vehicle, fraction)) return null;

  let below = -Infinity;
  let above = Infinity;
  for (const band of vehicle.throttleBands) {
    if (band.max < fraction && band.max > below) below = band.max;
    if (band.min > fraction && band.min < above) above = band.min;
  }
  if (below === -Infinity || above === Infinity) return null;
  return { below, above };
}

/**
 * Why a setting cannot be held, phrased for a note — or null when it can.
 *
 * Two different facts wear the same verdict: a setting under the floor, and a
 * setting inside a restriction band. Telling a player "the engine will not go
 * below 10 %" about a 60 % hover would be arithmetic they can see is wrong.
 */
function throttleObstruction(vehicle: Vehicle, fraction: number): string | null {
  const lockout = throttleLockout(vehicle, fraction);
  if (lockout) {
    return `this engine is locked out between ${pct(lockout.below)} and ${pct(
      lockout.above
    )} — a real restriction band, not a rounding`;
  }
  if (!canHoldThrottle(vehicle, fraction)) {
    return `the engine will not go below ${pct(minimumThrottle(vehicle))}`;
  }
  return null;
}

/**
 * A throttle fraction as a percentage.
 *
 * Sub-one-per-cent settings keep two decimals: a Falcon 9 stage needs 0.45 % to
 * hover on Enceladus, and a note reading "needs 0 %" hides the whole point.
 */
function pct(fraction: number): string {
  return `${(fraction * 100).toFixed(fraction < 0.01 ? 2 : 0)}%`;
}

/**
 * Throttle fraction needed to hold station, at a given mass.
 *
 * Worth asking twice. At ignition the vehicle is heavy and hovering is easy;
 * by touchdown it is dry and the same engine at the same setting is throwing
 * it back up. A vehicle that can hover full and not empty is a specific and
 * nasty surprise, so the notes call it out.
 */
export function hoverThrottle(body: CelestialBody, vehicle: Vehicle, mass_kg: number): number {
  return (mass_kg * body.surfaceGravity_ms2) / vehicle.maxThrust_N;
}

/** Assess one pairing. Cheap enough to call for the whole catalogue on a keypress. */
export function assessSuitability(body: CelestialBody, vehicle: Vehicle): VehicleSuitability {
  const descent = descentProfileFor(body, vehicle);
  const wet = wetMass(vehicle);
  const minThrottle = minimumThrottle(vehicle);
  const hoverWet = hoverThrottle(body, vehicle, wet);
  const hoverDry = hoverThrottle(body, vehicle, vehicle.dryMass_kg);
  // Band-aware, not floor-aware: see `canHoldThrottle`. An Apollo LM on Io
  // needs 60.2 % to hold station and its engine stops at 60 %, which the floor
  // comparison alone would have called comfortable.
  const canHover = canHoldThrottle(vehicle, hoverWet);
  const surfaceDensity = densityAt(body, 0);
  const terminal = terminalVelocity(
    body,
    0,
    wet,
    vehicle.dragCoefficient,
    vehicle.referenceArea_m2
  );
  const escape = escapeVelocity(body);
  const margin =
    descent.deltaVBudget_ms > 0 && isFinite(descent.deltaVRequired_ms)
      ? clamp(1 - descent.deltaVRequired_ms / descent.deltaVBudget_ms, 0, 1)
      : 0;

  const notes: string[] = [];
  let verdict: SuitabilityVerdict = "viable";
  let headline = "";

  // --- the disqualifiers, most fundamental first -------------------------
  if (escape < MIN_ESCAPE_VELOCITY_MS) {
    verdict = "impossible";
    headline = `Escape velocity is ${escape.toFixed(2)} m/s — this is an anchoring problem, not a landing`;
    notes.push(
      `A touchdown slower than ${escape.toFixed(2)} m/s is the only kind that stays down, and a touchdown faster than it is a departure. Real missions used harpoons and hold-down thrusters here.`
    );
    notes.push("Contact Light models neither yet, so this body is listed but not flyable.");
  } else if (descent.thrustToWeight < MIN_THRUST_TO_WEIGHT) {
    verdict = "impossible";
    const weight = wet * body.surfaceGravity_ms2;
    headline = `Thrust-to-weight ${descent.thrustToWeight.toFixed(2)} — it cannot hold itself up here`;
    notes.push(
      `${(vehicle.maxThrust_N / 1000).toFixed(1)} kN of thrust against ${(weight / 1000).toFixed(1)} kN of weight. Full throttle still falls.`
    );
  } else if (descent.deltaVRequired_ms > descent.deltaVBudget_ms * MAX_BUDGET_FRACTION) {
    verdict = "impossible";
    headline = `Needs ${descent.deltaVRequired_ms.toFixed(0)} m/s of delta-v and carries ${descent.deltaVBudget_ms.toFixed(0)}`;
    notes.push(
      `The braking burn alone runs ${descent.burnTime_s.toFixed(0)} s at full thrust, and gravity takes back ${(
        body.surfaceGravity_ms2 * descent.burnTime_s
      ).toFixed(0)} m/s of it while the engine works.`
    );
  } else if (descent.descentTime_s > MAX_DESCENT_S) {
    verdict = "impossible";
    headline = `The descent runs ${descent.descentTime_s.toFixed(0)} s — longer than a flight this build will simulate`;
    notes.push(
      "Low thrust against high gravity: the burn dominates the flight and never finishes inside the simulation window."
    );
  } else if (descent.ignitionSpeed_ms > MAX_IGNITION_SPEED_MS) {
    verdict = "impossible";
    headline = `The fall reaches ${descent.ignitionSpeed_ms.toFixed(0)} m/s — that is an entry, not a landing`;
    notes.push(
      `Gravity of ${body.surfaceGravity_ms2.toFixed(2)} m/s² and ${
        surfaceDensity > 0 ? `${surfaceDensity.toFixed(2)} kg/m³ of air` : "no air"
      } put the start of the braking burn ${descent.startAltitude_m.toFixed(
        0
      )} m up and moving fast enough to need a heat shield, a parachute and aerodynamic attitude control.`
    );
    notes.push("Contact Light simulates the terminal phase only, so this pairing is out of scope.");
  }

  if (verdict === "impossible") {
    return {
      bodyId: body.id,
      vehicleId: vehicle.id,
      verdict,
      headline,
      notes,
      hoverThrottle: hoverWet,
      minThrottle,
      canHover,
      deltaVMargin: margin,
      terminalVelocity_ms: terminal,
      challenge: 1,
      descent,
    };
  }

  // --- flyable, so say what it will do to you ----------------------------
  if (!canHover) {
    verdict = "hazardous";
    notes.push(
      `It cannot hover. Holding station needs ${pct(hoverWet)} throttle and ${throttleObstruction(
        vehicle,
        hoverWet
      )} — tap the throttle, never hold it.`
    );
  } else if (!canHoldThrottle(vehicle, hoverDry)) {
    notes.push(
      `It can hover full and not empty: hover needs ${pct(hoverWet)} now and ${pct(
        hoverDry
      )} by touchdown, and ${throttleObstruction(
        vehicle,
        hoverDry
      )}. The last few seconds will push you back up.`
    );
  }

  if (descent.thrustToWeight < TIGHT_THRUST_TO_WEIGHT) {
    verdict = "hazardous";
    notes.push(
      `Braking authority is ${descent.netDeceleration_ms2.toFixed(2)} m/s² — a tenth of what you would get on the Moon. Every second of hesitation is metres you cannot buy back.`
    );
  }

  if (margin < TIGHT_DELTAV_MARGIN) {
    verdict = "hazardous";
    notes.push(
      `Delta-v margin ${(margin * 100).toFixed(0)}%: ${descent.deltaVRequired_ms.toFixed(0)} m/s needed of ${descent.deltaVBudget_ms.toFixed(0)} carried. There is no second approach.`
    );
  }

  // What the air will and will not do for you, in the units the pilot is
  // already reading. Ordered by how much help it is, because "terminal
  // velocity is under the gear rating" and "terminal velocity is forty times
  // the gear rating" are opposite pieces of advice about the same descent.
  if (terminal !== null) {
    if (terminal <= vehicle.gear.maxVerticalSpeed_ms) {
      notes.push(
        `Terminal velocity is ${terminal.toFixed(1)} m/s against a ${vehicle.gear.maxVerticalSpeed_ms} m/s gear rating — the air alone would land it. Your job is the pad, not the speed.`
      );
    } else if (terminal <= vehicle.gear.maxVerticalSpeed_ms * NEAR_GEAR_TERMINAL_MULTIPLE) {
      notes.push(
        `The air gets you most of the way: terminal velocity ${terminal.toFixed(
          1
        )} m/s against a ${vehicle.gear.maxVerticalSpeed_ms} m/s gear rating. A short burn finishes the job.`
      );
    } else if (surfaceDensity >= THICK_AIR_KGM3) {
      notes.push(
        `${surfaceDensity.toFixed(1)} kg/m³ of ${
          body.atmosphere?.composition ?? "air"
        }: drag does much of the braking and fights every correction you make.`
      );
    } else {
      notes.push(
        `${body.atmosphere?.surfacePressure_Pa ?? 0} Pa of ${
          body.atmosphere?.composition ?? "air"
        }: enough to shove you around, nowhere near enough to slow you down — terminal velocity is still ${terminal.toFixed(
          0
        )} m/s.`
      );
    }
  }

  if (body.surfaceTemperature_K >= HOT_SURFACE_K) {
    notes.push(
      `Surface at ${body.surfaceTemperature_K} K. There is no thermal model in this build, so the heat is context rather than a clock — the real vehicle would not survive the wait.`
    );
  }

  if (body.quality !== "measured") {
    notes.push(
      `Body data is ${body.quality}, not measured directly: ${body.source}. The numbers you are flying against carry real uncertainty.`
    );
  }

  if (headline === "") {
    headline =
      verdict === "hazardous"
        ? `Flyable, with ${(margin * 100).toFixed(0)}% delta-v margin and a constraint to respect`
        : `Comfortable: T/W ${descent.thrustToWeight.toFixed(2)}, ${(margin * 100).toFixed(0)}% delta-v margin`;
  }

  return {
    bodyId: body.id,
    vehicleId: vehicle.id,
    verdict,
    headline,
    notes,
    hoverThrottle: hoverWet,
    minThrottle,
    canHover,
    deltaVMargin: margin,
    terminalVelocity_ms: terminal,
    challenge: challengeIndex(descent, margin, canHover, vehicle, surfaceDensity),
    descent,
  };
}

/**
 * Analytic difficulty, 0 to 1.
 *
 * Not the difficulty metric of record — that is the solver's `margin`, and it
 * is measured rather than weighted. This one exists because ordering the atlas
 * by the real metric would mean solving a hundred and thirty-five descents
 * before the first row appears. Every term is a quantity a pilot can feel.
 */
function challengeIndex(
  descent: DescentProfile,
  margin: number,
  canHover: boolean,
  vehicle: Vehicle,
  surfaceDensity: number
): number {
  const propellant = 1 - margin;
  const thrust = clamp((2.6 - descent.thrustToWeight) / 1.6, 0, 1);
  const hover = canHover ? 0 : 1;
  const gear = clamp((3.5 - vehicle.gear.maxVerticalSpeed_ms) / 2.5, 0, 1);
  const air = clamp(surfaceDensity / 10, 0, 1);

  return clamp(
    propellant * CHALLENGE_WEIGHTS.propellant +
      thrust * CHALLENGE_WEIGHTS.thrust +
      hover * CHALLENGE_WEIGHTS.hover +
      gear * CHALLENGE_WEIGHTS.gear +
      air * CHALLENGE_WEIGHTS.air,
    0,
    1
  );
}
