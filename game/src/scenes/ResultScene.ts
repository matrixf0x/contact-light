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
import type { SurveyResult } from "@engine/mission/survey";
import type { FlightRecord } from "@engine/replay/types";
import { audio } from "../audio/AudioEngine";
import { getMission, type Mission } from "../data/missions";
import { getSolution, parFor } from "../data/solutions";
import { steamResultPrompt } from "../data/storeLinks";
import { syncAchievements } from "../store/achievements";
import { runsForMission } from "../store/flightLog";
import { backLabel, backTarget, type BackTarget } from "../ui/navigation";
import { resultTouchActions } from "../ui/touchActions";
import { BAD, clock, DIM, FONT, GOOD, INK, limitColor, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

interface ResultData {
  readonly missionId: string;
  readonly record: FlightRecord;
  /** The screen this descent was started from. See ../ui/navigation. */
  readonly returnTo?: string;
  /** Set only for a survey mission — the whole route's breakdown, not just the final pad's. */
  readonly surveyResult?: SurveyResult | null;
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

    const survey = this.result.surveyResult;

    // A survey's headline is about the whole route, not just how the final
    // pad went — `rating`'s stars below are computed against a single-pad
    // par that assumes the vehicle started this leg from the mission's
    // original launch point, which is only true for a plain `land` mission.
    const headline = survey
      ? survey.crashed
        ? "SURVEY LOST"
        : survey.completedWaypoints === survey.totalWaypoints
          ? "SURVEY COMPLETE"
          : "SURVEY CUT SHORT"
      : crashed
        ? "VEHICLE LOST"
        : hard
          ? "HARD LANDING"
          : "CONTACT LIGHT";
    const headlineColor = survey
      ? survey.crashed
        ? BAD
        : survey.completedWaypoints === survey.totalWaypoints
          ? GOOD
          : WARN
      : crashed
        ? BAD
        : hard
          ? WARN
          : GOOD;

    const headlineX = 48;
    const headlineText = this.add
      .text(headlineX, 56, headline, { fontFamily: FONT, fontSize: "40px", color: headlineColor })
      .setLetterSpacing(5);

    this.add.text(48, 108, `${this.mission.body.name}  ·  ${this.mission.site}`, {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });

    // The headline is variable length ("SURVEY LOST" vs "SURVEY CUT SHORT"),
    // so the star rating / score next to it has to clear the headline's
    // actual measured width, not a constant tuned for the shortest case —
    // a fixed x here used to overlap the headline's own letters for every
    // headline past ~10 characters, which is most of them.
    const ratingX = Math.max(340, headlineText.x + headlineText.width + 24);

    if (survey) {
      this.add.text(ratingX, 62, `${survey.score}`, {
        fontFamily: FONT,
        fontSize: "20px",
        color: headlineColor,
      });
    } else {
      this.add.text(ratingX, 62, `${starGlyphs(rating.stars)}  ${rating.label}`, {
        fontFamily: FONT,
        fontSize: "20px",
        color: headlineColor,
      });
    }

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

    if (survey) {
      // A survey has no single-pad par to measure against — the tank is
      // shared across every hop, so "par propellant for this pad" would
      // compare a multi-stop route against a number that only ever meant one
      // landing. The whole-route breakdown below replaces it.
      y = this.renderSurveyBreakdown(survey, y, headlineColor);
    } else {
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
    }

    // What is standing between this run and the next star, in the units the
    // pilot was reading during the descent. Not shown for a survey — the
    // star rating above is still computed from the final leg alone, so its
    // notes would be read as advice about the whole route when they are
    // really only about the last pad of it.
    if (!survey) {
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
    }

    // The value moment — right after a landing, win or lose, is exactly
    // where a player is most engaged with this game, and until this line
    // existed there was no code path anywhere that told a free-build
    // player a paid Steam release exists. `steamCallToAction` is the one
    // honest source for this copy: it never claims achievements, the
    // campaign, or controller support as reasons to buy, because this
    // exact free build already has every one of those.
    // Shown only when there is a page to send somebody to.
    const steamCta = steamResultPrompt();
    if (steamCta.url) {
      const url = steamCta.url;
      y += 12;
      const steamCtaText = this.add.text(48, y, steamCta.label, {
        fontFamily: FONT,
        fontSize: "12px",
        color: GOOD,
        wordWrap: { width: Math.min(760, this.scale.width - 96) },
        lineSpacing: 3,
      });
      steamCtaText.setInteractive({ useHandCursor: true });
      steamCtaText.on("pointerdown", () => {
        audio.playClick();
        window.open(url, "_blank", "noopener");
      });
      y += steamCtaText.height + 12;
    }

    const flights = runsForMission(this.mission.id).length;
    this.add.text(
      48,
      this.scale.height - 78,
      `Run stored. ${flights} flight${flights === 1 ? "" : "s"} recorded on this mission — every one replayable.`,
      { fontFamily: FONT, fontSize: "12px", color: DIM }
    );

    // The run was already written to the flight/contingency logs above (by
    // `FlightScene`, before it started this scene), so this is reading
    // history that already includes this landing — exactly the moment a
    // freshly-true achievement should surface, not a moment later.
    const freshlyUnlocked = syncAchievements();
    freshlyUnlocked.forEach((achievement, i) => {
      this.add
        .text(
          48,
          this.scale.height - 100 - i * 20,
          `ACHIEVEMENT UNLOCKED — ${achievement.title}`,
          { fontFamily: FONT, fontSize: "13px", color: GOOD }
        )
        .setLetterSpacing(1);
    });

    const keyboard = this.input.keyboard!;
    // Flying again keeps the entrance, or the second run would forget it.
    const again = (): void => {
      this.scene.start("Flight", { missionId: this.mission.id, returnTo: this.returnTo });
    };
    const review = (): void => {
      this.scene.start("Debrief", {
        record: this.result.record,
        returnTo: "Result",
        resumeTo: this.returnTo,
      });
    };
    keyboard.on("keydown-R", again);
    keyboard.on("keydown-ENTER", again);
    keyboard.on("keydown-V", review);
    keyboard.on("keydown-ESC", () => this.scene.start(this.returnTo));

    // Same three actions as the keys, as buttons. A touch landing used to
    // end on a legend the finger could not press.
    let x = 48;
    for (const action of resultTouchActions(backLabel(this.returnTo))) {
      const button = this.add.text(x, this.scale.height - 52, action.label, {
        fontFamily: FONT,
        fontSize: "14px",
        color: action.id === "back" ? DIM : GOOD,
        padding: { x: 10, y: 8 },
      });
      button.setInteractive({ useHandCursor: true });
      button.on("pointerdown", () => {
        if (action.id === "again") again();
        else if (action.id === "review") review();
        else this.scene.start(this.returnTo);
      });
      x += button.width + 18;
    }
  }

  /**
   * The whole-route breakdown that replaces the single-pad par lines for a
   * survey: every hop flown, in order, then the one tank's totals. Returns
   * the y position the caller's layout should continue from.
   */
  private renderSurveyBreakdown(
    survey: SurveyResult,
    startY: number,
    headlineColor: string
  ): number {
    let y = startY;
    this.add.text(48, y, "ROUTE", { fontFamily: FONT, fontSize: "12px", color: DIM });
    y += 24;

    for (const leg of survey.legs) {
      const gradeLabel = leg.grade === "crash" ? "CRASHED" : leg.grade === "hard" ? "HARD" : "CLEAN";
      const gradeColor = leg.grade === "crash" ? BAD : leg.grade === "hard" ? WARN : GOOD;
      this.add.text(48, y, leg.waypointName || "Stop", {
        fontFamily: FONT,
        fontSize: "13px",
        color: INK,
      });
      this.add.text(260, y, `${gradeLabel}   ${leg.touchdown.verticalSpeed_ms.toFixed(2)} m/s`, {
        fontFamily: FONT,
        fontSize: "13px",
        color: gradeColor,
      });
      y += 22;
    }

    y += 12;
    this.add.text(48, y, "WAYPOINTS", { fontFamily: FONT, fontSize: "12px", color: DIM });
    this.add.text(260, y - 3, `${survey.completedWaypoints} of ${survey.totalWaypoints}`, {
      fontFamily: FONT,
      fontSize: "16px",
      color: survey.completedWaypoints === survey.totalWaypoints ? GOOD : WARN,
    });
    y += 34;

    const remaining_kg = Math.max(0, survey.propellantCapacity_kg - survey.propellantUsed_kg);
    this.add.text(48, y, "PROPELLANT LEFT", { fontFamily: FONT, fontSize: "12px", color: DIM });
    this.add.text(
      260,
      y - 3,
      `${remaining_kg.toFixed(0)} kg of ${survey.propellantCapacity_kg.toFixed(0)} kg — one tank, every hop`,
      { fontFamily: FONT, fontSize: "16px", color: remaining_kg > 0 ? INK : BAD }
    );
    y += 34;

    this.add.text(48, y, "SCORE", { fontFamily: FONT, fontSize: "12px", color: DIM });
    this.add.text(260, y - 8, `${survey.score}`, {
      fontFamily: FONT,
      fontSize: "28px",
      color: headlineColor,
    });
    y += 50;

    return y;
  }

  shutdown(): void {
    const keyboard = this.input.keyboard;
    for (const key of ["R", "ENTER", "V", "ESC"]) keyboard?.off(`keydown-${key}`);
  }
}

function degrees(radians: number): string {
  return ((radians * 180) / Math.PI).toFixed(1);
}
