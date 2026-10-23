/**
 * The flight model — the tick loop the whole game is built on.
 *
 * Contact Light supplies the physics specific to spaceflight (altitude-varying
 * gravity, thrust with mass depletion, barometric drag, attitude control) and
 * planck-deterministic supplies the physics generic to rigid bodies (contact,
 * friction, the constraint solver). This file is the join.
 *
 * Everything is a pure function of (initial conditions, seed, input sequence),
 * so a replay is just the input journal. Nothing here touches React, Skia, the
 * DOM or the clock.
 */
import type { CelestialBody } from "../bodies/types";
import { elevationAt, profileWidth, slopeAt, type TerrainProfile } from "../terrain/profile";
import { densityAt, gravityAt } from "../bodies/environment";
import { evaluateLanding, type LandingResult, type TouchdownState } from "../mission/landing";
import type { SurveyLeg } from "../mission/survey";
import { abs, quantiseThrottle, sign } from "../mission/util";
import planck, { cos, sin, seedPhysicsRandom, sqrt } from "./physics";
import { massFlowRate, resolveThrottle, wetMass, type Vehicle } from "./vehicles";

/** Simulation rate. Fixed, integer, and never derived from wall-clock time. */
export const TICK_HZ = 120;
export const DT = 1 / TICK_HZ;

export interface FlightInput {
  /** Requested throttle, 0-1. Quantised and then snapped to an engine band. */
  readonly throttle: number;
  /** Attitude command: -1 left, +1 right, 0 hold. */
  readonly rotate: -1 | 0 | 1;
}

export const IDLE_INPUT: FlightInput = { throttle: 0, rotate: 0 };

/**
 * The seed every mission is flown with.
 *
 * Fixed rather than random: two pilots flying the same mission must be flying
 * the same mission, or the leaderboard is meaningless. It lives here, beside
 * `FlightConfig.seed`, because four things now have to agree on it — the live
 * flight, the solver that sets par, the verifier that re-flies a stored
 * journal, and the expedition certifier that decides whether a derived descent
 * is landable at all. A second copy of this number anywhere would eventually
 * be a different number, and every stored run would read as tampered.
 */
export const DEFAULT_FLIGHT_SEED = 20260915;

export interface FlightConfig {
  readonly body: CelestialBody;
  readonly vehicle: Vehicle;
  /** Starting altitude above the landing surface, m. */
  readonly startAltitude_m: number;
  /** Starting horizontal offset from the target, m. */
  readonly startDownrange_m: number;
  readonly startVelocityX_ms: number;
  /** Negative is descending. */
  readonly startVelocityY_ms: number;
  readonly startAngle_rad: number;
  /** Horizontal position of the landing target, m. */
  readonly targetX_m: number;
  /**
   * The rest of a multi-hop survey, in flight order — every pad after
   * `targetX_m`. Undefined (or empty) for every ordinary single-pad mission,
   * which is what keeps this additive: nothing about a normal descent changes
   * unless this is populated. A clean or hard touchdown on `targetX_m` with
   * waypoints still queued here does not end the flight — the vehicle lifts
   * off again on whatever propellant is left and flies to the next one, and
   * `status` only ever reaches "landed" or "crashed" on the last pad (or on an
   * intermediate crash). See `Flight.recordTouchdown`.
   */
  readonly surveyWaypoints_m?: readonly number[];
  readonly seed: number;
  /**
   * The ground. When omitted the surface is flat, which is what the tutorial
   * and the unit tests want; real missions supply an elevation profile.
   */
  readonly terrain?: TerrainProfile;
}

export type FlightStatus = "flying" | "landed" | "crashed";

export interface FlightState {
  readonly tick: number;
  readonly time_s: number;
  readonly altitude_m: number;
  readonly downrange_m: number;
  readonly velocityX_ms: number;
  readonly velocityY_ms: number;
  readonly speed_ms: number;
  readonly angle_rad: number;
  readonly angularVelocity_rads: number;
  readonly propellant_kg: number;
  readonly mass_kg: number;
  /** Throttle actually delivered after band snapping. */
  readonly throttle: number;
  readonly thrust_N: number;
  readonly gravity_ms2: number;
  readonly density_kgm3: number;
  readonly status: FlightStatus;
  readonly landing: LandingResult | null;
  readonly touchdown: TouchdownState | null;
}

