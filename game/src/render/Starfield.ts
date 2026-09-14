/**
 * The sky.
 *
 * Real star positions and magnitudes come from Tycho-2 once the data pipeline
 * lands (Gaia is CC BY-NC and unusable in a paid game — see REALISM.md §9).
 * Until then the field is seeded and fixed, so at least it does not shimmer or
 * redraw differently between runs.
 *
 * The important part is already real: on an airless body the sky is black at
 * noon and the stars never twinkle, because there is no air to scatter light
 * or distort it. On Titan you cannot see stars at all through the haze. That
 * difference is driven by the body's actual atmosphere, not by art direction.
 */
import Phaser from "phaser";

import type { CelestialBody } from "@engine/bodies/types";

interface Star {
  readonly x: number;
  readonly y: number;
  readonly magnitude: number;
}

export class Starfield {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly stars: Star[] = [];
  private readonly visible: boolean;
  private readonly hazeColor: number;
  private readonly hazeAlpha: number;

  constructor(scene: Phaser.Scene, body: CelestialBody, seed: number) {
    this.graphics = scene.add.graphics();
    this.graphics.setDepth(-100);
    this.graphics.setScrollFactor(0.05);

    // Optical depth decides whether there is a sky at all. A thin atmosphere
    // leaves the stars visible; Titan's haze and Venus's cloud deck do not.
    const surfacePressure = body.atmosphere?.surfacePressure_Pa ?? 0;
    this.visible = surfacePressure < 5000;
    this.hazeAlpha = Math.min(0.85, surfacePressure / 160_000);
    this.hazeColor = skyColorFor(body);

    let state = seed >>> 0;
    const random = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const count = this.visible ? 420 : 0;
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: random(),
        y: random(),
        // Magnitude distribution: many faint, few bright. Real skies look
        // wrong when every star is the same brightness.
        magnitude: Math.pow(random(), 2.4),
      });
    }
  }

  draw(width: number, height: number): void {
    const g = this.graphics;
    g.clear();

    if (this.hazeAlpha > 0.01) {
      g.fillStyle(this.hazeColor, this.hazeAlpha);
      g.fillRect(0, 0, width, height);
    }

    for (const star of this.stars) {
      const brightness = 0.25 + star.magnitude * 0.75;
      const size = star.magnitude > 0.88 ? 1.8 : 1.0;
      g.fillStyle(0xffffff, brightness);
      g.fillRect(star.x * width, star.y * height * 0.8, size, size);
    }
  }

  destroy(): void {
    this.graphics.destroy();
  }
}

/**
 * Sky colour, from the body's actual atmospheric composition.
 *
 * Mars is butterscotch because suspended dust forward-scatters red; Titan is
 * orange from the organic haze; Venus at the surface is a dim reddish brown
 * because only about 3% of sunlight gets down there.
 */
export function skyColorFor(body: CelestialBody): number {
  const atmosphere = body.atmosphere;
  if (!atmosphere) return 0x000000;

  const composition = atmosphere.composition.toLowerCase();
  if (composition.includes("ch4")) return 0xc98a45; // Titan haze
  if (atmosphere.surfacePressure_Pa > 1_000_000) return 0x6d4523; // Venus
  if (composition.includes("co2")) return 0xa9784f; // Mars dust
  if (composition.includes("o2")) return 0x4a7fb5; // Earth
  return 0x101822; // thin nitrogen: nearly black
}
