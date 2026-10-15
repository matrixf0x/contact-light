/**
 * The descent, seen from the side, all of it at once.
 *
 * The flight view shows you where you are. The debrief has to show you where
 * you *went* — the whole path against the terrain.
 *
 * Drawn in screen space into a given rectangle, with its own fit-to-bounds
 * transform, so it can share a screen with the telemetry chart without either
 * of them fighting over the camera.
 *
 * `ghost` is accepted everywhere below but is always `null` from the current
 * caller: the comparison trace it used to draw came from a simulated
 * autopilot (`engine/autopilot/`) flying the mission, which was removed
 * 2026-10-15. The parameter and the drawing code stay, because the renderer
 * is otherwise unopinionated about where its second path comes from — a
 * future "compare to a friend's run" or "compare to a previous attempt"
 * feature can hand it a real series without touching this file.
 */
import Phaser from "phaser";

import type { CelestialBody } from "@engine/bodies/types";
import type { TelemetrySample, TelemetrySeries } from "@engine/replay/types";
import { elevationAt, type TerrainProfile } from "@engine/terrain/profile";
import type { Vehicle } from "@engine/sim/vehicles";
import { DIM, FONT, HEX } from "../ui/theme";

export interface StageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Padding inside the frame, in pixels, so a trace never touches the edge. */
const INSET = 18;

/** Terrain is redrawn at this many screen columns, whatever the zoom. */
const TERRAIN_COLUMNS = 220;

export class ReplayStage {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly scaleLabel: Phaser.GameObjects.Text;
  private readonly profile: TerrainProfile;
  private readonly vehicle: Vehicle;
  private readonly surfaceColor: number;

  constructor(
    scene: Phaser.Scene,
    profile: TerrainProfile,
    body: CelestialBody,
    vehicle: Vehicle,
    depth = 20
  ) {
    this.graphics = scene.add.graphics().setScrollFactor(0).setDepth(depth);
    this.scaleLabel = scene.add
      .text(0, 0, "", { fontFamily: FONT, fontSize: "10px", color: DIM })
      .setScrollFactor(0)
      .setDepth(depth + 1);
    this.profile = profile;
    this.vehicle = vehicle;

    // Same albedo-driven brightness as the flight view, so a body looks like
    // itself in the debrief too.
    const brightness = Math.min(1, body.albedo * 0.9 + 0.16);
    this.surfaceColor = greyFrom(brightness);
  }

  /**
   * Redraw for a playhead position.
   *
   * `ghost` is null from every caller today — see the class doc — and the
   * stage shows the player's path alone rather than an empty frame.
   */
  draw(
    rect: StageRect,
    run: TelemetrySeries,
    ghost: TelemetrySeries | null,
    playhead: TelemetrySample,
    targetX_m: number
  ): void {
    const g = this.graphics;
    g.clear();

    g.fillStyle(HEX.panel, 0.82);
    g.fillRect(rect.x, rect.y, rect.width, rect.height);

    const bounds = this.bounds(run, ghost, targetX_m);
    const innerW = rect.width - INSET * 2;
    const innerH = rect.height - INSET * 2;
    // One scale for both axes: a descent drawn with a stretched vertical axis
    // makes a shallow approach look like a dive, which is exactly the judgment
    // the player is here to make.
    const scale = Math.min(innerW / bounds.spanX, innerH / bounds.spanY);

    const toX = (x_m: number): number =>
      rect.x + INSET + (x_m - bounds.minX) * scale + (innerW - bounds.spanX * scale) / 2;
    const toY = (y_m: number): number =>
      rect.y + rect.height - INSET - (y_m - bounds.minY) * scale -
      (innerH - bounds.spanY * scale) / 2;

    this.drawTerrain(g, bounds, toX, toY, rect);
    this.drawPad(g, targetX_m, toX, toY);

    if (ghost) this.drawPath(g, ghost, toX, toY, HEX.ghost, 0.7, 1.5);
    this.drawPath(g, run, toX, toY, HEX.good, 1, 2);

    this.drawVehicle(g, playhead, toX, toY);

    // A bar with its length in metres: without it the view is unitless and the
    // reader cannot tell a 60 m approach from a 6 km one.
    this.drawScaleBar(g, rect, scale);
  }

  private bounds(
    run: TelemetrySeries,
    ghost: TelemetrySeries | null,
    targetX_m: number
  ): {
    readonly minX: number;
    readonly minY: number;
    readonly spanX: number;
    readonly spanY: number;
  } {
    let minX = targetX_m;
    let maxX = targetX_m;
    let minY = Infinity;
    let maxY = -Infinity;

    const consider = (series: TelemetrySeries): void => {
      for (const sample of series.samples) {
        if (sample.downrange_m < minX) minX = sample.downrange_m;
        if (sample.downrange_m > maxX) maxX = sample.downrange_m;
        const absolute = sample.altitude_m + elevationAt(this.profile, sample.downrange_m);
        if (absolute < minY) minY = absolute;
        if (absolute > maxY) maxY = absolute;
      }
    };
    consider(run);
    if (ghost) consider(ghost);

    // The ground under the whole span has to be inside the frame too, or a
    // ridge the lander flew over is simply missing from the picture.
    const step = (maxX - minX) / TERRAIN_COLUMNS || 1;
    for (let x = minX; x <= maxX; x += step) {
      const elevation = elevationAt(this.profile, x);
      if (elevation < minY) minY = elevation;
      if (elevation > maxY) maxY = elevation;
    }

    const padX = Math.max((maxX - minX) * 0.08, 20);
    const padY = Math.max((maxY - minY) * 0.08, 20);
    return {
      minX: minX - padX,
      minY: minY - padY,
      spanX: Math.max(maxX - minX + padX * 2, 1),
      spanY: Math.max(maxY - minY + padY * 2, 1),
    };
  }