/**
 * A single descent.
 *
 * Construct, feed inputs one per tick, read the state. Two instances built
 * from the same config and fed the same inputs produce bit-identical results
 * on any platform.
 */
export class Flight {
  private readonly world: planck.World;
  private readonly lander: planck.Body;
  private readonly config: FlightConfig;

  private tick = 0;
  private propellant_kg: number;
  private throttle = 0;
  private thrust_N = 0;
  private status: FlightStatus = "flying";
  private landing: LandingResult | null = null;
  private touchdown: TouchdownState | null = null;
  private contactSeen = false;

  /** The pad this leg is actually flying to right now. Changes mid-flight on a survey. */
  private activeTargetX_m: number;
  /** Pads still queued after the current one, for a multi-hop survey. */
  private readonly remainingWaypoints_m: number[];
  /** Every intermediate leg completed so far — the final leg lives in `landing`/`touchdown` instead. */
  private readonly legHistory: SurveyLeg[] = [];

  constructor(config: FlightConfig) {
    this.config = config;
    this.propellant_kg = config.vehicle.propellantMass_kg;
    this.activeTargetX_m = config.targetX_m;
    this.remainingWaypoints_m = config.surveyWaypoints_m ? [...config.surveyWaypoints_m] : [];

    seedPhysicsRandom(config.seed);

    // World gravity is zero: gravity varies with altitude here, so it is
    // applied as an explicit force each tick rather than as a constant.
    this.world = new planck.World({ x: 0, y: 0 });

    // The ground. A terrain profile becomes a planck chain shape — one
    // straight segment per sample — so the collision surface and the drawn
    // surface are the same geometry and the lander cannot touch down above or
    // below what the player sees.
    const ground = this.world.createBody();
    if (config.terrain) {
      const profile = config.terrain;
      const vertices = profile.elevations_m.map((elevation, index) => ({
        x: index * profile.sampleSpacing_m,
        y: elevation,
      }));
      ground.createFixture(new planck.Chain(vertices, false), {
        friction: 0.9,
        restitution: 0,
      });
      // Walls at each end so a drifting lander cannot fall off the world.
      const width = profileWidth(profile);
      ground.createFixture(
        new planck.Edge({ x: 0, y: 0 }, { x: 0, y: 100_000 }),
        { friction: 0.2 }
      );
      ground.createFixture(
        new planck.Edge({ x: width, y: 0 }, { x: width, y: 100_000 }),
        { friction: 0.2 }
      );
    } else {
      ground.createFixture(new planck.Edge({ x: -100_000, y: 0 }, { x: 100_000, y: 0 }), {
        friction: 0.9,
        restitution: 0,
      });
    }

    const v = config.vehicle;
    this.lander = this.world.createDynamicBody({
      // Config altitudes are pad clearance above the surface; planck tracks the
      // body centre, so offset by half the vehicle height.
      position: {
        x: config.startDownrange_m,
        y:
          config.startAltitude_m +
          v.halfHeight_m +
          (config.terrain ? elevationAt(config.terrain, config.startDownrange_m) : 0),
      },
      angle: config.startAngle_rad,
      linearVelocity: { x: config.startVelocityX_ms, y: config.startVelocityY_ms },
      // Descent speeds are high and the tick is 1/120 s; without continuous
      // collision detection a fast lander tunnels straight through the ground.
      bullet: true,
    });
    this.lander.createFixture(new planck.Box(v.halfWidth_m, v.halfHeight_m), {
      density: 1,
      friction: 0.8,
      restitution: 0.05,
    });
    this.applyMass();

    this.world.on("begin-contact", () => {
      if (!this.contactSeen) this.recordTouchdown();
    });
  }

  /**
   * Height of the landing pads above the surface, m.
   *
   * The physics body is tracked by its centre; a pilot reads altitude as
   * clearance under the feet, and that is what reaches zero at touchdown.
   */
  private padAltitude(): number {
    const position = this.lander.getPosition();
    return position.y - this.config.vehicle.halfHeight_m - this.groundHeightAt(position.x);
  }

