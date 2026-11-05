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
import { ContingencyRun, type ContingencyCase } from "@engine/contingency";
import { recordRun } from "@engine/replay/record";
import { scoreSurvey, type SurveyLeg } from "@engine/mission/survey";
import { elevationAt } from "@engine/terrain/profile";
import { flightConfigFor } from "../data/flightConfig";
import { contingencyCaseFor } from "../data/contingencies";
import { getSolution } from "../data/solutions";
import { saveRun } from "../store/flightLog";
import { recordStanding } from "../store/contingencyLog";
import { Controls } from "../input/Controls";
import { audio } from "../audio/AudioEngine";
import { Annunciator } from "../render/Annunciator";
import { Hud } from "../render/Hud";
import { LanderView } from "../render/LanderView";
import { Starfield } from "../render/Starfield";
import { TerrainView } from "../render/TerrainView";
import { getMission, type Mission } from "../data/missions";
import { backTarget, type BackTarget } from "../ui/navigation";
import { DIM, FONT, WARN } from "../ui/theme";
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
  /**
   * Top-right mute toggle, readable and tappable mid-flight.
   *
   * The engine bed, RCS puffs and master alarm are the loudest things the
   * game ever does, and they start the instant a mission launches — a
   * first-time player on the public web demo who wants quiet needs a way to
   * get it without leaving the flight they are already in the middle of.
   */
  private muteBadge!: Phaser.GameObjects.Text;

  /**
   * The anomaly case this descent is, or null for a healthy vehicle.
   *
   * Derived from the mission id rather than passed in as a flag, so every
   * existing route into this scene — the briefing, the result screen's retry,
   * the debrief's retry — flies the contingency without knowing about it.
   */
  private contingencyCase: ContingencyCase | null = null;
  /**
   * Where leaving the flight goes back to.
   *
   * Carried from the briefing rather than assumed, so abandoning an expedition
   * mid-descent returns to the spacecraft roster the player launched it from
   * instead of the authored mission list. A contingency overrides it with its
   * own board: the casebook flies straight to this scene without a briefing.
   */
  private returnTo: BackTarget = "Menu";
  private contingency: ContingencyRun | null = null;
  private annunciator: Annunciator | null = null;

  /**
   * The solver's braking-ignition altitude for this mission, m above the
   * landing site — the third of the three HUD guides PLAN.md §5 calls for,
   * alongside the velocity vector and the predicted impact point below.
   * `Infinity` on an uncertified pairing or during a contingency: a faulted
   * instrument panel already has its own idea of what the pilot should
   * trust, and a second, unrelated cue fighting it for attention is the
   * wrong lesson for a case built to teach the annunciator.
   */
  private ignitionAltitude_m = Infinity;
  /** True while the vehicle is coasting past that altitude unburned. */
  private burnNowActive = false;
  /** Fires the callout once per descent rather than every frame it is true. */
  private burnNowCalled = false;
  /**
   * True once a survey has moved past its first pad.
   *
   * `ignitionAltitude_m` only ever covers leg one — the solver certified a
   * single descent to the briefing's pad, not whatever hop comes after it —
   * so the cue is retired for the rest of the route rather than left reading
   * a number that no longer means anything.
   */
  private pastFirstLeg = false;

  /** Set once the run has been stored, so it cannot be stored twice. */
  private finished = false;

  /** Leftover real time not yet consumed by a fixed tick. */
  private accumulator = 0;
  private metresToPixels = SCALE_MIN;
  /** Journal of every input, which is all a replay needs. */
  private readonly journal: FlightInput[] = [];
  /** Last tick's rotate command, so a new RCS puff plays only on the edge. */
  private lastRotate: -1 | 0 | 1 = 0;

  constructor() {
    super({ key: "Flight" });
  }

  init(data: { missionId: string; returnTo?: string }): void {
    this.mission = getMission(data.missionId);
    this.contingencyCase = contingencyCaseFor(data.missionId);
    this.returnTo = backTarget(data.returnTo);
  }

  create(): void {
    const m = this.mission;

    // Phaser never calls `shutdown` by itself — see ./lifecycle.
    teardownOnShutdown(this, () => this.shutdown());

    // The identical config the solver and the verifier use. Building it here
    // by hand is how a run becomes unverifiable: one field out of step and the
    // stored journal replays to a different hash.
    this.journal.length = 0;
    this.finished = false;
    this.lastRotate = 0;
    this.burnNowActive = false;
    this.burnNowCalled = false;
    this.pastFirstLeg = false;
    this.flight = new Flight(flightConfigFor(m));

    // Certifying costs nothing here — the outfit screen or the briefing that
    // sent the pilot to this scene has always already solved this mission,
    // so `getSolution` is a cache hit, not a fresh descent. A contingency
    // runs its own fault-teaching cue set instead (see the field doc).
    this.ignitionAltitude_m = this.contingencyCase ? Infinity : getSolution(m).ignitionAltitude_m;

    // A keydown/pointerdown always got the player here (menu, briefing, atlas
    // or a restart), so this is a real user gesture every time — safe to
    // (re)start the audio context from, and cheap to call when it is already
    // running.
    audio.unlock();
    audio.resetFaultMemory();

    this.starfield = new Starfield(this, m.body, 7);
    this.terrainView = new TerrainView(this, m.terrain, m.body);
    this.landerView = new LanderView(this, m.vehicle);
    this.overlay = this.add.graphics().setDepth(5);
    this.hud = new Hud(this, m.vehicle, m.body, m.site);
    this.controls = new Controls(this);

    // TEMP CAPTURE HOOK (dev-only, never ships — `DEV` is false under
    // `vite build`/`build:electron`/`build:itch`; no `vite/client` types are
    // configured for this package, hence the cast rather than a global
    // `ImportMetaEnv` augmentation). Exposes live flight state for
    // `scripts/trailer-capture/capture.mjs`'s scripted footage capture.
    const isDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV ?? false;
    if (isDev) {
      (window as unknown as { __lander?: unknown }).__lander = {
        getState: () => this.flight.getState(),
        throttlePosition: () => this.controls.throttlePosition(),
        maxThrust_N: m.vehicle.maxThrust_N,
      };
    }

    // A contingency gets the fault layer and the caution and warning panel.
    // The vehicle it flies is the one the mission carries, which for a case
    // with a part-filled tank is already derated — so the abort computation
    // reads the propellant the pilot actually has.
    if (this.contingencyCase) {
      this.contingency = new ContingencyRun(this.contingencyCase, m.vehicle);
      this.annunciator = new Annunciator(this);
    } else {
      this.contingency = null;
      this.annunciator = null;
    }

    this.cameras.main.setBackgroundColor(0x05070c);

    this.input.keyboard!.on("keydown-R", () =>
      this.scene.restart({ missionId: m.id, returnTo: this.returnTo })
    );
    this.input.keyboard!.on("keydown-ESC", () =>
      this.scene.start(this.contingencyCase ? "Contingency" : this.returnTo)
    );
    // Both are no-ops on a healthy descent, so they are bound unconditionally
    // rather than left to leak a listener on the next contingency flight.
    this.input.keyboard!.on("keydown-J", () => {
      this.contingency?.declareAbort(this.flight.getState());
    });
    this.input.keyboard!.on("keydown-K", () => this.contingency?.acknowledgeAlarm());

    this.muteBadge = this.add
      .text(0, 10, "", { fontFamily: FONT, fontSize: "13px", color: DIM })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(101)
      .setInteractive({ useHandCursor: true });
    this.muteBadge.on("pointerdown", () => this.toggleMute());
    this.input.keyboard!.on("keydown-M", () => this.toggleMute());
    this.updateMuteBadge();
  }

  /** Flip the mute flag and redraw the badge. Muting plays no confirmation
   * tone (there would be nothing to hear); unmuting does. */
  private toggleMute(): void {
    const muted = audio.toggleMuted();
    if (!muted) audio.playClick();
    this.updateMuteBadge();
  }

  private updateMuteBadge(): void {
    const muted = audio.isMuted();
    this.muteBadge.setText(muted ? "M  SOUND: OFF" : "M  SOUND: ON");
    this.muteBadge.setColor(muted ? WARN : DIM);
  }

  update(_time: number, deltaMs: number): void {
    const state = this.stepSimulation(deltaMs);
    this.render(state);

    // A contingency has a second way to end: the abort is achieved and the
    // vehicle is safe while still airborne. The simulation is happy to keep
    // flying, so the runtime is what says the run is over.
    if (state.status !== "flying" || this.contingency?.isComplete()) {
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
    // `scene.start` does not take effect until the end of the frame, and the
    // runtime keeps reporting a completed abort, so without this the run would
    // be stored — and the standing counted — more than once.
    if (this.finished) return;
    this.finished = true;

    const endState = this.flight.getState();
    if (endState.status !== "flying") {
      audio.playTouchdown(
        endState.landing?.grade ?? "none",
        endState.touchdown?.verticalSpeed_ms ?? 0,
        endState.density_kgm3
      );
    } else {
      // The flight is still airborne — a contingency's abort ended it, not a
      // touchdown. The report screen plays its own outcome stinger.
      audio.stopThrust();
    }
    audio.setMasterAlarm(false);

    const mission = this.mission;
    const solution = getSolution(mission);
    const record = recordRun(
      { missionId: mission.id, recordedAt_ms: Date.now() },
      flightConfigFor(mission),
      this.journal,
      solution.parPropellantRemaining_kg,
      // Cap the recorder at what was actually flown. An abort ends with the
      // vehicle climbing away, and left to its own limit the recorder would
      // run out of journal, coast the lander back down and store a crash the
      // pilot never flew.
      this.journal.length
    );
    saveRun(record);

    // A survey's legs are read straight from the live `Flight`, the same
    // source `endState` above already came from — not re-derived from the
    // stored record, which only ever carries the single final `landing` the
    // way an ordinary mission needs it to.
    const waypoints = mission.surveyWaypoints;
    const surveyResult =
      waypoints && waypoints.length > 1
        ? scoreSurvey(
            this.flight.surveyLegs().map(
              (leg, i): SurveyLeg => ({ ...leg, waypointName: waypoints[i]?.name ?? "" })
            ),
            waypoints.length,
            this.flight.propellantUsed_kg(),
            mission.vehicle.propellantMass_kg,
            mission.vehicle.gear
          )
        : null;

    const contingency = this.contingency;
    if (contingency) {
      const result = contingency.result(this.flight.getState());
      recordStanding({
        caseId: result.caseId,
        outcome: result.outcome,
        objectiveMet: result.objectiveMet,
        time_s: result.time_s,
        propellantRemaining_kg: result.propellantRemaining_kg,
        faultsSeen: result.faults.length,
        recordedAt_ms: record.recordedAt_ms,
      });
      this.scene.start("ContingencyReport", { record, result });
      return;
    }

    this.scene.start("Result", {
      missionId: mission.id,
      record,
      returnTo: this.returnTo,
      surveyResult,
    });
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
      const pilot = this.controls.read(DT);
      // On a contingency the vehicle executes the faulted command, and that is
      // what gets journalled — the journal is what the simulation received, not
      // what the pilot wished for, so a faulted run replays and verifies by
      // exactly the same path as a healthy one.
      const input = this.contingency
        ? this.contingency.command(pilot, flight.getState())
        : pilot;
      this.journal.push(input);

      // RCS reads as a puff of attitude thrusters, not a drone, so it only
      // fires on the edge into a new rotation command — holding the key
      // down is one jet firing continuously in the sim, not a hundred puffs
      // a second at 120 Hz.
      if (input.rotate !== 0 && input.rotate !== this.lastRotate) audio.rcsPuff();
      this.lastRotate = input.rotate;

      flight.step(input);
      this.accumulator -= DT;
      ticks += 1;
      if (flight.getState().status !== "flying") break;
      if (this.contingency?.isComplete()) break;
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

    this.muteBadge.setX(width - 24);

    this.starfield.draw(width, height);
    this.terrainView.draw(camera, scale, 0);

    this.overlay.clear();
    const currentTargetX_m = this.flight.currentTargetX_m();
    if (this.mission.surveyWaypoints && currentTargetX_m !== this.mission.targetX_m) {
      this.pastFirstLeg = true;
    }
    const padSpan = this.mission.vehicle.gear.span_m * 2.4;
    if (this.mission.surveyWaypoints) {
      // Every stop on the route is drawn — dimmed unless it is the one
      // actually being flown to right now — so the whole survey reads on the
      // terrain at a glance instead of only ever showing one pad at a time.
      for (const waypoint of this.mission.surveyWaypoints) {
        this.terrainView.drawPad(
          this.overlay,
          waypoint.targetX_m,
          padSpan,
          scale,
          0,
          waypoint.targetX_m === currentTargetX_m
        );
      }
    } else {
      this.terrainView.drawPad(this.overlay, currentTargetX_m, padSpan, scale, 0);
    }
    this.drawGuides(state, landerWorldX, landerWorldY, scale);
    this.updateBurnNow(state);

    this.landerView.draw(
      landerWorldX,
      landerWorldY,
      state.angle_rad,
      state.throttle,
      Math.max(scale, VEHICLE_SCALE_FLOOR),
      state.density_kgm3,
      state.time_s
    );

    // The instruments lie only when a fault says they do, and the lie comes
    // from the runtime rather than from the renderer — so the altimeter the
    // pilot reads and the altitude the simulation flies can be different
    // numbers without the HUD inventing either of them.
    this.hud.update(
      state,
      this.flight.distanceFromTarget_m(),
      width,
      height,
      this.contingency?.instruments() ?? null,
      this.ignitionAltitude_m,
      this.burnNowActive,
      this.surveyProgress(currentTargetX_m)
    );

    audio.setThrust(state.throttle, state.density_kgm3);

    if (this.contingency && this.annunciator) {
      const panel = this.contingency.annunciator();
      this.annunciator.update(
        panel,
        this.contingency.abortStatus(),
        this.contingency.abortDeclared(),
        state.time_s,
        width
      );
      audio.setMasterAlarm(panel.masterAlarm);
      audio.noteActiveFaultIds(panel.lights.map((light) => light.id));
    }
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

  /**
   * The burn-now cue: active while the vehicle is still coasting — throttle
   * under 12%, genuinely falling rather than drifting — at or below the
   * altitude the solver says the braking burn has to start at. One-shot
   * audio, continuous (flashing) visual, both read from `burnNowActive` /
   * `burnNowCalled` so a pilot who is already burning, or who flew this
   * mission a tick too fast for the par line to mean anything, never hears
   * or sees it at all.
   */
  private updateBurnNow(state: FlightState): void {
    if (state.status !== "flying" || this.pastFirstLeg) {
      this.burnNowActive = false;
      return;
    }

    const pastIgnition = state.altitude_m <= this.ignitionAltitude_m;
    const stillCoasting = state.throttle < 0.12;
    const descending = state.velocityY_ms < -0.2;
    const active = pastIgnition && stillCoasting && descending;

    if (active && !this.burnNowCalled) {
      audio.playIgnitionCallout();
      this.burnNowCalled = true;
    }
    this.burnNowActive = active;
  }

  /** Which stop of a survey is active right now, for the HUD. Null off-survey. */
  private surveyProgress(
    currentTargetX_m: number
  ): { readonly index: number; readonly total: number; readonly name: string } | null {
    const waypoints = this.mission.surveyWaypoints;
    if (!waypoints) return null;
    const i = waypoints.findIndex((w) => w.targetX_m === currentTargetX_m);
    const waypoint = waypoints[i < 0 ? 0 : i];
    return { index: (i < 0 ? 0 : i) + 1, total: waypoints.length, name: waypoint!.name };
  }

  shutdown(): void {
    // A restart or an ESC back to the menu leaves mid-flight, with the engine
    // bed and possibly the master alarm still running — without this they
    // would keep sounding under whatever scene comes next.
    audio.stopThrust();
    audio.setMasterAlarm(false);
    this.input.keyboard?.off("keydown-J");
    this.input.keyboard?.off("keydown-K");
    this.input.keyboard?.off("keydown-M");
    this.muteBadge?.destroy();
    this.annunciator?.destroy();
    this.annunciator = null;
    this.controls?.destroy();
    this.starfield?.destroy();
    this.terrainView?.destroy();
    this.landerView?.destroy();
    this.hud?.destroy();
    this.overlay?.destroy();
  }
}
