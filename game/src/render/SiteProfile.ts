/**
 * The ground an expedition would be flown against, before flying it.
 *
 * An expedition's terrain is derived from its seed, so the only way to know
 * whether a site is a plain or a crater wall is to look at it. This draws the
 * stretch of profile between the release point and the pad — the part the
 * descent actually crosses — with the release point, the pad and the straight
 * line between them marked.
 *
 * It exists so the re-roll key means something. Without a picture, changing a
 * seed is changing a four-character tag.
 */
import Phaser from "phaser";

import type { CelestialBody } from "@engine/bodies/types";
import { elevationAt, type TerrainProfile } from "@engine/terrain/profile";
import { DIM, FONT, HEX } from "../ui/theme";

export interface ProfileRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Padding inside the frame so nothing is drawn against the edge. */
const INSET = 14;

/** Columns of terrain sampled across the frame, whatever the span. */
const COLUMNS = 180;

/** Fraction of the crossrange added to each side, so the pad is never on the edge. */
const MARGIN_FRACTION = 0.18;

export class SiteProfile {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly scaleLabel: Phaser.GameObjects.Text;
  private readonly noteLabel: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, depth = 6) {
    this.graphics = scene.add.graphics().setDepth(depth);
    this.scaleLabel = scene.add
      .text(0, 0, "", { fontFamily: FONT, fontSize: "10px", color: DIM })
      .setDepth(depth + 1);
    this.noteLabel = scene.add
      .text(0, 0, "", { fontFamily: FONT, fontSize: "10px", color: DIM })
      .setDepth(depth + 1);
  }

  /**
   * Draw a site.
   *
   * `startAltitude_m` is clearance above the ground directly beneath the
   * release point, which is what the flight model means by altitude — so the
   * release marker is placed at that clearance plus the local elevation, not
   * at an absolute height.
   */
  draw(
    rect: ProfileRect,
    profile: TerrainProfile,
    body: CelestialBody,
    startX_m: number,
    startAltitude_m: number,
    targetX_m: number
  ): void {
    const g = this.graphics;
    g.clear();

    g.fillStyle(HEX.panel, 0.9);
    g.fillRect(rect.x, rect.y, rect.width, rect.height);
    g.lineStyle(1, HEX.grid, 1);
    g.strokeRect(rect.x, rect.y, rect.width, rect.height);

    const span = Math.abs(targetX_m - startX_m);
    const margin = Math.max(span * MARGIN_FRACTION, profile.sampleSpacing_m * 4);
    const minX = Math.min(startX_m, targetX_m) - margin;
    const maxX = Math.max(startX_m, targetX_m) + margin;
    const spanX = Math.max(maxX - minX, 1);

    const releaseY = elevationAt(profile, startX_m) + startAltitude_m;
    let minY = releaseY;
    let maxY = releaseY;
    const step = spanX / COLUMNS;
    for (let i = 0; i <= COLUMNS; i++) {
      const elevation = elevationAt(profile, minX + i * step);
      if (elevation < minY) minY = elevation;
      if (elevation > maxY) maxY = elevation;
    }
    const padY = Math.max((maxY - minY) * 0.1, 1);
    minY -= padY;
    const spanY = Math.max(maxY - minY + padY, 1);

    const innerW = rect.width - INSET * 2;
    const innerH = rect.height - INSET * 2;
    // Independent axis scales here, unlike the debrief stage: a descent that
    // is four kilometres tall and four hundred metres wide would otherwise be
    // a vertical line two pixels across.
    const toX = (x: number): number => rect.x + INSET + ((x - minX) / spanX) * innerW;
    const toY = (y: number): number => rect.y + rect.height - INSET - ((y - minY) / spanY) * innerH;

    const brightness = Math.min(1, body.albedo * 0.9 + 0.16);
    const surface = greyFrom(brightness);

    // Filled ground, so the shape reads at a glance rather than as a squiggle.
    g.fillStyle(surface, 0.4);
    g.beginPath();
    g.moveTo(toX(minX), rect.y + rect.height - 1);
    for (let i = 0; i <= COLUMNS; i++) {
      const x = minX + i * step;
      g.lineTo(toX(x), toY(elevationAt(profile, x)));
    }
    g.lineTo(toX(maxX), rect.y + rect.height - 1);
    g.closePath();
    g.fillPath();

    g.lineStyle(1.5, surface, 1);
    g.beginPath();
    for (let i = 0; i <= COLUMNS; i++) {
      const x = minX + i * step;
      const px = toX(x);
      const py = toY(elevationAt(profile, x));
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.strokePath();

    // The straight line from release to pad: not the trajectory, but the
    // geometry the descent has to solve.
    const releasePx = toX(startX_m);
    const releasePy = toY(releaseY);
    const padPx = toX(targetX_m);
    const padPy = toY(elevationAt(profile, targetX_m));

    g.lineStyle(1, HEX.ghost, 0.5);
    g.beginPath();
    g.moveTo(releasePx, releasePy);
    g.lineTo(padPx, padPy);
    g.strokePath();

    // Release point: a hollow ring, the same vocabulary as the hollow star.
    g.lineStyle(1.5, HEX.good, 1);
    g.strokeCircle(releasePx, releasePy, 4);

    // Pad: a bracket on the ground, wide enough to read at this scale.
    const padHalf = Math.max(5, innerW * 0.012);
    g.lineStyle(2, HEX.warn, 1);
    g.beginPath();
    g.moveTo(padPx - padHalf, padPy);
    g.lineTo(padPx + padHalf, padPy);
    g.moveTo(padPx, padPy);
    g.lineTo(padPx, padPy - 8);
    g.strokePath();

    this.scaleLabel
      .setText(`${spanX.toFixed(0)} m across  ·  ${spanY.toFixed(0)} m tall`)
      .setPosition(rect.x + INSET, rect.y + rect.height - 16);

    // The honesty label. Until the DEM import lands, every profile in the game
    // is modelled, and the screen says so rather than implying a survey.
    this.noteLabel
      .setText(profile.measured ? profile.source : "modelled terrain — no DEM imported")
      .setPosition(rect.x + INSET, rect.y + 6);
  }

  destroy(): void {
    this.graphics.destroy();
    this.scaleLabel.destroy();
    this.noteLabel.destroy();
  }
}

/** Neutral grey at a given brightness — the same ramp the debrief stage uses. */
function greyFrom(brightness: number): number {
  const level = Math.round(70 + brightness * 150);
  return (level << 16) | (level << 8) | level;
}
