/**
 * The atlas.
 *
 * Mission select offers six authored descents. The body catalogue holds
 * twenty-seven real worlds, which means twenty-one of them were data nobody
 * could fly. This is the screen that changes that: every body with its
 * measured numbers, the roster's verdict on it, and a way through to a descent
 * derived from those numbers rather than authored by hand.
 *
 * Two orderings, because they answer different questions. Catalogue order
 * ("where is this?") groups moons with their planet; challenge order ("what
 * can I actually land on?") sorts by the analytic difficulty index and pushes
 * the worlds nothing can reach to the end — where their reasons are the most
 * interesting reading in the game.
 */
import Phaser from "phaser";

import { getBody } from "@engine/bodies/catalog";
import { getVehicle } from "@engine/sim/vehicles";
import {
  atlasOrder,
  dailyExpeditionAt,
  millisUntilNextDaily,
  type AtlasOrder,
  type BodySurvey,
  type ExpeditionRef,
} from "@engine/expedition";
import { expeditionIdFor } from "../data/expeditions";
import { bestRunFor } from "../store/flightLog";
import {
  airLine,
  challengeBar,
  countdown,
  escapeLine,
  gravityLine,
  qualityColor,
  rosterColor,
  rosterLine,
  temperatureLine,
} from "../ui/atlasFormat";
import { rowsThatFit } from "../ui/layout";
import { BAD, DIM, FAINT, FONT, GOOD, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const ROW_HEIGHT = 38;
/** Most rows the list will ever show, however tall the window is. */
const MAX_VISIBLE_ROWS = 12;
const LIST_TOP = 214;

/**
 * Space at the bottom the list may not use.
 *
 * The key legend sits 46 px up and each row carries a sub-line under it, so the
 * guard is the legend plus a row's own overhang. Without it the twelfth row of
 * a fixed twelve was drawn over the legend on any window shorter than about
 * 740 px — which is an ordinary browser window on a 768-tall laptop screen.
 */
const LIST_FOOTER_GUARD = 72;

export class AtlasScene extends Phaser.Scene {
  private surveys: readonly BodySurvey[] = [];
  private order: AtlasOrder = "system";
  private selected = 0;
  private scrollTop = 0;

  /** Text built once per visit and destroyed at shutdown. */
  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  /** Rows are rebuilt on every scroll, so they are destroyed as they go. */
  private rows: Phaser.GameObjects.Text[] = [];
  private markers: Phaser.GameObjects.Text[] = [];

  private detail!: Phaser.GameObjects.Text;
  private detailHead!: Phaser.GameObjects.Text;
  private orderLabel!: Phaser.GameObjects.Text;
  private dailyLine!: Phaser.GameObjects.Text;
  private dailyNote!: Phaser.GameObjects.Text;

  /** Resolved once the daily has been picked and certified. */
  private daily: ExpeditionRef | null = null;

  constructor() {
    super({ key: "Atlas" });
  }

  create(): void {
    // Phaser reuses the instance and never calls `shutdown` itself — see
    // ./lifecycle. Everything `create` accumulates has to be reset here too,
    // or the next visit reads game objects the display list already destroyed.
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
    this.selected = 0;
    this.scrollTop = 0;
    this.daily = null;
    teardownOnShutdown(this, () => this.shutdown());

    this.surveys = atlasOrder(this.order);

    this.text(48, 44, "THE ATLAS", 30, INK).setLetterSpacing(5);
    this.text(
      48,
      86,
      "Twenty-seven real worlds with their measured numbers. Every descent below is derived from those numbers and certified by the autopilot before you fly it.",
      12,
      DIM,
      { wordWrap: { width: Math.min(900, this.scale.width - 96) }, lineSpacing: 4 }
    );

    this.dailyHeader();

    this.orderLabel = this.text(48, LIST_TOP - 26, "", 11, DIM);
    this.detailHead = this.text(this.detailX(), LIST_TOP - 26, "", 11, DIM);
    this.detail = this.text(this.detailX(), LIST_TOP, "", 12, DIM, {
      wordWrap: { width: Math.max(220, this.scale.width - this.detailX() - 48) },
      lineSpacing: 5,
    });

    this.text(
      48,
      this.scale.height - 46,
      "↑ ↓  select world    ENTER  choose a spacecraft    O  order    D  descent of the day    ESC  back",
      12,
      DIM
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.select(this.selected + 1));
    keyboard.on("keydown-UP", () => this.select(this.selected - 1));
    keyboard.on("keydown-ENTER", () => this.open());
    keyboard.on("keydown-SPACE", () => this.open());
    keyboard.on("keydown-O", () => this.toggleOrder());
    keyboard.on("keydown-D", () => this.flyDaily());
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));

    this.buildRows();
    this.select(0);
  }

  /**
   * The daily row.
   *
   * Picking it means certifying candidate descents with the solver, which is a
   * full simulated flight each. That is tens of milliseconds and would show as
   * a black frame if it ran before the first paint, so the row says what it is
   * doing and resolves on the next tick — the same trick the briefing uses.
   */
  private dailyHeader(): void {
    this.text(48, 148, "DESCENT OF THE DAY", 11, DIM);
    this.dailyLine = this.text(48, 166, "CERTIFYING TODAY'S DESCENT…", 14, DIM);
    this.dailyNote = this.text(48, 188, "", 11, FAINT);

    this.time.delayedCall(16, () => {
      const now = Date.now();
      const ref = dailyExpeditionAt(now);
      this.daily = ref;

      if (!ref) {
        // Only reachable if nothing in the catalogue certifies, which would
        // mean the roster or the solver is broken. Say so rather than showing
        // an empty row.
        this.dailyLine.setText("NO CERTIFIED DESCENT TODAY").setColor(BAD);
        this.dailyNote.setText("The autopilot could not land anything in the catalogue.");
        return;
      }

      const best = bestRunFor(expeditionIdFor(ref));
      this.dailyLine
        .setText(
          `${getBody(ref.bodyId).name.toUpperCase()}  ·  ${getVehicle(ref.vehicleId).name.toUpperCase()}`
        )
        .setColor(GOOD);
      this.dailyNote.setText(
        `${best ? `your best ${best.outcome.score}` : "not yet flown"}  ·  new descent in ${countdown(
          millisUntilNextDaily(now)
        )}  ·  press D`
      );
    });
  }

  private detailX(): number {
    return Math.min(660, Math.max(520, this.scale.width * 0.54));
  }

  /** Rows the current window has room for. Read fresh: the canvas resizes. */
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

    this.orderLabel.setText(
      this.order === "system"
        ? `CATALOGUE ORDER  ·  ${this.surveys.length} WORLDS`
        : `CHALLENGE ORDER  ·  EASIEST FIRST`
    );

    const visible = Math.min(this.visibleRows(), this.surveys.length - this.scrollTop);
    for (let i = 0; i < visible; i++) {
      const index = this.scrollTop + i;
      const survey = this.surveys[index] as BodySurvey;
      const y = LIST_TOP + i * ROW_HEIGHT;

      const marker = this.add.text(48, y + 2, "", {
        fontFamily: FONT,
        fontSize: "14px",
        color: GOOD,
      });
      const row = this.add.text(72, y, this.rowText(survey), {
        fontFamily: FONT,
        fontSize: "13px",
        color: INK,
      });
      const sub = this.add.text(72, y + 17, this.subText(survey), {
        fontFamily: FONT,
        fontSize: "10px",
        color: rosterColor(survey.suitability),
      });

      row.setInteractive({ useHandCursor: true });
      row.on("pointerover", () => this.select(index));
      row.on("pointerdown", () => this.open());

      this.markers.push(marker);
      this.rows.push(row, sub);
    }
  }

  /**
   * One list row.
   *
   * Names are truncated rather than allowed to push the columns apart — 67P's
   * full IAU name is twenty-seven characters and would shove the gravity
   * column off the panel.
   */
  private rowText(survey: BodySurvey): string {
    const body = survey.body;
    const name = body.name.toUpperCase();
    const shown = name.length > 22 ? `${name.slice(0, 21)}…` : name;
    return `${shown.padEnd(24)}${body.system.padEnd(10)}${gravityLine(body).padStart(13)}`;
  }

  private subText(survey: BodySurvey): string {
    const bar = survey.easiest ? challengeBar(survey.easiest.challenge) : challengeBar(1);
    return `${bar}   ${rosterLine(survey.suitability)}   ·   ${airLine(survey.body)}`;
  }

  private select(index: number): void {
    if (this.surveys.length === 0) return;
    this.selected = Phaser.Math.Wrap(index, 0, this.surveys.length);

    // Keep the cursor inside the window, scrolling by one so a held key reads
    // as a scroll rather than a page jump.
    if (this.selected < this.scrollTop) {
      this.scrollTop = this.selected;
      this.buildRows();
    } else if (this.selected >= this.scrollTop + this.visibleRows()) {
      this.scrollTop = this.selected - this.visibleRows() + 1;
      this.buildRows();
    }

    for (let i = 0; i < this.markers.length; i++) {
      const index2 = this.scrollTop + i;
      const active = index2 === this.selected;
      (this.markers[i] as Phaser.GameObjects.Text).setText(active ? "▸" : "");
      // Rows are pushed in pairs, title then subtitle.
      const title = this.rows[i * 2] as Phaser.GameObjects.Text | undefined;
      title?.setColor(active ? GOOD : INK);
    }

    this.showDetail(this.surveys[this.selected] as BodySurvey);
  }

  private showDetail(survey: BodySurvey): void {
    const body = survey.body;
    this.detailHead.setText(body.name.toUpperCase());

    const lines: string[] = [
      `SYSTEM            ${body.system}`,
      `MEAN RADIUS       ${(body.meanRadius_m / 1000).toFixed(0)} km`,
      `SURFACE GRAVITY   ${gravityLine(body)}`,
      `ATMOSPHERE        ${airLine(body)}`,
      `ESCAPE VELOCITY   ${escapeLine(body)}`,
      `SURFACE TEMP      ${temperatureLine(body)}`,
      `ALBEDO            ${body.albedo}`,
      `DATA              ${body.quality} — ${body.source}`,
      "",
      body.flightNote,
      "",
    ];

    if (survey.easiest) {
      lines.push(`BEST PAIRING      ${survey.easiest.vehicleId}`);
      lines.push(survey.easiest.headline + ".");
    } else {
      lines.push("NOTHING IN THE ROSTER CAN LAND HERE");
      lines.push((survey.suitability[0]?.headline ?? "") + ".");
    }

    this.detail.setText(lines.join("\n")).setColor(survey.unreachable ? WARN : DIM);
    // The one field whose colour carries meaning: measured versus modelled.
    this.detailHead.setColor(qualityColor(body));
  }

  private toggleOrder(): void {
    // Keep the highlighted world highlighted across the re-sort, or the key
    // reads as a random jump.
    const currentId = (this.surveys[this.selected] as BodySurvey | undefined)?.body.id;
    this.order = this.order === "system" ? "challenge" : "system";
    this.surveys = atlasOrder(this.order);

    const next = currentId ? this.surveys.findIndex((entry) => entry.body.id === currentId) : 0;
    this.selected = next >= 0 ? next : 0;
    this.scrollTop = Math.max(0, Math.min(this.selected, this.surveys.length - this.visibleRows()));
    this.buildRows();
    this.select(this.selected);
  }

  private open(): void {
    const survey = this.surveys[this.selected] as BodySurvey | undefined;
    if (!survey) return;
    this.scene.start("Outfit", { bodyId: survey.body.id });
  }

  private flyDaily(): void {
    if (!this.daily) return;
    this.scene.start("Brief", {
      missionId: expeditionIdFor(this.daily),
      returnTo: "Atlas",
    });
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

  private shutdown(): void {
    const keyboard = this.input.keyboard;
    for (const key of ["DOWN", "UP", "ENTER", "SPACE", "O", "D", "ESC"]) {
      keyboard?.off(`keydown-${key}`);
    }
    for (const object of this.owned) object.destroy();
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
  }
}
