/**
 * The flight log.
 *
 * Every descent you have flown, kept as its input journal and replayable. This
 * is where a physics game stops being a slot machine: the run where everything
 * went right is still there tomorrow, and so is the one you cannot explain.
 *
 * Verification is deliberately visible. Selecting a run re-simulates it and
 * checks the tick hashes, which is the same check a leaderboard server will run
 * on a submission. Seeing it pass here is how a player learns that the number
 * beside their name is evidence rather than a claim.
 */
import Phaser from "phaser";

import { starGlyphs, rateRun } from "@engine/mission/rating";
import { verifyRecord } from "@engine/replay/record";
import type { FlightRecord } from "@engine/replay/types";
import { flightConfigFor } from "../data/flightConfig";
import { getMission } from "../data/missions";
import { parFor } from "../data/solutions";
import { isReplayable, listRuns, removeRun } from "../store/flightLog";
import { rowsThatFit } from "../ui/layout";
import { BAD, clock, DIM, FAINT, FONT, GOOD, INK, shortDate, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const ROW_HEIGHT = 44;
/** Most rows the list will ever show, however tall the window is. */
const MAX_VISIBLE_ROWS = 12;
/** First row's y. The rows are laid out from here down. */
const LIST_TOP = 140;

/**
 * Space at the bottom the list may not use.
 *
 * The detail paragraph for the selected run is pinned 150 px above the bottom
 * of the viewport, with the verification line and the key legend under it. A
 * fixed twelve rows from y 140 reach y 641, so on any window shorter than
 * about 790 px — which is every browser window on a 768-tall screen — the last
 * rows were drawn straight through the description of the run they name.
 */
const LIST_FOOTER_GUARD = 162;

export class LogScene extends Phaser.Scene {
  private records: FlightRecord[] = [];
  private selected = 0;
  private scrollTop = 0;

  /** Verification is a full re-simulation, so each result is kept once seen. */
  private readonly verified = new Map<string, { ok: boolean; reason: string }>();

  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  private rows: Phaser.GameObjects.Text[] = [];
  private markers: Phaser.GameObjects.Text[] = [];
  private detail!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;

  constructor() {
    super({ key: "Log" });
  }

  create(): void {
    // Phaser never calls `shutdown` by itself — see ./lifecycle. Without this
    // the `owned` list grew by a screenful of text on every visit, all of it
    // already destroyed by the display list.
    this.owned.length = 0;
    teardownOnShutdown(this, () => this.shutdown());

    this.records = listRuns();
    this.selected = 0;
    this.scrollTop = 0;

    this.text(48, 44, "FLIGHT LOG", 30, INK).setLetterSpacing(5);
    this.text(
      48,
      86,
      "Every run is stored as its input journal and re-flown on demand. Nothing here is a screenshot of a score.",
      12,
      DIM
    );

    if (this.records.length === 0) {
      this.text(48, 150, "No flights recorded yet.", 16, FAINT);
      this.text(48, 178, "Fly a mission and it will appear here, replayable and verifiable.", 12, DIM);
    } else {
      this.buildRows();
    }

    this.detail = this.text(48, this.scale.height - 150, "", 12, DIM, {
      wordWrap: { width: Math.min(900, this.scale.width - 96) },
      lineSpacing: 4,
    });
    this.status = this.text(48, this.scale.height - 78, "", 12, WARN);

    this.text(
      48,
      this.scale.height - 46,
      "↑ ↓  select    ENTER  open the debrief    BACKSPACE  delete    ESC  back",
      12,
      DIM
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.select(this.selected + 1));
    keyboard.on("keydown-UP", () => this.select(this.selected - 1));
    keyboard.on("keydown-ENTER", () => this.open());
    keyboard.on("keydown-BACKSPACE", () => this.deleteSelected());
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));

    if (this.records.length > 0) this.select(0);
  }

  /** Rows the current window has room for, above the detail paragraph. */
  private visibleRows(): number {
    return rowsThatFit(
      this.scale.height,
      LIST_TOP,
      ROW_HEIGHT,
      LIST_FOOTER_GUARD,
      MAX_VISIBLE_ROWS
    );
  }

  private buildRows(): void {
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.rows = [];
    this.markers = [];

    const visible = Math.min(this.visibleRows(), this.records.length - this.scrollTop);
    for (let i = 0; i < visible; i++) {
      const index = this.scrollTop + i;
      const y = LIST_TOP + i * ROW_HEIGHT;

      // Rows are rebuilt on every scroll, so they are not registered in
      // `owned` — that list is destroyed once at shutdown and would otherwise
      // fill with the corpses of every row the player ever scrolled past.
      const style = { fontFamily: FONT, fontSize: "13px", color: INK };
      const marker = this.add.text(48, y + 4, "", { ...style, fontSize: "14px", color: GOOD });
      const row = this.add.text(72, y, this.rowText(this.records[index] as FlightRecord), style);
      row.setInteractive({ useHandCursor: true });
      row.on("pointerover", () => this.select(index));
      row.on("pointerdown", () => this.open());

      this.markers.push(marker);
      this.rows.push(row);
    }
  }

  private rowText(record: FlightRecord): string {
    const mission = getMission(record.missionId);
    const rating = this.ratingFor(record);
    const outcome = record.outcome;
    return [
      `${starGlyphs(rating)}  ${mission.name}`.padEnd(30, " "),
      `${outcome.score}`.padStart(5, " "),
      `${outcome.propellantRemaining_kg.toFixed(0)} kg`.padStart(10, " "),
      clock(outcome.time_s).padStart(8, " "),
      `${outcome.missDistance_m.toFixed(0)} m`.padStart(8, " "),
      `  ${shortDate(record.recordedAt_ms)}`,
    ].join("");
  }

  private ratingFor(record: FlightRecord): 0 | 1 | 2 | 3 {
    const mission = getMission(record.missionId);
    return rateRun(
      parFor(mission),
      {
        grade: record.outcome.grade,
        propellantRemaining_kg: record.outcome.propellantRemaining_kg,
        time_s: record.outcome.time_s,
        missDistance_m: record.outcome.missDistance_m,
        verticalSpeed_ms: record.outcome.verticalSpeed_ms,
      },
      mission.vehicle.gear
    ).stars;
  }

  private select(index: number): void {
    if (this.records.length === 0) return;
    this.selected = Phaser.Math.Clamp(index, 0, this.records.length - 1);

    // Keep the selection inside the visible window, scrolling by one.
    const rows = this.visibleRows();
    if (this.selected < this.scrollTop) this.scrollTop = this.selected;
    else if (this.selected >= this.scrollTop + rows) {
      this.scrollTop = this.selected - rows + 1;
    }
    this.buildRows();

    this.rows.forEach((row, i) => {
      const active = this.scrollTop + i === this.selected;
      row.setColor(active ? GOOD : INK);
      (this.markers[i] as Phaser.GameObjects.Text).setText(active ? "▸" : "");
    });

    this.describe(this.records[this.selected] as FlightRecord);
  }

  /**
   * Describe the selected run and verify it.
   *
   * Verification costs a full re-simulation, so it happens on selection rather
   * than for every row in the list — a log of eighty runs would otherwise
   * re-fly eighty descents to draw a list.
   */
  private describe(record: FlightRecord): void {
    const mission = getMission(record.missionId);
    const outcome = record.outcome;

    this.detail.setText(
      [
        `${mission.name} — ${mission.body.name}, ${mission.site}, ${mission.vehicle.name}`,
        `${outcome.grade.toUpperCase()} · touchdown ${outcome.verticalSpeed_ms.toFixed(
          2
        )} m/s down, ${outcome.horizontalSpeed_ms.toFixed(2)} m/s across · ${(
          (outcome.tiltError_rad * 180) /
          Math.PI
        ).toFixed(1)}° off the local slope`,
        `${record.ticks} ticks · journal ${record.journal.length} characters · hash ${record.finalHash}`,
      ].join("\n")
    );

    if (!isReplayable(record)) {
      this.status
        .setColor(WARN)
        .setText(`Recorded on engine v${record.version}; this build cannot replay it.`);
      return;
    }

    const cached = this.verified.get(record.finalHash);
    if (cached) {
      this.showVerification(cached);
      return;
    }

    this.status.setColor(DIM).setText("Verifying…");
    // Deferred by a frame so the "Verifying…" line actually paints before the
    // simulation blocks the thread.
    this.time.delayedCall(16, () => {
      if (this.records[this.selected]?.finalHash !== record.finalHash) return;
      // Par is handed over so the *score* is verified as well as the flight:
      // without it the check stops at the touchdown numbers, and the score is
      // the field a forged record would be lying about.
      const result = verifyRecord(
        flightConfigFor(mission, record.seed),
        record,
        parFor(mission).propellantRemaining_kg
      );
      this.verified.set(record.finalHash, { ok: result.ok, reason: result.reason });
      this.showVerification({ ok: result.ok, reason: result.reason });
    });
  }

  private showVerification(result: { ok: boolean; reason: string }): void {
    if (result.ok) {
      this.status.setColor(GOOD).setText("VERIFIED — the journal re-simulates to the recorded hash.");
    } else {
      this.status.setColor(BAD).setText(`NOT VERIFIED — ${result.reason}`);
    }
  }

  private open(): void {
    const record = this.records[this.selected];
    if (!record) return;
    if (!isReplayable(record)) return;
    this.scene.start("Debrief", { record, returnTo: "Log", resumeTo: "Log" });
  }

  private deleteSelected(): void {
    const record = this.records[this.selected];
    if (!record) return;
    removeRun(record.finalHash, record.recordedAt_ms);
    this.scene.restart();
  }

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
    for (const key of ["DOWN", "UP", "ENTER", "BACKSPACE", "ESC"]) {
      keyboard?.off(`keydown-${key}`);
    }
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    for (const object of this.owned) object.destroy();
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
  }
}