  /** Terrain elevation directly beneath a horizontal position, m. */
  private groundHeightAt(x: number): number {
    return this.config.terrain ? elevationAt(this.config.terrain, x) : 0;
  }

  /** Current mass, kg: structure plus whatever propellant is left. */
  private currentMass(): number {
    return this.config.vehicle.dryMass_kg + this.propellant_kg;
  }

  /**
   * Push the current mass into the rigid body.
   *
   * Mass falls as propellant burns, which is why the same throttle setting
   * accelerates harder as the tank empties. Modelling this is the difference
   * between a lander that feels real and one that feels like a platformer.
   */
  private applyMass(): void {
    this.lander.setMassData({
      mass: this.currentMass(),
      center: planck.Vec2(0, 0),
      I: this.config.vehicle.momentOfInertia_kgm2,
    });
  }

  private recordTouchdown(): void {
    this.contactSeen = true;
    const velocity = this.lander.getLinearVelocity();
    const state: TouchdownState = {
      // Positive = descending, which is how a pilot reads a rate of descent.
      verticalSpeed_ms: -velocity.y,
      horizontalSpeed_ms: abs(velocity.x),
      tilt_rad: this.lander.getAngle(),
      slope_rad: this.config.terrain
        ? slopeAt(this.config.terrain, this.lander.getPosition().x)
        : 0,
    };
    const landing = evaluateLanding(state, this.config.vehicle.gear);

    // A survey's tank is shared across every hop: a touchdown that did not
    // destroy the vehicle, with pads still queued, is a completed leg rather
    // than the end of the flight. Record it, re-arm contact detection for the
    // next pad, and leave `status` at "flying" — nothing below this branch
    // runs, so the vehicle is back in play on whatever propellant is left.
    if (landing.grade !== "crash" && this.remainingWaypoints_m.length > 0) {
      this.legHistory.push({
        waypointName: "",
        targetX_m: this.activeTargetX_m,
        grade: landing.grade,
        touchdown: state,
        distanceFromTarget_m: abs(this.lander.getPosition().x - this.activeTargetX_m),
      });
      this.activeTargetX_m = this.remainingWaypoints_m.shift() as number;
      this.contactSeen = false;
      return;
    }

    this.touchdown = state;
    this.landing = landing;
    this.status = landing.grade === "crash" ? "crashed" : "landed";
  }

  /** Advance one tick. Inputs after the flight ends are ignored. */
  step(input: FlightInput): void {
    if (this.status !== "flying") return;

    const { body, vehicle } = this.config;
    const velocity = this.lander.getLinearVelocity();
    const altitude = this.padAltitude();

    // --- Thrust -----------------------------------------------------------
    const requested = quantiseThrottle(input.throttle);
    const available = this.propellant_kg > 0 ? resolveThrottle(vehicle, requested) : 0;
    this.throttle = available;
    this.thrust_N = available * vehicle.maxThrust_N;

    if (this.thrust_N > 0) {
      const burn = massFlowRate(vehicle, this.thrust_N) * DT;
      if (burn >= this.propellant_kg) {
        // Partial tick on the last of the propellant, then flame-out.
        const fraction = this.propellant_kg / burn;
        this.thrust_N = this.thrust_N * fraction;
        this.propellant_kg = 0;
      } else {
        this.propellant_kg -= burn;
      }
      this.applyMass();

      // Thrust acts along the vehicle's own up axis: angle 0 is upright.
      const angle = this.lander.getAngle();
      this.lander.applyForceToCenter(
        planck.Vec2(-sin(angle) * this.thrust_N, cos(angle) * this.thrust_N),
        true
      );
    }

    // --- Gravity ----------------------------------------------------------
    const g = gravityAt(body, altitude);
    this.lander.applyForceToCenter(planck.Vec2(0, -g * this.currentMass()), true);

    // --- Drag -------------------------------------------------------------
    const speed = sqrt(velocity.x * velocity.x + velocity.y * velocity.y);
    const rho = densityAt(body, altitude);
    if (rho > 0 && speed > 0) {
      const magnitude =
        0.5 * rho * speed * speed * vehicle.dragCoefficient * vehicle.referenceArea_m2;
      this.lander.applyForceToCenter(
        planck.Vec2((-velocity.x / speed) * magnitude, (-velocity.y / speed) * magnitude),
        true
      );
    }

    // --- Attitude ---------------------------------------------------------
    if (input.rotate !== 0) {
      this.lander.applyTorque(-sign(input.rotate) * vehicle.rcsTorque_Nm, true);
    } else if (rho > 0) {
      // Aerodynamic damping only exists where there is air to damp against.
      this.lander.applyTorque(
        -this.lander.getAngularVelocity() * vehicle.rcsTorque_Nm * 0.02,
        true
      );
    }

    this.world.step(DT);
    this.tick += 1;
  }

