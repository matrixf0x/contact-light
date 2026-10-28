/**
 * The instrument panel.
 *
 * Typography and vector gauges only — no emoji glyphs anywhere, per standing
 * fleet rule. The three readouts that actually decide a landing are given the
 * most weight: rate of descent, lateral drift, and propellant.
 *
 * The descent-rate tape turns amber then red as you approach the gear's limit,
 * so the player learns the vehicle's tolerance without reading a manual.
 */
import Phaser from "phaser";

import type { InstrumentFaults } from "@engine/contingency";
import type { FlightState } from "@engine/sim/flight";
import type { Vehicle } from "@engine/sim/vehicles";
import type { CelestialBody } from "@engine/bodies/types";

const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";

const GOOD = "#5fe0a8";
const WARN = "#ffc94a";
const BAD = "#ff6b5e";
const DIM = "#7f8b9e";
const INK = "#e8eef8";

export class Hud {
  private readonly scene: Phaser.Scene;
  private readonly vehicle: Vehicle;
  private readonly body: CelestialBody;

  private readonly labels: Record<string, Phaser.GameObjects.Text> = {};
  private readonly gauges: Phaser.GameObjects.Graphics;
  private readonly siteText: Phaser.GameObjects.Text;
  private readonly burnNowBanner: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, vehicle: Vehicle, body: CelestialBody, site: string) {
    this.scene = scene;
    this.vehicle = vehicle;
    this.body = body;

    this.gauges = scene.add.graphics().setScrollFactor(0).setDepth(100);

    const mk = (
      key: string,
      x: number,
      y: number,
      size: number,
      color: string
    ): Phaser.GameObjects.Text => {
      const t = scene.add
        .text(x, y, "", { fontFamily: FONT, fontSize: `${size}px`, color })
        .setScrollFactor(0)
        .setDepth(101);
      this.labels[key] = t;
      return t;
    };

    mk("altLabel", 24, 22, 11, DIM).setText("ALTITUDE");
    mk("alt", 24, 36, 26, INK);

    mk("vsLabel", 24, 74, 11, DIM).setText("VERTICAL SPEED");
    mk("vs", 24, 88, 26, INK);

    mk("hsLabel", 24, 126, 11, DIM).setText("LATERAL DRIFT");
    mk("hs", 24, 140, 20, INK);

    mk("fuelLabel", 24, 180, 11, DIM).setText("PROPELLANT");
    mk("fuel", 24, 194, 20, INK);

    mk("thrLabel", 24, 234, 11, DIM).setText("THROTTLE");
    mk("thr", 24, 248, 20, INK);

    mk("offsetLabel", 24, 288, 11, DIM).setText("RANGE TO PAD");
    mk("offset", 24, 302, 20, INK);

    mk("igniteLabel", 24, 342, 11, DIM).setText("IGNITION ALTITUDE");
    mk("ignite", 24, 356, 20, INK);

    // The flashing "begin braking" cue — hidden (empty text) until
    // `updateBurnNow` says the solver's ignition point has passed under a
    // still-coasting vehicle. Centred so it reads the same as a cockpit
    // caution banner rather than another numbered readout.
    this.burnNowBanner = scene.add
      .text(0, 28, "", {
        fontFamily: FONT,
        fontSize: "22px",
        fontStyle: "bold",
        color: BAD,
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(102);

    this.siteText = scene.add
      .text(24, 0, "", { fontFamily: FONT, fontSize: "12px", color: DIM })
      .setScrollFactor(0)
      .setDepth(101);
    this.siteText.setText(`${body.name.toUpperCase()}  ·  ${site.toUpperCase()}  ·  ${vehicle.name.toUpperCase()}`);

    mk("gravity", 24, 0, 11, DIM);
    // Right-anchored rather than left-anchored at a fixed offset: this row
    // keeps growing (a mute key was added after cut/full/throttle/rotate),
    // and a left anchor far enough right to clear a short string runs the
    // next addition straight off the edge of a 1280px viewport instead of
    // just getting longer toward the left, where there is still room.
    // Stopped short of the true right edge (see HINT_RIGHT_MARGIN below) so
    // it never shares a pixel with the "more free games" link index.html
    // pins at `right: 10px` in the same bottom corner, on every screen size.
    mk("hint", 24, 0, 12, DIM).setOrigin(1, 0);

    mk("surveyLabel", 24, 396, 11, DIM).setText("SURVEY STOP");
    mk("survey", 24, 410, 20, INK);
  }

  /**
   * Redraw the panel.
   *
   * `faults` is null on a healthy descent and is the *only* way a reading here
   * can differ from the simulation's. A stale altimeter has to show the wrong
   * altitude — that is the failure — so the lie is passed in explicitly from
   * the contingency runtime and labelled on screen, rather than the HUD ever
   * deciding to display something the flight model did not produce.
   */
  update(
    state: FlightState,
    missDistance_m: number,
    width: number,
    height: number,
    faults: InstrumentFaults | null = null,
    ignitionAltitude_m: number = Infinity,
    burnNow: boolean = false,
    surveyProgress: { readonly index: number; readonly total: number; readonly name: string } | null = null
  ): void {
    const gear = this.vehicle.gear;

    // Only a survey mission has a route — every other mission leaves this
    // row blank rather than reading "stop 1 of 1", which would say nothing a
    // pilot does not already know from the pad on the ground.
    this.labels.surveyLabel!.setText(surveyProgress ? "SURVEY STOP" : "");
    this.labels.survey!.setText(
      surveyProgress ? `${surveyProgress.index} / ${surveyProgress.total}  ${surveyProgress.name}` : ""
    );

    this.siteText.setY(height - 44);
    this.labels.gravity!.setY(height - 26);
    this.labels.gravity!.setText(
      `g ${state.gravity_ms2.toFixed(2)} m/s²   ·   air ${
        state.density_kgm3 > 0 ? `${state.density_kgm3.toFixed(3)} kg/m³` : "none"
      }`
    );

    // 260px clear of the right edge: wide enough that the fixed "more free
    // games" DOM link (index.html, `right: 10px`, ~160px wide) never
    // overlaps this row no matter how the hint text itself grows.
    this.labels.hint!.setPosition(width - 260, height - 26);
    this.labels.hint!.setText("W/S throttle   A/D rotate   X cut   Z full   M mute");

    const stale = faults?.staleAltitude_m ?? null;
    this.labels.altLabel!.setText(stale === null ? "ALTITUDE" : "ALTITUDE  STALE");
    this.labels.altLabel!.setColor(stale === null ? DIM : WARN);
    this.labels.alt!.setText(`${(stale ?? state.altitude_m).toFixed(1)} m`);
    this.labels.alt!.setColor(stale === null ? INK : WARN);

    // Negative is descending, which is how every real rate-of-descent tape
    // reads. The colour tracks how close that rate is to the gear limit.
    const descent = -state.velocityY_ms;
    const ratesLost = faults?.ratesLost ?? false;
    this.labels.vsLabel!.setText(ratesLost ? "VERTICAL SPEED  NO DATA" : "VERTICAL SPEED");
    this.labels.vsLabel!.setColor(ratesLost ? WARN : DIM);
    this.labels.vs!.setText(
      ratesLost
        ? "— — —"
        : `${state.velocityY_ms.toFixed(2)} m/s  ${descent > 0.05 ? "DOWN" : descent < -0.05 ? "UP" : ""}`
    );
    this.labels.vs!.setColor(
      ratesLost ? WARN : rateColor(descent > 0 ? descent : 0, gear.maxVerticalSpeed_ms)
    );

    const drift = Math.abs(state.velocityX_ms);
    this.labels.hs!.setText(ratesLost ? "— — —" : `${drift.toFixed(2)} m/s`);
    this.labels.hs!.setColor(
      ratesLost ? WARN : rateColor(drift, gear.maxHorizontalSpeed_ms)
    );

    const propellantFraction = state.propellant_kg / this.vehicle.propellantMass_kg;
    this.labels.fuel!.setText(
      `${state.propellant_kg.toFixed(0)} kg   ${(propellantFraction * 100).toFixed(0)}%`
    );
    this.labels.fuel!.setColor(
      propellantFraction < 0.12 ? BAD : propellantFraction < 0.3 ? WARN : INK
    );

    this.labels.thr!.setText(
      state.throttle > 0 ? `${(state.throttle * 100).toFixed(0)}%` : "OFF"
    );
    this.labels.thr!.setColor(state.throttle > 0 ? GOOD : DIM);

    this.labels.offset!.setText(`${missDistance_m.toFixed(0)} m`);
    this.labels.offset!.setColor(missDistance_m < gear.span_m ? GOOD : INK);

    // Ignition altitude — the solver's braking point, briefed before launch
    // and held live on the panel here so a pilot does not have to memorise a
    // number and watch the altimeter count down to it by hand. Approaching
    // (within 1.5x, still above it) reads amber; past it unburned reads red
    // and the banner below takes over.
    const hasIgnition = isFinite(ignitionAltitude_m);
    this.labels.ignite!.setText(hasIgnition ? `${ignitionAltitude_m.toFixed(0)} m` : "—");
    this.labels.ignite!.setColor(
      burnNow ? BAD : hasIgnition && state.altitude_m <= ignitionAltitude_m * 1.5 ? WARN : INK
    );

    this.burnNowBanner.setX(width / 2);
    if (burnNow) {
      // A fast, deliberate flash — distinct from the Annunciator's slower
      // master-caution cadence, because this is a one-time cue to act, not a
      // latched fault to acknowledge.
      this.burnNowBanner.setText(
        Math.sin(state.time_s * 2 * Math.PI * 3) > 0 ? "IGNITE — BEGIN BRAKING BURN" : ""
      );
    } else {
      this.burnNowBanner.setText("");
    }

    this.drawGauges(state, width, height);
  }

  /**
   * Throttle lever and the attitude indicator.
   *
   * The attitude arc shows tilt against the gear limit directly, so the player
   * can see how much lean is left before the legs will not take it.
   */
  private drawGauges(state: FlightState, width: number, height: number): void {
    const g = this.gauges;
    g.clear();

    // --- Throttle lever, bottom left -------------------------------------
    const leverX = 34;
    const leverBottom = height - 80;
    const leverHeight = 180;

    g.fillStyle(0x121a26, 0.85);
    g.fillRect(leverX - 10, leverBottom - leverHeight, 20, leverHeight);

    // Mark the engine's usable bands. On the Apollo LM the gap between 60%
    // and 92.5% is real and forbidden, and showing it is the whole point.
    for (const band of this.vehicle.throttleBands) {
      const y0 = leverBottom - band.max * leverHeight;
      const y1 = leverBottom - band.min * leverHeight;
      g.fillStyle(0x2a4a3c, 0.9);
      g.fillRect(leverX - 10, y0, 20, y1 - y0);
    }

    const knobY = leverBottom - state.throttle * leverHeight;
    g.fillStyle(0x5fe0a8, 1);
    g.fillRect(leverX - 14, knobY - 2, 28, 4);

    // Hover reference: the throttle that exactly holds this vehicle up here.
    const hover = (state.mass_kg * state.gravity_ms2) / this.vehicle.maxThrust_N;
    if (hover <= 1) {
      const hoverY = leverBottom - hover * leverHeight;
      g.lineStyle(1, 0xffc94a, 0.8);
      g.beginPath();
      g.moveTo(leverX - 16, hoverY);
      g.lineTo(leverX + 16, hoverY);
      g.strokePath();
    }

    // --- Attitude indicator, bottom right --------------------------------
    const cx = width - 90;
    const cy = height - 90;
    const radius = 46;

    g.lineStyle(1, 0x2c3a4c, 1);
    g.strokeCircle(cx, cy, radius);

    const limit = this.vehicle.gear.maxTilt_rad;
    g.lineStyle(2, 0x2a4a3c, 1);
    g.beginPath();
    g.arc(cx, cy, radius, -Math.PI / 2 - limit, -Math.PI / 2 + limit);
    g.strokePath();

    const tilt = state.angle_rad;
    const withinLimit = Math.abs(tilt) <= limit;
    g.lineStyle(3, withinLimit ? 0x5fe0a8 : 0xff6b5e, 1);
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx - Math.sin(tilt) * radius, cy - Math.cos(tilt) * radius);
    g.strokePath();
  }

  destroy(): void {
    this.gauges.destroy();
    this.siteText.destroy();
    this.burnNowBanner.destroy();
    for (const label of Object.values(this.labels)) label.destroy();
  }
}

function rateColor(value: number, limit: number): string {
  const ratio = Math.abs(value) / limit;
  if (ratio > 1) return BAD;
  if (ratio > 0.6) return WARN;
  return GOOD;
}
