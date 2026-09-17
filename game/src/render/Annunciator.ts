/**
 * The caution and warning panel, in flight.
 *
 * Top right, clear of the instrument column on the left and the attitude ball
 * at the bottom right, and clear of the ground under the vehicle — a lamp
 * drawn over the landing zone would be a fault of its own.
 *
 * Typography and vector marks only, no emoji: a lamp is a filled, half or
 * hollow square from `contingencyFormat`, so the panel reads the same on a
 * phone, in a screenshot and for a player who cannot separate red from amber.
 *
 * The flash is driven by mission time rather than the wall clock, so a paused
 * or slow frame does not make the alarm stutter, and two pilots watching the
 * same replay see the same panel.
 */
import Phaser from "phaser";

import type { AbortCapability, AnnunciatorState } from "@engine/contingency";
import { abortColor, abortLine, severityColor, severityMark } from "../ui/contingencyFormat";
import { BAD, DIM, FAINT, FONT, HEX, INK } from "../ui/theme";

/** Lamps the panel has room for. Beyond this the loudest are shown. */
const MAX_LAMPS = 4;

const PANEL_WIDTH = 288;
const ROW_HEIGHT = 20;
const MARGIN = 24;

/** Flashes per second for a fresh lamp and for the master alarm. */
const FLASH_HZ = 2.5;

export class Annunciator {
  private readonly frame: Phaser.GameObjects.Graphics;
  private readonly title: Phaser.GameObjects.Text;
  private readonly alarm: Phaser.GameObjects.Text;
  private readonly abort: Phaser.GameObjects.Text;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly overflow: Phaser.GameObjects.Text;
  private readonly lamps: Phaser.GameObjects.Text[] = [];

  constructor(scene: Phaser.Scene) {
    this.frame = scene.add.graphics().setScrollFactor(0).setDepth(100);

    const mk = (size: number, color: string): Phaser.GameObjects.Text =>
      scene.add
        .text(0, 0, "", { fontFamily: FONT, fontSize: `${size}px`, color })
        .setScrollFactor(0)
        .setDepth(101);

    this.title = mk(11, DIM).setText("CAUTION & WARNING");
    this.alarm = mk(13, BAD);
    this.abort = mk(12, FAINT);
    this.hint = mk(10, FAINT);
    this.overflow = mk(11, DIM);
    for (let i = 0; i < MAX_LAMPS; i++) this.lamps.push(mk(13, INK));
  }

  /**
   * Redraw the panel.
   *
   * `time_s` is mission time, used only for the flash phase. Everything else
   * comes from the runtime, so the panel cannot claim a fault the flight does
   * not have.
   */
  update(
    panel: AnnunciatorState,
    capability: AbortCapability | null,
    abortDeclared: boolean,
    time_s: number,
    width: number
  ): void {
    const x = width - PANEL_WIDTH - MARGIN;
    let y = MARGIN;

    const shown = panel.lights.slice(0, MAX_LAMPS);
    const hiddenCount = panel.lights.length - shown.length;
    const rows = shown.length + (hiddenCount > 0 ? 1 : 0);

    this.title.setPosition(x, y);
    y += 18;

    // A fresh lamp blinks; a settled one is steady. On the phase-off half of a
    // blink the lamp dims rather than disappearing, because a lamp that leaves
    // the panel and comes back reads as a second fault.
    const phaseOn = Math.floor(time_s * FLASH_HZ) % 2 === 0;

    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i]!;
      const light = shown[i];
      if (!light) {
        lamp.setText("");
        continue;
      }

      const countdown =
        light.clearsIn_s === null ? "" : `  ${light.clearsIn_s.toFixed(1)} s`;
      lamp.setPosition(x, y);
      lamp.setText(`${severityMark(light.severity)}  ${light.label}${countdown}`);
      lamp.setColor(light.fresh && !phaseOn ? FAINT : severityColor(light.severity));
      y += ROW_HEIGHT;
    }

    // Its own row rather than one of the lamps: the panel sorts loudest first,
    // so the four on show are the four that matter, and overwriting the fourth
    // to say "+1 more" would hide a warning to announce an advisory.
    this.overflow.setPosition(x, y);
    this.overflow.setText(hiddenCount > 0 ? `+${hiddenCount} more` : "");
    if (hiddenCount > 0) y += ROW_HEIGHT;

    this.alarm.setPosition(x, y + 4);
    this.alarm.setText(panel.masterAlarm ? "MASTER ALARM   K to acknowledge" : "");
    this.alarm.setColor(phaseOn ? BAD : FAINT);
    if (panel.masterAlarm) y += ROW_HEIGHT + 4;

    this.abort.setPosition(x, y + 6);
    this.abort.setText(abortDeclared ? `ABORT DECLARED  ·  climb out` : abortLine(capability));
    this.abort.setColor(abortDeclared ? INK : abortColor(capability));

    this.hint.setPosition(x, y + 24);
    this.hint.setText(abortDeclared ? "" : "J  declare abort");

    const height = 34 + rows * ROW_HEIGHT + (panel.masterAlarm ? ROW_HEIGHT + 4 : 0) + 44;
    this.frame.clear();
    this.frame.fillStyle(HEX.panel, 0.82);
    this.frame.fillRect(x - 12, MARGIN - 10, PANEL_WIDTH, height);
    this.frame.lineStyle(1, panel.masterAlarm && phaseOn ? HEX.bad : HEX.grid, 1);
    this.frame.strokeRect(x - 12, MARGIN - 10, PANEL_WIDTH, height);
  }

  destroy(): void {
    this.frame.destroy();
    this.title.destroy();
    this.alarm.destroy();
    this.abort.destroy();
    this.hint.destroy();
    this.overflow.destroy();
    for (const lamp of this.lamps) lamp.destroy();
  }
}