  getState(): FlightState {
    const position = this.lander.getPosition();
    const velocity = this.lander.getLinearVelocity();
    const { body } = this.config;
    const altitude = this.padAltitude();
    return {
      tick: this.tick,
      time_s: this.tick * DT,
      altitude_m: altitude,
      downrange_m: position.x,
      velocityX_ms: velocity.x,
      velocityY_ms: velocity.y,
      speed_ms: sqrt(velocity.x * velocity.x + velocity.y * velocity.y),
      angle_rad: this.lander.getAngle(),
      angularVelocity_rads: this.lander.getAngularVelocity(),
      propellant_kg: this.propellant_kg,
      mass_kg: this.currentMass(),
      throttle: this.throttle,
      thrust_N: this.thrust_N,
      gravity_ms2: gravityAt(body, altitude),
      density_kgm3: densityAt(body, altitude),
      status: this.status,
      landing: this.landing,
      touchdown: this.touchdown,
    };
  }

  /** Distance from the landing target at the current position, m. */
  distanceFromTarget_m(): number {
    return abs(this.lander.getPosition().x - this.activeTargetX_m);
  }

  /** The pad this leg is flying to right now. For a survey this moves as hops complete. */
  currentTargetX_m(): number {
    return this.activeTargetX_m;
  }

  /**
   * Every leg of a survey, oldest first — the intermediate hops already
   * recorded plus the one still in progress or just concluded. Empty for a
   * mission with no `surveyWaypoints_m` until the single pad is reached, at
   * which point it holds exactly that one leg. `waypointName` is always ""
   * here: the physics layer only ever sees pad positions, not names — the
   * caller zips names in by index against the waypoint list it supplied.
   */
  surveyLegs(): readonly SurveyLeg[] {
    if (!this.touchdown || !this.landing) return this.legHistory;
    return [
      ...this.legHistory,
      {
        waypointName: "",
        targetX_m: this.activeTargetX_m,
        grade: this.landing.grade,
        touchdown: this.touchdown,
        distanceFromTarget_m: abs(this.lander.getPosition().x - this.activeTargetX_m),
      },
    ];
  }

  /** Propellant consumed so far, kg. */
  propellantUsed_kg(): number {
    return this.config.vehicle.propellantMass_kg - this.propellant_kg;
  }

  /** Initial all-up mass, kg. */
  initialMass_kg(): number {
    return wetMass(this.config.vehicle);
  }

  /** Terrain elevation under the lander right now, m. Used by the renderer. */
  groundBeneath_m(): number {
    return this.groundHeightAt(this.lander.getPosition().x);
  }

  /** Ground slope under the lander right now, radians. */
  slopeBeneath_rad(): number {
    return this.config.terrain ? slopeAt(this.config.terrain, this.lander.getPosition().x) : 0;
  }
}

/**
 * Run a whole flight from a fixed input sequence.
 *
 * This is the replay primitive and the solver's evaluation function: give it a
 * journal, get the final state. Inputs run out => the vehicle coasts.
 */
export function runFlight(
  config: FlightConfig,
  inputs: readonly FlightInput[],
  maxTicks = 60 * TICK_HZ
): FlightState {
  const flight = new Flight(config);
  for (let i = 0; i < maxTicks; i++) {
    const state = flight.getState();
    if (state.status !== "flying") break;
    flight.step(inputs[i] ?? IDLE_INPUT);
  }
  return flight.getState();
}
