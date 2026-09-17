/**
 * The fault timeline, for the report.
 *
 * One bar per fault against mission time, so the shape of the flight is
 * visible at a glance: what came in when, what overlapped, what was still
 * active at the end. An accident report is mostly a timeline, and reading this
 * next to the debrief's telemetry trace is how a pilot works out whether the
 * fault or the reaction to it lost the vehicle.
 *
 * Vector marks and typography only. The bar's colour is its severity, taken
 * from the same palette the in-flight panel uses.
 */
import Phaser from "phaser";

import type { FaultEntry, FaultSeverity } from "@engine/contingency";
import { severityColor } from "../ui/contingencyFormat";
import { DIM, FAINT, FONT, HEX } from "../ui/theme";

const ROW_HEIGHT = 22;
const LABEL_WIDTH = 132;
/** Height of a bar inside its row, px. */
const BAR_HEIGHT = 8;

/** A moment worth a tick mark on the axis. */
export interface StripMarker {
  readonly time_s: number;
  readonly label: string;
}

export class FaultStrip {
  private readonly scene: Phaser.Scene;
  private readonly bars: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.bars = scene.add.graphics().setDepth(4);
  }

  /** Total height this strip will occupy for a given fault count, px. */
  static heightFor(faultCount: number): number {
    return 30 + faultCount * ROW_HEIGHT;
  }

  draw(
    x: number,
    y: number,
    width: number,
    faults: readonly FaultEntry[],
    duration_s: number,
    markers: readonly StripMarker[] = []
  ): void {
    for (const label of this.labels) label.destroy();
    this.labels = [];

    const g = this.bars;
    g.clear();

    const trackX = x + LABEL_WIDTH;
    const trackWidth = Math.max(60, width - LABEL_WIDTH);
    // A zero-length flight would divide by zero and put every bar at the
    // origin; one second of axis is the smallest honest denominator.
    const span = Math.max(1, duration_s);
    const atTime = (time_s: number): number =>
      trackX + Phaser.Math.Clamp(time_s / span, 0, 1) * trackWidth;

    // Axis, with a tick every ten seconds so the bars have something to be
    // read against.
    g.lineStyle(1, HEX.grid, 1);
    g.beginPath();
    g.moveTo(trackX, y);
    g.lineTo(trackX + trackWidth, y);
    g.strokePath();

    for (let t = 0; t <= span; t += 10) {
      const tx = atTime(t);
      g.lineStyle(1, HEX.grid, 1);
      g.beginPath();
      g.moveTo(tx, y - 4);
      g.lineTo(tx, y);
      g.strokePath();
      this.text(tx - 8, y - 18, `${t.toFixed(0)}`, 9, FAINT);
    }

    faults.forEach((fault, index) => {
      const rowY = y + 12 + index * ROW_HEIGHT;
      this.text(x, rowY - 3, fault.label, 10, severityColor(fault.severity));

      const from = atTime(fault.armedTime_s);
      const to = atTime(fault.clearedTime_s ?? span);
      g.fillStyle(colorNumber(fault.severity), 0.85);
      g.fillRect(from, rowY, Math.max(2, to - from), BAR_HEIGHT);

      // An unresolved fault gets an open end rather than a squared one, so
      // "still active at the end" is visible without reading the caption.
      if (fault.clearedTime_s === null) {
        g.lineStyle(1, colorNumber(fault.severity), 1);
        g.beginPath();
        g.moveTo(to, rowY - 3);
        g.lineTo(to, rowY + BAR_HEIGHT + 3);
        g.strokePath();
      }
    });

    const bottom = y + 12 + faults.length * ROW_HEIGHT;
    for (const marker of markers) {
      const mx = atTime(marker.time_s);
      g.lineStyle(1, HEX.ink, 0.5);
      g.beginPath();
      g.moveTo(mx, y);
      g.lineTo(mx, bottom);
      g.strokePath();
      this.text(mx + 4, bottom, marker.label, 9, DIM);
    }
  }

  private text(
    x: number,
    y: number,
    value: string,
    size: number,
    color: string
  ): Phaser.GameObjects.Text {
    const t = this.scene.add
      .text(x, y, value, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setDepth(5);
    this.labels.push(t);
    return t;
  }

  destroy(): void {
    this.bars.destroy();
    for (const label of this.labels) label.destroy();
    this.labels = [];
  }
}

/** The same three severities as `severityColor`, as Graphics numbers. */
function colorNumber(severity: FaultSeverity): number {
  if (severity === "warning") return HEX.bad;
  if (severity === "caution") return HEX.warn;
  return HEX.dim;
}
