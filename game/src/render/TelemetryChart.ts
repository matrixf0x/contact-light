/**
 * The strip chart.
 *
 * One channel at a time, your trace against the solver's, with the event
 * timeline marked underneath and a playhead tied to the scrubber. Drawn in
 * screen space with its own transform rather than through the camera, because
 * it sits beside a world-space view of the same flight and the two must not
 * share a zoom.
 *
 * Axes are labelled with real units and the extremes are printed as numbers.
 * A chart of a physics game that does not say what its axis is worth is
 * decoration; this one is an instrument.
 */
import Phaser from "phaser";

import {
  CHANNELS,
  channelRange,
  type TelemetryChannel,
} from "@engine/replay/telemetry";
import type { TelemetrySeries } from "@engine/replay/types";
import { DIM, FAINT, FONT, HEX, INK } from "../ui/theme";

export interface ChartRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Vertical room reserved under the plot for the event tick marks. */
const EVENT_BAND_H = 14;

export class TelemetryChart {
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly title: Phaser.GameObjects.Text;
  private readonly highLabel: Phaser.GameObjects.Text;
  private readonly lowLabel: Phaser.GameObjects.Text;
  private readonly readout: Phaser.GameObjects.Text;
  private readonly timeLabel: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, depth = 40) {
    this.graphics = scene.add.graphics().setScrollFactor(0).setDepth(depth);

    const text = (size: number, color: string): Phaser.GameObjects.Text =>
      scene.add
        .text(0, 0, "", { fontFamily: FONT, fontSize: `${size}px`, color })
        .setScrollFactor(0)
        .setDepth(depth + 1);

    this.title = text(11, DIM);
    this.highLabel = text(10, FAINT);
    this.lowLabel = text(10, FAINT);
    this.readout = text(15, INK);
    this.timeLabel = text(10, FAINT);
  }

  /**
   * Redraw.
   *
   * `ghost` is optional and, from every caller today, always null — see
   * `ReplayStage`'s class doc for why. Without it the chart is still the
   * player's own flight rather than an empty panel.
   */
  draw(
    rect: ChartRect,
    channel: TelemetryChannel,
    run: TelemetrySeries,
    ghost: TelemetrySeries | null,
    playheadTick: number
  ): void {
    const g = this.graphics;
    g.clear();

    const info = CHANNELS[channel];
    const plotH = rect.height - EVENT_BAND_H;
    const series = ghost ? [run, ghost] : [run];
    const range = channelRange(channel, series);
    // Both flights share a time axis so the traces can be read against each
    // other: ignition ten seconds late has to *look* ten seconds late.
    const maxTicks = Math.max(run.ticks, ghost ? ghost.ticks : 0, 1);

    g.fillStyle(HEX.panel, 0.82);
    g.fillRect(rect.x, rect.y, rect.width, rect.height);

    // Grid: quarters vertically, ten-second marks horizontally.
    g.lineStyle(1, HEX.grid, 1);
    for (let i = 0; i <= 4; i++) {
      const y = rect.y + (plotH * i) / 4;
      g.beginPath();
      g.moveTo(rect.x, y);
      g.lineTo(rect.x + rect.width, y);
      g.strokePath();
    }

    const secondsTotal = maxTicks / 120;
    const gridStep = secondsTotal > 120 ? 30 : secondsTotal > 40 ? 10 : 5;
    for (let t = gridStep; t < secondsTotal; t += gridStep) {
      const x = rect.x + (t / secondsTotal) * rect.width;
      g.beginPath();
      g.moveTo(x, rect.y);
      g.lineTo(x, rect.y + plotH);
      g.strokePath();
    }

    // Zero line for channels that go both ways — vertical speed is the one
    // that matters, because the sign is the difference between descending and
    // climbing and the reader must see the crossing.
    if (info.signed && range.min < 0 && range.max > 0) {
      const zeroY = rect.y + plotH - ((0 - range.min) / (range.max - range.min)) * plotH;
      g.lineStyle(1, HEX.dim, 0.6);
      g.beginPath();
      g.moveTo(rect.x, zeroY);
      g.lineTo(rect.x + rect.width, zeroY);
      g.strokePath();
    }

    if (ghost) this.trace(ghost, channel, rect, plotH, range, maxTicks, HEX.ghost, 0.75, 1.5);
    this.trace(run, channel, rect, plotH, range, maxTicks, HEX.good, 1, 2);

    // Events, as tick marks under the plot with the nearest one named by the
    // debrief screen itself.
    for (const event of run.events) {
      const x = rect.x + (event.tick / maxTicks) * rect.width;
      const near = Math.abs(event.tick - playheadTick) < maxTicks * 0.02;
      g.lineStyle(near ? 2 : 1, near ? HEX.warn : HEX.dim, near ? 1 : 0.7);
      g.beginPath();
      g.moveTo(x, rect.y + plotH + 3);
      g.lineTo(x, rect.y + plotH + EVENT_BAND_H - 2);
      g.strokePath();
    }

    // Playhead.
    const headX = rect.x + (Math.min(playheadTick, maxTicks) / maxTicks) * rect.width;
    g.lineStyle(1, HEX.ink, 0.9);
    g.beginPath();
    g.moveTo(headX, rect.y);
    g.lineTo(headX, rect.y + plotH);
    g.strokePath();

    this.title.setPosition(rect.x + 8, rect.y + 6).setText(`${info.label}  (${info.unit})`);
    this.highLabel.setPosition(rect.x + 8, rect.y + 22).setText(format(range.max));
    this.lowLabel.setPosition(rect.x + 8, rect.y + plotH - 14).setText(format(range.min));

    const value = valueAt(run, channel, playheadTick);
    this.readout
      .setPosition(rect.x + rect.width - 150, rect.y + 6)
      .setText(`${format(value)} ${info.unit}`);
    this.timeLabel
      .setPosition(rect.x + rect.width - 150, rect.y + 26)
      .setText(`T+${(playheadTick / 120).toFixed(1)} s`);
  }

  private trace(
    series: TelemetrySeries,
    channel: TelemetryChannel,
    rect: ChartRect,
    plotH: number,
    range: { readonly min: number; readonly max: number },
    maxTicks: number,
    color: number,
    alpha: number,
    width: number
  ): void {
    const read = CHANNELS[channel].read;
    const span = range.max - range.min;
    const g = this.graphics;

    g.lineStyle(width, color, alpha);
    g.beginPath();
    series.samples.forEach((sample, index) => {
      const x = rect.x + (sample.tick / maxTicks) * rect.width;
      const y = rect.y + plotH - ((read(sample) - range.min) / span) * plotH;
      if (index === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokePath();
  }

  destroy(): void {
    this.graphics.destroy();
    this.title.destroy();
    this.highLabel.destroy();
    this.lowLabel.destroy();
    this.readout.destroy();
    this.timeLabel.destroy();
  }
}

function valueAt(series: TelemetrySeries, channel: TelemetryChannel, tick: number): number {
  const read = CHANNELS[channel].read;
  const samples = series.samples;
  if (samples.length === 0) return 0;

  let chosen = samples[0];
  for (const sample of samples) {
    if (sample.tick > tick) break;
    chosen = sample;
  }
  return read(chosen);
}

/** Three significant figures without exponent noise on small numbers. */
function format(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 1000) return value.toFixed(0);
  if (magnitude >= 100) return value.toFixed(1);
  return value.toFixed(2);
}
