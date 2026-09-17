/**
 * The contingency report.
 *
 * Deliberately shaped like an accident report rather than a score screen:
 * what broke, when it broke, what the vehicle was doing at the time, what the
 * pilot did about it, and what became of the spacecraft. The landing numbers
 * are here too — they are the same numbers the result screen shows, read off
 * the same stored record — but they are not the headline, because on some of
 * these cases the right answer was not to land at all.
 *
 * Everything on screen comes from the `ContingencyResult` the runtime produced
 * and the `FlightRecord` that was stored, so the report cannot disagree with
 * the flight log or with the debrief's replay of the same journal.
 */
import Phaser from "phaser";

import type { ContingencyResult } from "@engine/contingency";
import { getCase } from "@engine/contingency";
import type { FlightRecord } from "@engine/replay/types";
import { FaultStrip, type StripMarker } from "../render/FaultStrip";
import { getMission, type Mission } from "../data/missions";
import { standingFor } from "../store/contingencyLog";
import {
  faultTimelineLine,
  OUTCOME_LABELS,
  outcomeColor,
  standingLine,
} from "../ui/contingencyFormat";
import { BAD, clock, DIM, FAINT, FONT, GOOD, INK, limitColor, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

export interface ContingencyReportData {
  readonly record: FlightRecord;
  readonly result: ContingencyResult;
}

export class ContingencyReportScene extends Phaser.Scene {
  // Named `report` rather than `data`: `Phaser.Scene` already owns a `data`
  // property (its DataManager), and shadowing it with a private field makes
  // the scene unassignable to `Phaser.Scene` anywhere it is passed along.
  private report!: ContingencyReportData;
  private mission!: Mission;
  private strip!: FaultStrip;
  private readonly owned: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super({ key: "ContingencyReport" });
  }

  init(data: ContingencyReportData): void {
    this.report = data;
    this.mission = getMission(data.record.missionId);
  }

  create(): void {
    // Phaser never calls `shutdown` by itself — see ./lifecycle.
    this.owned.length = 0;
    teardownOnShutdown(this, () => this.shutdown());

    const result = this.report.result;
    const entry = getCase(result.caseId);
    const width = this.scale.width;
    const height = this.scale.height;

    this.text(48, 40, OUTCOME_LABELS[result.outcome], 32, outcomeColor(result.outcome))
      .setLetterSpacing(4);
    this.text(
      48,
      84,
      `${entry.name.toUpperCase()}  ·  ${this.mission.body.name.toUpperCase()}  ·  ${this.mission.vehicle.name}`,
      13,
      DIM
    );
    this.text(
      48,
      106,
      result.objectiveMet
        ? "Objective met."
        : entry.objective === "clean"
          ? "Objective not met: this case asks for an intact vehicle on the ground."
          : "Objective not met: this case asks for the vehicle down and survivable.",
      12,
      result.objectiveMet ? GOOD : WARN
    );

    this.flightNumbers(48, 150);
    this.notes(48, height - 200, Math.min(700, width * 0.56));
    this.timeline(Math.min(620, width * 0.5), 150, Math.max(320, width * 0.44 - 48));

    this.text(
      48,
      height - 46,
      "ENTER  back to the casebook    R  fly it again    D  scrubbable debrief    ESC  menu",
      13,
      DIM
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-ENTER", () => this.scene.start("Contingency"));
    keyboard.on("keydown-R", () =>
      this.scene.start("Flight", { missionId: this.mission.id })
    );
    keyboard.on("keydown-D", () =>
      this.scene.start("Debrief", { record: this.report.record, returnTo: "Contingency" })
    );
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));
  }

  /** What the vehicle was doing when the flight ended. */
  private flightNumbers(x: number, top: number): void {
    const result = this.report.result;
    const outcome = this.report.record.outcome;
    const gear = this.mission.vehicle.gear;

    let y = top;
    const row = (label: string, value: string, color = INK, note = ""): void => {
      this.text(x, y + 3, label, 11, FAINT);
      this.text(x + 200, y, value, 15, color);
      if (note) this.text(x + 380, y + 3, note, 11, DIM);
      y += 26;
    };

    this.text(x, top - 24, "THE FLIGHT", 11, DIM);
    row("MISSION TIME", clock(result.time_s));
    row(
      "PROPELLANT LEFT",
      `${result.propellantRemaining_kg.toFixed(0)} kg`,
      result.propellantRemaining_kg <= 0 ? BAD : INK,
      `of ${this.mission.vehicle.propellantMass_kg.toFixed(0)} kg loaded`
    );

    if (result.abortAchieved) {
      row("ABORT ALTITUDE", `${result.altitude_m.toFixed(0)} m`, GOOD, "above the safe line");
    } else {
      row(
        "TOUCHDOWN RATE",
        `${outcome.verticalSpeed_ms.toFixed(2)} m/s`,
        limitColor(outcome.verticalSpeed_ms, gear.maxVerticalSpeed_ms),
        `gear rated ${gear.maxVerticalSpeed_ms} m/s`
      );
      row(
        "LATERAL AT CONTACT",
        `${outcome.horizontalSpeed_ms.toFixed(2)} m/s`,
        limitColor(outcome.horizontalSpeed_ms, gear.maxHorizontalSpeed_ms),
        `limit ${gear.maxHorizontalSpeed_ms} m/s`
      );
      row(
        "RANGE TO PAD",
        `${outcome.missDistance_m.toFixed(0)} m`,
        outcome.missDistance_m < gear.span_m ? GOOD : INK,
        `footprint ${gear.span_m} m`
      );
    }

    row(
      "ABORT CALLED",
      result.abortDeclaredTime_s === null
        ? "no"
        : `T+${result.abortDeclaredTime_s.toFixed(1)} s`,
      result.abortDeclaredTime_s === null ? DIM : INK,
      result.abortDeclaredTime_s !== null && !result.abortAchieved
        ? "and not achieved"
        : ""
    );
    row(
      "FIRST RESPONSE",
      result.reactionTime_s === null ? "—" : `${result.reactionTime_s.toFixed(1)} s`,
      result.reactionTime_s === null ? DIM : INK,
      "after the first alarm"
    );

    const standing = standingFor(result.caseId);
    this.text(x, y + 8, "YOUR STANDING ON THIS CASE", 11, DIM);
    this.text(x, y + 26, standingLine(standing), 13, INK);
  }

  /** The fault timeline, drawn and then listed underneath. */
  private timeline(x: number, top: number, width: number): void {
    const result = this.report.result;
    this.text(x, top - 24, "FAULT TIMELINE", 11, DIM);

    const markers: StripMarker[] = [];
    if (result.abortDeclaredTime_s !== null) {
      markers.push({ time_s: result.abortDeclaredTime_s, label: "abort called" });
    }
    markers.push({
      time_s: result.time_s,
      label: result.abortAchieved ? "safe" : "contact",
    });

    this.strip = new FaultStrip(this);
    this.strip.draw(x, top + 14, width, result.faults, result.time_s, markers);

    let y = top + FaultStrip.heightFor(result.faults.length) + 30;
    if (result.faults.length === 0) {
      this.text(x, y, "Nothing armed before the flight ended.", 12, FAINT);
      return;
    }
    for (const fault of result.faults) {
      this.text(x, y, faultTimelineLine(fault), 11, DIM);
      y += 18;
    }
  }

  /** The runtime's own reading of the flight, one line each. */
  private notes(x: number, top: number, width: number): void {
    this.text(x, top - 22, "FINDINGS", 11, DIM);
    this.text(x, top, this.report.result.notes.join("\n"), 12, DIM, {
      wordWrap: { width },
      lineSpacing: 5,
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
    for (const key of ["ENTER", "R", "D", "ESC"]) keyboard?.off(`keydown-${key}`);
    this.strip?.destroy();
    for (const object of this.owned) object.destroy();
    this.owned.length = 0;
  }
}
