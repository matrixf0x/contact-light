/**
 * Mission select.
 *
 * Every entry shows the body's real numbers, because those numbers are the
 * difficulty. Knowing Titan is 1.35 m/s² with 5.4 kg/m³ of air tells an
 * informed player more than any star rating would.
 */
import Phaser from "phaser";

import { escapeVelocity } from "@engine/bodies/environment";
import { MISSIONS, type Mission } from "../data/missions";

const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";
const INK = "#e8eef8";
const DIM = "#7f8b9e";
const ACCENT = "#5fe0a8";

export class MenuScene extends Phaser.Scene {
  private rows: Phaser.GameObjects.Container[] = [];
  private selected = 0;
  private briefText!: Phaser.GameObjects.Text;

  constructor() {
    super({ key: "Menu" });
  }

  create(): void {
    const width = this.scale.width;
    const height = this.scale.height;

    this.add
      .text(48, 48, "CONTACT LIGHT", {
        fontFamily: FONT,
        fontSize: "38px",
        color: INK,
      })
      .setLetterSpacing(6);

    this.add.text(48, 96, "A landing simulator for the real solar system", {
      fontFamily: FONT,
      fontSize: "14px",
      color: DIM,
    });

    const startY = 160;
    const rowHeight = 64;

    MISSIONS.forEach((mission, index) => {
      const container = this.add.container(48, startY + index * rowHeight);

      const marker = this.add.text(0, 6, "", {
        fontFamily: FONT,
        fontSize: "16px",
        color: ACCENT,
      });

      const title = this.add.text(28, 0, mission.name.toUpperCase(), {
        fontFamily: FONT,
        fontSize: "18px",
        color: INK,
      });

      const site = this.add.text(28, 24, `${mission.body.name}  ·  ${mission.site}`, {
        fontFamily: FONT,
        fontSize: "12px",
        color: DIM,
      });

      const stats = this.add.text(28, 42, this.statLine(mission), {
        fontFamily: FONT,
        fontSize: "11px",
        color: DIM,
      });

      container.add([marker, title, site, stats]);
      container.setSize(640, rowHeight);
      container.setInteractive(
        new Phaser.Geom.Rectangle(0, 0, 640, rowHeight),
        Phaser.Geom.Rectangle.Contains
      );
      container.on("pointerover", () => this.select(index));
      container.on("pointerdown", () => this.launch());

      this.rows.push(container);
    });

    this.briefText = this.add.text(48, height - 140, "", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
      wordWrap: { width: Math.min(760, width - 96) },
      lineSpacing: 5,
    });

    this.add.text(48, height - 48, "ARROWS select   ENTER fly   ·   in flight: W/S throttle, A/D rotate, R restart", {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
    });

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.select(this.selected + 1));
    keyboard.on("keydown-UP", () => this.select(this.selected - 1));
    keyboard.on("keydown-ENTER", () => this.launch());
    keyboard.on("keydown-SPACE", () => this.launch());

    this.select(0);
  }

  private statLine(mission: Mission): string {
    const body = mission.body;
    const air = body.atmosphere
      ? `${body.atmosphere.surfaceDensity_kgm3} kg/m³ ${body.atmosphere.composition.split(",")[0]}`
      : "no atmosphere";
    return [
      `g ${body.surfaceGravity_ms2} m/s²`,
      air,
      `escape ${(escapeVelocity(body) / 1000).toFixed(2)} km/s`,
      `gear limit ${mission.vehicle.gear.maxVerticalSpeed_ms} m/s`,
    ].join("   ·   ");
  }

  private select(index: number): void {
    this.selected = Phaser.Math.Wrap(index, 0, MISSIONS.length);
    this.rows.forEach((row, i) => {
      const marker = row.getAt(0) as Phaser.GameObjects.Text;
      const title = row.getAt(1) as Phaser.GameObjects.Text;
      const active = i === this.selected;
      marker.setText(active ? "▸" : "");
      title.setColor(active ? ACCENT : INK);
    });
    this.briefText.setText(MISSIONS[this.selected]!.brief);
  }

  private launch(): void {
    this.scene.start("Flight", { missionId: MISSIONS[this.selected]!.id });
  }
}
