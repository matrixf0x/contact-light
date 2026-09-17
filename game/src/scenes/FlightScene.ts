/**
 * The game.
 *
 * Runs the deterministic simulation at a fixed 120 Hz and draws whatever the
 * last tick produced, decoupled from the display refresh rate. That separation
 * is what lets a 60 Hz phone, a 144 Hz monitor and a headless verification run
 * on the server all produce the identical trajectory from identical inputs.
 */
import Phaser from "phaser";

import { Flight, DT, TICK_HZ, type FlightInput, type FlightState } from "@engine/sim/flight";
import { recordRun } from "@engine/replay/record";
import { elevationAt } from "@engine/terrain/profile";
import { flightConfigFor } from "../data/flightConfig";
import { getSolution } from "../data/solutions";
import { saveRun } from "../store/flightLog";
import { Controls } from "../input/Controls";
import { Hud } from "../render/Hud";
import { LanderView } from "../render/LanderView";
import { Starfield } from "../render/Starfield";
import { TerrainView } from "../render/TerrainView";
import { getMission, type Mission } from "../data/missions";
import { teardownOnShutdown } from "./lifecycle";

/**
 * Camera framing.
 *
 * One world space, in pixels, with the camera scrolling in both axes so the
 * lander stays put on screen and the terrain moves past it. Zoom varies only
 * a little: a lander that shrinks to a pixel at altitude is unreadable, and
 * the altitude number already tells you how high you are.
 */
const SCALE_MIN = 1.2;
const SCALE_MAX = 6.5;
/** Minimum scale the vehicle itself is drawn at, so it never becomes a dot. */
const VEHICLE_SCALE_FLOOR = 2.8;
/** Where the lander sits vertically on screen, as a fraction of height. */
const LANDER_SCREEN_Y = 0.38;

export class FlightScene extends Phaser.Scene {
  private mission!: Mission;
  private flight!: Flight;
  private controls!: Controls;

  private starfield!: Starfield;
  private terrainView!: TerrainView;
  private landerView!: LanderView;
  private overlay!: Phaser.GameObjects.Graphics;
  private hud!: Hud;

  /** Leftover real time not yet consumed by a fixed tick. */
  private accumulator = 0;
  private metresToPixels = SCALE_MIN;
  /** Journal of every input, which is all a replay needs. */
  private readonly journal: FlightInput[] = [];

  constructor() {
    super({ key: "Flight" });
  }

  init(data: { missionId: string }): void {
    this.mission = getMission(data.missionId);
  }

  create(): void {
    const m = this.mission;

    // Phaser never calls `shutdown` by itself — see ./lifecycle.
    teardownOnShutdown(this, () => this.shutdown());

    // The identical config the solver and the verifier use. Building it here
    // by hand is how a run becomes unverifiable: one field out of step and the
    // stored journal replays to a different hash.
    this.journal.length = 0;
    this.flight = new Flight(flightConfigFor(m));

    this.starfield = new Starfield(this, m.body, 7);
    this.terrainView = new TerrainView(this, m.terrain, m.body);
    this.landerView = new LanderView(this, m.vehicle);
    this.overlay = this.add.graphics().setDepth(5);
    this.hud = new Hud(this, m.vehicle, m.body, m.site);
    this.controls = new Controls(this);

    this.cameras.main.setBackgroundColor(0x05070c);

    this.input.keyboard!.on("keydown-R", () => this.scene.restart({ missionId: m.id }));
    this.input.keyboard!.on("keydown-ESC", () => this.scene.start("Menu"));
  }

  update(_time: number, deltaMs: number): void {
    const state = this.stepSimulation(deltaMs);
    this.render(state);

    if (state.status !== "flying") {
      this.finish();
    }
  }

  /**
   * Store the run, then hand it to the results screen.
   *
   * The journal is recorded here rather than reconstructed later because this
   * is the only place the actual inputs exist. Everything downstream — the
   * result, the debrief, the flight log, and eventually a leaderboard
   * submission — works from the record, so they all agree by construction.
   */
  private finish(): void {
    const mission = this.mission;
    const solution = getSolution(mission);
    const record = recordRun(
      { missionId: mission.id, recordedAt_ms: Date.now() },
      flightConfigFor(mission),
      this.journal,
      solution.parPropellantRemaining_kg
    );
    saveRun(record);

    this.scene.start("Result", { missionId: mission.id, record });
  }

