/**
 * The contingency board.
 *
 * Eight descents from real anomalies: Apollo 11's program alarms, Beresheet's
 * reset, Hakuto-R's stale altimeter, SLIM's lost nozzle, Mars Polar Lander's
 * touchdown sensor. Every row names the flight it came from, what will break,
 * where it will break, and what the autopilot manages on the same descent with
 * nothing wrong — so a case that is brutal reads as brutal rather than broken.
 *
 * The par costs a full simulated descent, so it is computed for the selected
 * case only, on the tick after the screen has drawn. Same trick the atlas uses
 * for the descent of the day.
 */
import Phaser from "phaser";

import { CASES, commandFaultCount, type ContingencyCase } from "@engine/contingency";
import { wetMass } from "@engine/sim/vehicles";
import { contingencyIdFor, missionFor } from "../data/contingencies";
import { getSolution, isSolved } from "../data/solutions";
import { metCount, savedCount, standingFor } from "../store/contingencyLog";
import {
  casebookHeader,
  durationLine,
  faultChannel,
  faultSummary,
  severityMark,
  standingColor,
  standingLine,
  triggerLine,
} from "../ui/contingencyFormat";
import { BAD, clock, DIM, FAINT, FONT, GOOD, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const ROW_HEIGHT = 44;
const LIST_TOP = 168;

export class ContingencyScene extends Phaser.Scene {
  private selected = 0;

  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  private rows: Phaser.GameObjects.Text[] = [];
  private markers: Phaser.GameObjects.Text[] = [];

  private detail!: Phaser.GameObjects.Text;
  private detailHead!: Phaser.GameObjects.Text;
  private parLine!: Phaser.GameObjects.Text;

  /**
   * Guards the deferred par computation.
   *
   * Arrow keys change the selection faster than a solved descent comes back,
   * and a late callback writing its answer into the panel would show Apollo's
   * par under Phoenix's case.
   */
  private parToken = 0;

  constructor() {
    super({ key: "Contingency" });
  }

  create(): void {
    // Phaser reuses the instance and never calls `shutdown` itself — see
    // ./lifecycle. Everything `create` accumulates is reset here too, or the
    // next visit reads game objects the display list already destroyed.
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
    this.selected = 0;
    this.parToken = 0;
    teardownOnShutdown(this, () => this.shutdown());

    this.text(48, 44, "CONTINGENCIES", 30, INK).setLetterSpacing(5);
    this.text(
      48,
      86,
      "Eight descents taken from real spaceflight anomalies. The failure arms at the altitude it armed at on the flight it is drawn from, and it arms for everyone at the same place.",
      12,
      DIM,
      { wordWrap: { width: Math.min(900, this.scale.width - 96) }, lineSpacing: 4 }
    );

    this.text(
      48,
      LIST_TOP - 30,
      casebookHeader(metCount(), savedCount(), CASES.length),
      11,
      DIM
    );

    this.detailHead = this.text(this.detailX(), LIST_TOP - 30, "", 11, DIM);
    this.detail = this.text(this.detailX(), LIST_TOP, "", 12, DIM, {
      wordWrap: { width: Math.max(240, this.scale.width - this.detailX() - 48) },
      lineSpacing: 5,
    });
    this.parLine = this.text(this.detailX(), this.scale.height - 96, "", 12, FAINT, {
      wordWrap: { width: Math.max(240, this.scale.width - this.detailX() - 48) },
      lineSpacing: 4,
    });

    this.text(
      48,
      this.scale.height - 46,
      "↑ ↓  select case    ENTER  fly it    ESC  back    ·   in flight: J declare abort, K acknowledge alarm",
      12,
      DIM
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.select(this.selected + 1));
    keyboard.on("keydown-UP", () => this.select(this.selected - 1));
    keyboard.on("keydown-ENTER", () => this.fly());
    keyboard.on("keydown-SPACE", () => this.fly());
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));

    this.buildRows();
    this.select(0);
  }

  private detailX(): number {
    return Math.min(660, Math.max(520, this.scale.width * 0.52));
  }

  private buildRows(): void {
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.rows = [];
    this.markers = [];

    CASES.forEach((entry, index) => {
      const y = LIST_TOP + index * ROW_HEIGHT;

      const marker = this.add.text(48, y + 2, "", {
        fontFamily: FONT,
        fontSize: "14px",
        color: GOOD,
      });
      const title = this.add.text(72, y, this.rowText(entry), {
        fontFamily: FONT,
        fontSize: "13px",
        color: INK,
      });
      const standing = standingFor(entry.id);
      const sub = this.add.text(72, y + 17, this.subText(entry), {
        fontFamily: FONT,
        fontSize: "10px",
        color: standingColor(standing),
      });

      title.setInteractive({ useHandCursor: true });
      title.on("pointerover", () => this.select(index));
      title.on("pointerdown", () => this.fly());

      this.markers.push(marker);
      this.rows.push(title, sub);
    });
  }

  private rowText(entry: ContingencyCase): string {
    const mission = missionFor(entry);
    const name = entry.name.toUpperCase();
    const shown = name.length > 20 ? `${name.slice(0, 19)}…` : name;
    return `${shown.padEnd(22)}${mission.body.name.padEnd(9)}${mission.vehicle.name}`;
  }

  private subText(entry: ContingencyCase): string {
    return `${standingLine(standingFor(entry.id))}   ·   ${faultSummary(entry)}`;
  }

  private select(index: number): void {
    this.selected = Phaser.Math.Wrap(index, 0, CASES.length);

    for (let i = 0; i < this.markers.length; i++) {
      const active = i === this.selected;
      (this.markers[i] as Phaser.GameObjects.Text).setText(active ? "▸" : "");
      // Rows are pushed in pairs, title then subtitle.
      const title = this.rows[i * 2] as Phaser.GameObjects.Text | undefined;
      title?.setColor(active ? GOOD : INK);
    }

    this.showDetail(CASES[this.selected] as ContingencyCase);
  }

  private showDetail(entry: ContingencyCase): void {
    const mission = missionFor(entry);
    this.detailHead.setText(entry.name.toUpperCase());
    this.detailHead.setColor(commandFaultCount(entry) > 0 ? BAD : WARN);

    const tank = mission.vehicle.propellantMass_kg;
    const lines: string[] = [
      `${mission.body.name.toUpperCase()}  ·  ${entry.site}`,
      `${mission.vehicle.name}  ·  ${mission.vehicle.operator} ${mission.vehicle.year}`,
      `TANK              ${tank.toFixed(0)} kg  (${(entry.propellantFraction * 100).toFixed(
        0
      )}% load)  ·  all-up ${wetMass(mission.vehicle).toFixed(0)} kg`,
      `START             ${mission.startAltitude_m.toFixed(0)} m at ${Math.abs(
        entry.startVelocityY_ms
      ).toFixed(0)} m/s down`,
      `OBJECTIVE         ${
        entry.objective === "clean" ? "land with every gear limit intact" : "get it down survivable"
      }`,
      `ABORT             climb back above ${entry.abort.safeAltitude_m} m`,
      "",
      entry.brief,
      "",
      "WHAT BREAKS",
    ];

    for (const fault of entry.faults) {
      lines.push(
        `  ${severityMark(fault.severity)} ${fault.label.padEnd(15)}${triggerLine(
          fault.trigger
        )}  ·  ${durationLine(fault.clearsAfter_s)}  ·  ${faultChannel(fault.kind)}`
      );
      lines.push(`     ${fault.detail}`);
    }

    lines.push("");
    lines.push("THE REAL FLIGHT");
    lines.push(entry.precedent);
    lines.push(entry.source);

    this.detail.setText(lines.join("\n"));
    this.detail.setColor(DIM);
    this.showPar(entry);
  }

  /**
   * The autopilot's result on the same descent with nothing wrong.
   *
   * It is the honest yardstick for a contingency: if the solver lands it with
   * 120 kg to spare, the fault is what the case is about. If the solver cannot
   * land it at all, the case says so rather than leaving the pilot to wonder.
   */
  private showPar(entry: ContingencyCase): void {
    const mission = missionFor(entry);
    const token = ++this.parToken;

    if (isSolved(mission)) {
      this.drawPar(entry);
      return;
    }

    this.parLine.setText("FAULT-FREE PAR    computing…").setColor(FAINT);
    this.time.delayedCall(16, () => {
      if (token !== this.parToken) return;
      this.drawPar(entry);
    });
  }

  private drawPar(entry: ContingencyCase): void {
    const solution = getSolution(missionFor(entry));
    if (!solution.feasible) {
      this.parLine
        .setText(
          `FAULT-FREE PAR    none — the autopilot cannot land this descent even with the vehicle healthy. ${solution.failure}`
        )
        .setColor(BAD);
      return;
    }
    this.parLine
      .setText(
        `FAULT-FREE PAR    ${solution.parPropellantRemaining_kg.toFixed(0)} kg left in ${clock(
          solution.parTime_s
        )}  ·  ${solution.difficulty}  ·  the fault is what makes this hard, not the descent`
      )
      .setColor(solution.margin < 0.08 ? WARN : DIM);
  }

  private fly(): void {
    const entry = CASES[this.selected] as ContingencyCase | undefined;
    if (!entry) return;
    this.scene.start("Flight", { missionId: contingencyIdFor(entry) });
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
    for (const key of ["DOWN", "UP", "ENTER", "SPACE", "ESC"]) {
      keyboard?.off(`keydown-${key}`);
    }
    for (const object of this.owned) object.destroy();
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
    // A pending par callback must not fire into a destroyed panel.
    this.parToken += 1;
  }
}
