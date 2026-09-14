/**
 * Post-landing readout.
 *
 * Shows every limit and what you actually did against it, including the ones
 * you passed. A player who crashes should be able to see immediately which
 * number killed them, and by how much — that is the difference between "this
 * game is unfair" and "one more go".
 */
import Phaser from "phaser";

import { scoreLanding } from "@engine/mission/landing";
import type { FlightState } from "@engine/sim/flight";
import { getMission, type Mission } from "../data/missions";

const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";
const INK = "#e8eef8";
const DIM = "#7f8b9e";
const GOOD = "#5fe0a8";
const WARN = "#ffc94a";
const BAD = "#ff6b5e";

interface ResultData {
  missionId: string;
  state: FlightState;
  missDistance_m: number;
  propellantUsed_kg: number;
  journalLength: number;
}

export class ResultScene extends Phaser.Scene {
  private data!: ResultData;
  private mission!: Mission;

  constructor() {
    super({ key: "Result" });
  }

  init(data: ResultData): void {
    this.data = data;
    this.mission = getMission(data.missionId);
  }

  create(): void {
    const { state, missDistance_m, propellantUsed_kg } = this.data;
    const gear = this.mission.vehicle.gear;
    const touchdown = state.touchdown;
    const landing = state.landing;

    const crashed = state.status === "crashed";
    const hard = landing?.grade === "hard";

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

    let y = 160;
    const line = (label: string, value: string, color = INK): void => {
      this.add.text(48, y, label, { fontFamily: FONT, fontSize: "12px", color: DIM });
      this.add.text(260, y - 3, value, { fontFamily: FONT, fontSize: "16px", color });
      y += 34;
    };

    if (touchdown) {
      line(
        "TOUCHDOWN VERTICAL",
        `${touchdown.verticalSpeed_ms.toFixed(2)} m/s    limit ${gear.maxVerticalSpeed_ms}`,
        within(touchdown.verticalSpeed_ms, gear.maxVerticalSpeed_ms)
      );
      line(
        "TOUCHDOWN LATERAL",
        `${touchdown.horizontalSpeed_ms.toFixed(2)} m/s    limit ${gear.maxHorizontalSpeed_ms}`,
        within(touchdown.horizontalSpeed_ms, gear.maxHorizontalSpeed_ms)
      );
      const relativeTilt = Math.abs(touchdown.tilt_rad - touchdown.slope_rad);
      line(
        "TILT vs SLOPE",
        `${degrees(relativeTilt)}°    limit ${degrees(gear.maxTilt_rad)}°`,
        within(relativeTilt, gear.maxTilt_rad)
      );
      line("GROUND SLOPE", `${degrees(Math.abs(touchdown.slope_rad))}°`, INK);
    } else {
      line("OUTCOME", "did not reach the surface", WARN);
    }

    line("DESCENT TIME", `${state.time_s.toFixed(1)} s`);
    line("PROPELLANT USED", `${propellantUsed_kg.toFixed(0)} kg of ${this.mission.vehicle.propellantMass_kg}`);
    line("PROPELLANT LEFT", `${state.propellant_kg.toFixed(0)} kg`, state.propellant_kg > 0 ? INK : BAD);
    line("RANGE FROM PAD", `${missDistance_m.toFixed(1)} m`, missDistance_m < gear.span_m ? GOOD : INK);

    if (touchdown && landing) {
      const score = scoreLanding(
        landing,
        touchdown,
        gear,
        state.propellant_kg,
        this.mission.vehicle.propellantMass_kg * 0.55,
        missDistance_m
      );
      y += 12;
      this.add.text(48, y, "SCORE", { fontFamily: FONT, fontSize: "12px", color: DIM });
      this.add.text(260, y - 8, `${score}`, {
        fontFamily: FONT,
        fontSize: "28px",
        color: headlineColor,
      });
      y += 46;
    }

    if (landing && landing.failures.length > 0) {
      y += 8;
      for (const failure of landing.failures) {
        this.add.text(48, y, `— ${failure}`, {
          fontFamily: FONT,
          fontSize: "12px",
          color: BAD,
        });
        y += 20;
      }
    }

    this.add.text(48, this.scale.height - 56, "R  fly again          ESC  mission select", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-R", () => this.scene.start("Flight", { missionId: this.mission.id }));
    keyboard.on("keydown-ESC", () => this.scene.start("Menu"));
    keyboard.on("keydown-ENTER", () => this.scene.start("Flight", { missionId: this.mission.id }));
  }
}

function within(value: number, limit: number): string {
  const ratio = Math.abs(value) / limit;
  if (ratio > 1) return BAD;
  if (ratio > 0.7) return WARN;
  return GOOD;
}

function degrees(radians: number): string {
  return ((radians * 180) / Math.PI).toFixed(1);
}