  private drawTerrain(
    g: Phaser.GameObjects.Graphics,
    bounds: { readonly minX: number; readonly spanX: number },
    toX: (x: number) => number,
    toY: (y: number) => number,
    rect: StageRect
  ): void {
    const step = bounds.spanX / TERRAIN_COLUMNS;
    const bottom = rect.y + rect.height;

    g.fillStyle(this.surfaceColor, 0.55);
    g.beginPath();
    g.moveTo(toX(bounds.minX), bottom);
    for (let i = 0; i <= TERRAIN_COLUMNS; i++) {
      const x = bounds.minX + i * step;
      g.lineTo(toX(x), toY(elevationAt(this.profile, x)));
    }
    g.lineTo(toX(bounds.minX + bounds.spanX), bottom);
    g.closePath();
    g.fillPath();

    g.lineStyle(1.5, this.surfaceColor, 1);
    g.beginPath();
    for (let i = 0; i <= TERRAIN_COLUMNS; i++) {
      const x = bounds.minX + i * step;
      const px = toX(x);
      const py = toY(elevationAt(this.profile, x));
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.strokePath();
  }

  private drawPad(
    g: Phaser.GameObjects.Graphics,
    targetX_m: number,
    toX: (x: number) => number,
    toY: (y: number) => number
  ): void {
    const half = this.vehicle.gear.span_m * 1.2;
    const leftY = toY(elevationAt(this.profile, targetX_m - half));
    const rightY = toY(elevationAt(this.profile, targetX_m + half));

    g.lineStyle(2.5, HEX.good, 0.95);
    g.beginPath();
    g.moveTo(toX(targetX_m - half), leftY);
    g.lineTo(toX(targetX_m + half), rightY);
    g.strokePath();

    g.lineStyle(1, HEX.good, 0.4);
    g.beginPath();
    g.moveTo(toX(targetX_m), leftY);
    g.lineTo(toX(targetX_m), leftY - 18);
    g.strokePath();
  }

  private drawPath(
    g: Phaser.GameObjects.Graphics,
    series: TelemetrySeries,
    toX: (x: number) => number,
    toY: (y: number) => number,
    color: number,
    alpha: number,
    width: number
  ): void {
    g.lineStyle(width, color, alpha);
    g.beginPath();
    series.samples.forEach((sample, index) => {
      const px = toX(sample.downrange_m);
      const py = toY(sample.altitude_m + elevationAt(this.profile, sample.downrange_m));
      if (index === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.strokePath();

    // Tick the path wherever the engine was lit. Seeing the burn as segments
    // of the trajectory is what makes "you ignited too early" legible.
    for (const sample of series.samples) {
      if (sample.throttle <= 0) continue;
      const px = toX(sample.downrange_m);
      const py = toY(sample.altitude_m + elevationAt(this.profile, sample.downrange_m));
      g.fillStyle(color, alpha * 0.55);
      g.fillRect(px - 1, py - 1, 2.5, 2.5);
    }
  }

  private drawVehicle(
    g: Phaser.GameObjects.Graphics,
    sample: TelemetrySample,
    toX: (x: number) => number,
    toY: (y: number) => number
  ): void {
    const px = toX(sample.downrange_m);
    const py = toY(sample.altitude_m + elevationAt(this.profile, sample.downrange_m));

    g.save();
    g.translateCanvas(px, py);
    g.rotateCanvas(sample.angle_rad);

    // A plume proportional to the throttle actually delivered, so scrubbing
    // through the flight shows the engine working.
    if (sample.throttle > 0) {
      g.fillStyle(HEX.warn, 0.7);
      g.beginPath();
      g.moveTo(-3, 6);
      g.lineTo(0, 6 + 10 * sample.throttle + 4);
      g.lineTo(3, 6);
      g.closePath();
      g.fillPath();
    }

    g.fillStyle(HEX.ink, 1);
    g.fillRect(-5, -5, 10, 10);
    g.lineStyle(1.5, HEX.ink, 1);
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(side * 4, 4);
      g.lineTo(side * 9, 10);
      g.strokePath();
    }

    g.restore();
  }

  private drawScaleBar(
    g: Phaser.GameObjects.Graphics,
    rect: StageRect,
    scale: number
  ): void {
    // Pick a round number of metres that lands near a fifth of the frame.
    const wanted = (rect.width * 0.2) / scale;
    const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(wanted, 1))));
    const step = magnitude * (wanted / magnitude >= 5 ? 5 : wanted / magnitude >= 2 ? 2 : 1);
    const pixels = step * scale;

    const x = rect.x + 16;
    const y = rect.y + rect.height - 14;

    g.lineStyle(1.5, HEX.dim, 1);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + pixels, y);
    g.moveTo(x, y - 4);
    g.lineTo(x, y + 4);
    g.moveTo(x + pixels, y - 4);
    g.lineTo(x + pixels, y + 4);
    g.strokePath();

    this.scaleLabel
      .setPosition(x + pixels + 8, y - 7)
      .setText(step >= 1000 ? `${(step / 1000).toFixed(1)} km` : `${step.toFixed(0)} m`);
  }

  destroy(): void {
    this.graphics.destroy();
    this.scaleLabel.destroy();
  }
}

function greyFrom(brightness: number): number {
  const v = Math.max(0, Math.min(255, Math.round(brightness * 190)));
  return (v << 16) | (v << 8) | Math.round(v * 1.05);
}
