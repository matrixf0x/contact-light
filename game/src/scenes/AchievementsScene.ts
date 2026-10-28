/**
 * Achievements board.
 *
 * Every row here is a real read over the flight log and contingency log —
 * see ../store/achievements. Locked rows show the same description an
 * unlocked one does, because a milestone a player cannot see the shape of
 * is not a goal, it is a surprise with no way to aim for it.
 */
import Phaser from "phaser";

import { listAchievements } from "../store/achievements";
import { rowsThatFit } from "../ui/layout";
import { DIM, FAINT, FONT, GOOD, INK } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const ROW_HEIGHT = 56;
const LIST_TOP = 150;
const MAX_VISIBLE_ROWS = 8;
const LIST_FOOTER_GUARD = 70;

export class AchievementsScene extends Phaser.Scene {
  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  private scrollTop = 0;
  private entries: ReturnType<typeof listAchievements> = [];

  constructor() {
    super({ key: "Achievements" });
  }

  create(): void {
    this.owned.length = 0;
    this.scrollTop = 0;
    teardownOnShutdown(this, () => this.shutdown());

    this.entries = listAchievements();
    const unlockedCount = this.entries.filter((e) => e.unlocked).length;

    this.text(48, 44, "ACHIEVEMENTS", 30, INK).setLetterSpacing(5);
    this.text(
      48,
      86,
      `${unlockedCount} of ${this.entries.length} earned — every one read straight off the flight log and the contingency board, nothing tracked twice.`,
      12,
      DIM,
      { wordWrap: { width: Math.min(900, this.scale.width - 96) } }
    );

    this.buildRows();

    this.text(
      48,
      this.scale.height - 32,
      `↑ ↓  scroll    ESC  back`,
      12,
      DIM
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.scroll(1));
    keyboard.on("keydown-UP", () => this.scroll(-1));
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));
  }

  private visibleRows(): number {
    return rowsThatFit(this.scale.height, LIST_TOP, ROW_HEIGHT, LIST_FOOTER_GUARD, MAX_VISIBLE_ROWS);
  }

  private scroll(delta: number): void {
    const rows = this.visibleRows();
    const maxTop = Math.max(0, this.entries.length - rows);
    this.scrollTop = Phaser.Math.Clamp(this.scrollTop + delta, 0, maxTop);
    this.buildRows();
  }

  private buildRows(): void {
    for (const object of this.rowObjects) object.destroy();
    this.rowObjects = [];

    const rows = this.visibleRows();
    const visible = Math.min(rows, this.entries.length - this.scrollTop);

    for (let i = 0; i < visible; i++) {
      const entry = this.entries[this.scrollTop + i]!;
      const y = LIST_TOP + i * ROW_HEIGHT;
      const color = entry.unlocked ? GOOD : FAINT;
      const marker = entry.unlocked ? "●" : "○";

      this.rowObjects.push(
        this.add.text(48, y, `${marker}  ${entry.achievement.title}`, {
          fontFamily: FONT,
          fontSize: "16px",
          color,
        })
      );
      this.rowObjects.push(
        this.add.text(72, y + 22, entry.achievement.description, {
          fontFamily: FONT,
          fontSize: "12px",
          color: entry.unlocked ? DIM : FAINT,
          wordWrap: { width: Math.min(820, this.scale.width - 120) },
        })
      );
    }
  }

  private rowObjects: Phaser.GameObjects.GameObject[] = [];

  private text(
    x: number,
    y: number,
    value: string,
    size: number,
    color: string,
    extra: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {}
  ): Phaser.GameObjects.Text {
    const t = this.add.text(x, y, value, {
      fontFamily: FONT,
      fontSize: `${size}px`,
      color,
      ...extra,
    });
    this.owned.push(t);
    return t;
  }

  shutdown(): void {
    const keyboard = this.input.keyboard;
    for (const key of ["DOWN", "UP", "ESC"]) keyboard?.off(`keydown-${key}`);
    for (const object of this.rowObjects) object.destroy();
    for (const object of this.owned) object.destroy();
    this.rowObjects = [];
    this.owned.length = 0;
  }
}
