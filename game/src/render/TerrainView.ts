/**
 * Draws the ground.
 *
 * The polyline drawn here is the same vertex list planck collides against, so
 * what you see is exactly what you land on. Shading comes from the terrain's
 * own slope and the body's real albedo rather than a painted gradient — a
 * slope facing the sun is bright, one facing away is not, and Enceladus at
 * albedo 0.81 is blinding next to comet 67P at 0.06.
 */
import Phaser from "phaser";

import type { CelestialBody } from "@engine/bodies/types";
import { elevationAt, profileWidth, type TerrainProfile } from "@engine/terrain/profile";

export class TerrainView {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly profile: TerrainProfile;
  private readonly surfaceColor: number;
  private readonly shadowColor: number;

  constructor(scene: Phaser.Scene, profile: TerrainProfile, body: CelestialBody) {
    this.graphics = scene.add.graphics();
    this.graphics.setDepth(-10);
    this.profile = profile;

    // Brightness from real albedo; hue from surface composition.
    const brightness = Math.min(1, body.albedo * 0.9 + 0.12);
    this.surfaceColor = tintFor(body, brightness);
    this.shadowColor = tintFor(body, brightness * 0.32);
  }

  /**
   * Redraw for the current camera.
   *
   * Only the samples inside the view are emitted — a 900-sample profile is
   * cheap, but a real DEM profile can be tens of thousands of points.
   */
  draw(camera: Phaser.Cameras.Scene2D.Camera, metresToPixels: number, groundY: number): void {
    const g = this.graphics;
    g.clear();

    const spacing = this.profile.sampleSpacing_m;
    const left = camera.scrollX / metresToPixels - spacing;
    const right = (camera.scrollX + camera.width) / metresToPixels + spacing;

    const firstIndex = Math.max(0, Math.floor(left / spacing));
    const lastIndex = Math.min(
      this.profile.elevations_m.length - 1,
      Math.ceil(right / spacing)
    );
    if (lastIndex <= firstIndex) return;

    // Filled body of the terrain.
    g.fillStyle(this.shadowColor, 1);
    g.beginPath();
    g.moveTo(firstIndex * spacing * metresToPixels, groundY);
    for (let i = firstIndex; i <= lastIndex; i++) {
      const elevation = this.profile.elevations_m[i] as number;
      g.lineTo(i * spacing * metresToPixels, groundY - elevation * metresToPixels);
    }
    g.lineTo(lastIndex * spacing * metresToPixels, groundY + camera.height);
    g.lineTo(firstIndex * spacing * metresToPixels, groundY + camera.height);
    g.closePath();
    g.fillPath();

    // The lit surface line on top, one segment at a time so each can be shaded
    // by its own slope. This is what makes a crater rim read as a crater rim.
    for (let i = firstIndex; i < lastIndex; i++) {
      const y0 = this.profile.elevations_m[i] as number;
      const y1 = this.profile.elevations_m[i + 1] as number;
      const slope = (y1 - y0) / spacing;
      // Sun low on the left: slopes rising away from it fall into shadow.
      const lit = Math.max(0, Math.min(1, 0.5 - slope * 1.6));
      g.lineStyle(2, blend(this.shadowColor, this.surfaceColor, lit), 1);
      g.beginPath();
      g.moveTo(i * spacing * metresToPixels, groundY - y0 * metresToPixels);
      g.lineTo((i + 1) * spacing * metresToPixels, groundY - y1 * metresToPixels);
      g.strokePath();
    }
  }

  /**
   * Marks a landing pad on the surface.
   *
   * `active` dims everything to a third of its usual opacity, for a survey's
   * pads that are not the one currently being flown to — still visible on
   * the terrain so the route reads at a glance, but not competing with the
   * pad actually in play.
   */
  drawPad(
    g: Phaser.GameObjects.Graphics,
    targetX_m: number,
    width_m: number,
    metresToPixels: number,
    groundY: number,
    active = true
  ): void {
    const half = width_m / 2;
    const leftX = targetX_m - half;
    const rightX = targetX_m + half;
    const leftY = groundY - elevationAt(this.profile, leftX) * metresToPixels;
    const rightY = groundY - elevationAt(this.profile, rightX) * metresToPixels;
    const dim = active ? 1 : 1 / 3;

    g.lineStyle(3, 0x35d6a4, 0.95 * dim);
    g.beginPath();
    g.moveTo(leftX * metresToPixels, leftY);
    g.lineTo(rightX * metresToPixels, rightY);
    g.strokePath();

    // Two short uprights so the pad reads at a distance without a texture.
    g.lineStyle(2, 0x35d6a4, 0.6 * dim);
    for (const [x, y] of [
      [leftX, leftY],
      [rightX, rightY],
    ] as const) {
      g.beginPath();
      g.moveTo(x * metresToPixels, y);
      g.lineTo(x * metresToPixels, y - 14);
      g.strokePath();
    }
  }

  width_m(): number {
    return profileWidth(this.profile);
  }

  destroy(): void {
    this.graphics.destroy();
  }
}

function tintFor(body: CelestialBody, brightness: number): number {
  // Rough spectral character per surface type. Replaced by real colour from
  // mission imagery when the data pipeline lands.
  let r = 0.72;
  let g = 0.70;
  let b = 0.68;

  const id = body.id;
  if (id === "mars") {
    r = 0.78;
    g = 0.45;
    b = 0.30;
  } else if (id === "io") {
    r = 0.85;
    g = 0.76;
    b = 0.35;
  } else if (id === "europa" || id === "enceladus" || id === "mimas" || id === "rhea") {
    r = 0.80;
    g = 0.86;
    b = 0.92;
  } else if (id === "titan") {
    r = 0.76;
    g = 0.55;
    b = 0.32;
  } else if (id === "churyumov" || id === "bennu") {
    r = 0.32;
    g = 0.30;
    b = 0.28;
  } else if (id === "venus") {
    r = 0.72;
    g = 0.58;
    b = 0.38;
  }

  return rgb(r * brightness, g * brightness, b * brightness);
}

function rgb(r: number, g: number, b: number): number {
  const clamp = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (clamp(r) << 16) | (clamp(g) << 8) | clamp(b);
}

function blend(from: number, to: number, t: number): number {
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (to >> 16) & 0xff;
  const tg = (to >> 8) & 0xff;
  const tb = to & 0xff;
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * t);
  return (mix(fr, tr) << 16) | (mix(fg, tg) << 8) | mix(fb, tb);
}
