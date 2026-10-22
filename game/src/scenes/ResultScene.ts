/**
 * Post-landing readout.
 *
 * Shows every limit and what you actually did against it, including the ones
 * you passed. A player who crashes should be able to see immediately which
 * number killed them, and by how much — that is the difference between "this
 * game is unfair" and "one more go".
 *
 * Everything here reads from the stored `FlightRecord`, not from a live
 * simulation object, so the screen shows exactly what was written to the
 * flight log. The fuel term is scored against the solver's par for this
 * mission rather than a constant, so a Titan landing and a Luna landing are
 * each measured against their own optimum.
 */
import Phaser from "phaser";

import { rateRun, starGlyphs } from "@engine/mission/rating";
import type { FlightRecord } from "@engine/replay/types";
import { audio } from "../audio/AudioEngine";
import { getMission, type Mission } from "../data/missions";
import { getSolution, parFor } from "../data/solutions";
import { runsForMission } from "../store/flightLog";
import { backLabel, backTarget, type BackTarget } from "../ui/navigation";
import { BAD, clock, DIM, FONT, GOOD, INK, limitColor, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

interface ResultData {
  readonly missionId: string;
  readonly record: FlightRecord;
  /** The screen this descent was started from. See ../ui/navigation. */
  readonly returnTo?: string;
}

export class ResultScene extends Phaser.Scene {
  private result!: ResultData;
  private mission!: Mission;
  /**
   * Where ESC goes.
   *
   * An expedition flown from the atlas used to land the player on mission
   * select, which does not list it — so the way back to the world they had
   * just flown was two more keypresses through a screen they did not ask for.
   */
  private returnTo: BackTarget = "Menu";

  constructor() {
    super({ key: "Result" });
  }

  init(data: ResultData): void {
    this.result = data;
    this.mission = getMission(data.missionId);
    this.returnTo = backTarget(data.returnTo);
  }

  create(): void {
    // Phaser never calls `shutdown` by itself — see ./lifecycle.
    teardownOnShutdown(this, () => this.shutdown());

    const record = this.result.record;
    const outcome = record.outcome;
    const gear = this.mission.vehicle.gear;
    const solution = getSolution(this.mission);

    const crashed = outcome.grade === "crash" || outcome.grade === "none";
    const hard = outcome.grade === "hard";

    audio.playOutcome(outcome.grade);

    const rating = rateRun(
      parFor(this.mission),
      {
        grade: outcome.grade,
        propellantRemaining_kg: outcome.propellantRemaining_kg,
        time_s: outcome.time_s,
        missDistance_m: outcome.missDistance_m,
        verticalSpeed_ms: outcome.verticalSpeed_ms,
      },
      gear
    );

    const headline = crashed ? "VEHICLE LOST" : hard ? "HARD LANDING" : "CONTACT LIGHT";
    const headlineColor = crashed ? BAD : hard ? WARN : GOOD;

    this.add
      .text(48, 56, headline, { fontFamily: FONT, fontSize: "40px", color: headlineColor })
      .setLetterSpacing(5);

    this.add.text(48, 108, `${this.mission.body.name}  ·  ${this.mission.site}`, {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });

    this.add.text(340, 62, `${starGlyphs(rating.stars)}  ${rating.label}`, {
      fontFamily: FONT,
      fontSize: "20px",
      color: headlineColor,
    });

    let y = 160;
    const line = (label: string, value: string, color = INK): void => {
      this.add.text(48, y, label, { fontFamily: FONT, fontSize: "12px", color: DIM });
      this.add.text(260, y - 3, value, { fontFamily: FONT, fontSize: "16px", color });
      y += 34;
    };

    if (outcome.grade !== "none") {
      line(
        "TOUCHDOWN VERTICAL",
        `${outcome.verticalSpeed_ms.toFixed(2)} m/s    limit ${gear.maxVerticalSpeed_ms}`,
        limitColor(outcome.verticalSpeed_ms, gear.maxVerticalSpeed_ms)
      );
      line(
        "TOUCHDOWN LATERAL",
        `${outcome.horizontalSpeed_ms.toFixed(2)} m/s    limit ${gear.maxHorizontalSpeed_ms}`,
        limitColor(outcome.horizontalSpeed_ms, gear.maxHorizontalSpeed_ms)
      );
      line(
        "TILT vs SLOPE",
        `${degrees(outcome.tiltError_rad)}°    limit ${degrees(gear.maxTilt_rad)}°`,
        limitColor(outcome.tiltError_rad, gear.maxTilt_rad)
      );
    } else {
      line("OUTCOME", "did not reach the surface", WARN);
    }

    line("DESCENT TIME", `${clock(outcome.time_s)}    par ${clock(solution.parTime_s)}`);
    line(
      "PROPELLANT USED",
      `${outcome.propellantUsed_kg.toFixed(0)} kg of ${this.mission.vehicle.propellantMass_kg}`
    );
    line(
      "PROPELLANT LEFT",
      `${outcome.propellantRemaining_kg.toFixed(0)} kg    par ${solution.parPropellantRemaining_kg.toFixed(0)} kg`,
      rating.fuelRatio >= 0.8 ? GOOD : outcome.propellantRemaining_kg > 0 ? INK : BAD
    );
    line(
      "RANGE FROM PAD",
      `${outcome.missDistance_m.toFixed(1)} m`,
      outcome.missDistance_m < gear.span_m ? GOOD : INK
    );

    y += 12;
    this.add.text(48, y, "SCORE", { fontFamily: FONT, fontSize: "12px", color: DIM });
    this.add.text(260, y - 8, `${outcome.score}`, {
      fontFamily: FONT,
      fontSize: "28px",
      color: headlineColor,
    });
    this.add.text(360, y + 2, `par ${solution.parScore}`, {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });
    y += 50;

    // What is standing between this run and the next star, in the units the
    // pilot was reading during the descent.
    for (const note of rating.notes) {
      this.add.text(48, y, note, {
        fontFamily: FONT,
        fontSize: "12px",
        color: rating.stars === 3 ? GOOD : DIM,
        wordWrap: { width: Math.min(760, this.scale.width - 96) },
        lineSpacing: 3,
      });
      y += note.length > 84 ? 34 : 20;
    }

    const flights = runsForMission(this.mission.id).length;
    this.add.text(
      48,
      this.scale.height - 78,
      `Run stored. ${flights} flight${flights === 1 ? "" : "s"} recorded on this mission — every one replayable.`,
      { fontFamily: FONT, fontSize: "12px", color: DIM }
    );

    this.add.text(
      48,
      this.scale.height - 48,
      `R  fly again          V  review the descent          ESC  ${backLabel(this.returnTo)}`,
      { fontFamily: FONT, fontSize: "13px", color: DIM }
    );

    const keyboard = this.input.keyboard!;
    // Flying again keeps the entrance, or the second run would forget it.
    const again = (): void => {
      this.scene.start("Flight", { missionId: this.mission.id, returnTo: this.returnTo });
    };
    keyboard.on("keydown-R", again);
    keyboard.on("keydown-ENTER", again);
    keyboard.on("keydown-V", () =>
      this.scene.start("Debrief", {
        record: this.result.record,
        returnTo: "Result",
        resumeTo: this.returnTo,
      })
    );
    keyboard.on("keydown-ESC", () => this.scene.start(this.returnTo));
  }

  shutdown(): void {
    const keyboard = this.input.keyboard;
    for (const key of ["R", "ENTER", "V", "ESC"]) keyboard?.off(`keydown-${key}`);
  }
}

function degrees(radians: number): string {
  return ((radians * 180) / Math.PI).toFixed(1);
}
