/**
 * Draws the vehicle and its exhaust.
 *
 * Vector line work, not sprites: the silhouettes are the real vehicles'
 * proportions taken from their published dimensions, and the final art pass
 * replaces these with orthographic renders of NASA's public-domain 3D models.
 * Nothing here is generated.
 *
 * The exhaust plume is the detail worth getting right. On an airless body the
 * ejecta leaves at near-horizontal angles in clean ballistic arcs and does not
 * billow, because there is nothing to billow into. On Mars it does billow.
 * That difference is read straight off the body's atmospheric density.
 */
import Phaser from "phaser";

import type { Vehicle } from "@engine/sim/vehicles";

export class LanderView {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly vehicle: Vehicle;

  constructor(scene: Phaser.Scene, vehicle: Vehicle) {
    this.graphics = scene.add.graphics();
    this.graphics.setDepth(10);
    // Drawn in world space alongside the terrain, so it scrolls with the
    // camera like everything else.
    this.vehicle = vehicle;
  }

  /**
   * Draw at a world position, rotated, with the plume scaled by throttle.
   *
   * `density` is the local atmospheric density in kg/m³ and decides whether
   * the plume billows or flies ballistically.
   */
  draw(
    worldX: number,
    worldY: number,
    angle_rad: number,
    throttle: number,
    metresToPixels: number,
    density_kgm3: number,
    time_s: number
  ): void {
    const g = this.graphics;
    g.clear();

    const halfW = this.vehicle.halfWidth_m * metresToPixels;
    const halfH = this.vehicle.halfHeight_m * metresToPixels;
    const legSpan = (this.vehicle.gear.span_m / 2) * metresToPixels;

    g.save();
    g.translateCanvas(worldX, worldY);
    g.rotateCanvas(angle_rad);

    if (throttle > 0.001) {
      this.drawPlume(g, halfH, halfW, throttle, density_kgm3, time_s);
    }

    // Descent stage: a squat octagon, which is what the LM actually is.
    g.fillStyle(0x2b3442, 1);
    g.lineStyle(2, 0xc8d4e4, 1);
    g.beginPath();
    g.moveTo(-halfW, -halfH * 0.35);
    g.lineTo(-halfW * 0.72, -halfH);
    g.lineTo(halfW * 0.72, -halfH);
    g.lineTo(halfW, -halfH * 0.35);
    g.lineTo(halfW * 0.8, halfH * 0.2);
    g.lineTo(-halfW * 0.8, halfH * 0.2);
    g.closePath();
    g.fillPath();
    g.strokePath();

    // Ascent stage / crew compartment.
    g.fillStyle(0x3d4a5c, 1);
    g.beginPath();
    g.moveTo(-halfW * 0.55, halfH * 0.2);
    g.lineTo(-halfW * 0.42, halfH);
    g.lineTo(halfW * 0.42, halfH);
    g.lineTo(halfW * 0.55, halfH * 0.2);
    g.closePath();
    g.fillPath();
    g.strokePath();

    // Gold thermal blanket band — the one colour every lander actually has.
    g.fillStyle(0xd8a838, 0.85);
    g.fillRect(-halfW * 0.7, -halfH * 0.32, halfW * 1.4, halfH * 0.22);

    // Landing gear: four legs splayed to the real footpad span.
    g.lineStyle(2.5, 0xa8b6c8, 1);
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(side * halfW * 0.7, -halfH * 0.2);
      g.lineTo(side * legSpan, -halfH * 1.35);
      g.strokePath();
      // Footpad.
      g.beginPath();
      g.moveTo(side * legSpan - 4, -halfH * 1.35);
      g.lineTo(side * legSpan + 4, -halfH * 1.35);
      g.strokePath();
      // Secondary strut.
      g.lineStyle(1.5, 0x7d8b9c, 1);
      g.beginPath();
      g.moveTo(side * halfW * 0.5, -halfH * 0.75);
      g.lineTo(side * legSpan * 0.82, -halfH * 1.3);
      g.strokePath();
      g.lineStyle(2.5, 0xa8b6c8, 1);
    }

    g.restore();
  }

  private drawPlume(
    g: Phaser.GameObjects.Graphics,
    halfH: number,
    halfW: number,
    throttle: number,
    density_kgm3: number,
    time_s: number
  ): void {
    const length = halfH * (1.2 + throttle * 3.4);
    const width = halfW * (0.3 + throttle * 0.45);

    // In vacuum the plume is a sharp cone; with air it spreads and softens.
    const airy = Math.min(1, density_kgm3 * 4);
    const flicker = 0.88 + 0.12 * Math.sin(time_s * 47);

    // Outer, cooler envelope.
    g.fillStyle(airy > 0.05 ? 0xff9a3c : 0x5c7cff, 0.22 + airy * 0.2);
    g.beginPath();
    g.moveTo(-width * (1 + airy), -halfH * 0.9);
    g.lineTo(0, -halfH * 0.9 - length * flicker * (1 + airy * 0.4));
    g.lineTo(width * (1 + airy), -halfH * 0.9);
    g.closePath();
    g.fillPath();

    // Inner core.
    g.fillStyle(0xf2f6ff, 0.6 + throttle * 0.35);
    g.beginPath();
    g.moveTo(-width * 0.45, -halfH * 0.9);
    g.lineTo(0, -halfH * 0.9 - length * 0.62 * flicker);
    g.lineTo(width * 0.45, -halfH * 0.9);
    g.closePath();
    g.fillPath();
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