  /**
   * Advance the sim in whole fixed ticks.
   *
   * The renderer may run at any rate; the simulation only ever advances in
   * 1/120 s steps. A long frame runs several ticks, a short one runs none.
   * Capped so a background tab does not return and run thousands of ticks.
   */
  private stepSimulation(deltaMs: number): FlightState {
    const flight = this.flight;
    if (flight.getState().status !== "flying") return flight.getState();

    this.accumulator += Math.min(deltaMs / 1000, 0.25);

    let ticks = 0;
    const maxTicksPerFrame = TICK_HZ / 4;
    while (this.accumulator >= DT && ticks < maxTicksPerFrame) {
      const input = this.controls.read(DT);
      this.journal.push(input);
      flight.step(input);
      this.accumulator -= DT;
      ticks += 1;
      if (flight.getState().status !== "flying") break;
    }

    return flight.getState();
  }

  private render(state: FlightState): void {
    const width = this.scale.width;
    const height = this.scale.height;
    const camera = this.cameras.main;

    // Frame so the ground stays on screen: pick the scale that puts the
    // surface a little over half a screen below the vehicle, then zoom in as
    // the gap closes. Seeing where you are going matters more than seeing
    // how high the number is — the altimeter already says that.
    const targetScale = Phaser.Math.Clamp(
      (height * 0.5) / Math.max(state.altitude_m, 25),
      SCALE_MIN,
      SCALE_MAX
    );
    this.metresToPixels += (targetScale - this.metresToPixels) * 0.05;
    const scale = this.metresToPixels;

    // World space: x right, y up in metres, converted to Phaser pixels where
    // y grows downward. Everything — terrain, pad, guides, lander — lives here,
    // so the camera moves all of it together and nothing can drift apart.
    const groundUnder = elevationAt(this.mission.terrain, state.downrange_m);
    const landerWorldX = state.downrange_m * scale;
    const landerWorldY =
      -(groundUnder + state.altitude_m + this.mission.vehicle.halfHeight_m) * scale;

    camera.scrollX = landerWorldX - width * 0.5;
    camera.scrollY = landerWorldY - height * LANDER_SCREEN_Y;

    this.starfield.draw(width, height);
    this.terrainView.draw(camera, scale, 0);

    this.overlay.clear();
    this.terrainView.drawPad(
      this.overlay,
      this.mission.targetX_m,
      this.mission.vehicle.gear.span_m * 2.4,
      scale,
      0
    );
    this.drawGuides(state, landerWorldX, landerWorldY, scale);

    this.landerView.draw(
      landerWorldX,
      landerWorldY,
      state.angle_rad,
      state.throttle,
      Math.max(scale, VEHICLE_SCALE_FLOOR),
      state.density_kgm3,
      state.time_s
    );

    this.hud.update(state, this.flight.distanceFromTarget_m(), width, height);
  }

  /**
   * The three marks that make this learnable rather than infuriating:
   * where you are going, where the ground is, and where the pad is.
   */
  private drawGuides(
    state: FlightState,
    landerWorldX: number,
    landerWorldY: number,
    scale: number
  ): void {
    const g = this.overlay;

    // Velocity vector — the direction you are actually travelling, which is
    // rarely the direction you are pointing.
    const speed = Math.hypot(state.velocityX_ms, state.velocityY_ms);
    if (speed > 0.2) {
      const seconds = 2;
      g.lineStyle(2, 0x5fe0a8, 0.8);
      g.beginPath();
      g.moveTo(landerWorldX, landerWorldY);
      g.lineTo(
        landerWorldX + state.velocityX_ms * seconds * scale,
        landerWorldY - state.velocityY_ms * seconds * scale
      );
      g.strokePath();
    }

    // Predicted impact point if you cut the engine now — the "if you do
    // nothing" marker. Solves h + v·t - ½g·t² = 0 for t.
    if (state.altitude_m > 0.5) {
      const g0 = state.gravity_ms2;
      const v = state.velocityY_ms;
      const h = state.altitude_m;
      const disc = v * v + 2 * g0 * h;
      if (disc > 0) {
        const t = (v + Math.sqrt(disc)) / g0;
        if (t > 0 && t < 180) {
          const impactX = state.downrange_m + state.velocityX_ms * t;
          const impactY = -elevationAt(this.mission.terrain, impactX) * scale;
          g.lineStyle(2, 0xff6b5e, 0.7);
          g.strokeCircle(impactX * scale, impactY, 8);
          g.lineStyle(1, 0xff6b5e, 0.35);
          g.beginPath();
          g.moveTo(landerWorldX, landerWorldY);
          g.lineTo(impactX * scale, impactY);
          g.strokePath();
        }
      }
    }
  }

  shutdown(): void {
    this.controls?.destroy();
    this.starfield?.destroy();
    this.terrainView?.destroy();
    this.landerView?.destroy();
    this.hud?.destroy();
    this.overlay?.destroy();
  }
}
