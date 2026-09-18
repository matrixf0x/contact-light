/**
 * The debrief — your descent, replayed and measured.
 *
 * The result screen tells you what happened at the bottom. This tells you
 * where it went wrong, which is almost never at the bottom. Scrub the flight,
 * watch your path against the solver's over the same terrain, read any channel
 * of telemetry from either flight at the same instant, and see the ledger of
 * your run against par line by line.
 *
 * It is driven entirely by the stored journal, so it works on a run flown five
 * seconds ago and on one flown last week and loaded from the flight log. Both
 * are re-simulated from the inputs; nothing about a flight is stored except
 * what the pilot did.
 */
import Phaser from "phaser";

import { starGlyphs, rateRun, type RunRating } from "@engine/mission/rating";
import { decodeJournal } from "@engine/replay/journal";
import { verifyRecord } from "@engine/replay/record";
import { sampleAtTick, sampleTelemetry, CHANNEL_ORDER } from "@engine/replay/telemetry";
import type { FlightRecord, TelemetrySeries } from "@engine/replay/types";
import type { TelemetryChannel } from "@engine/replay/telemetry";
import { TICK_HZ } from "@engine/sim/flight";
import { flightConfigFor } from "../data/flightConfig";
import { getMission, type Mission } from "../data/missions";
import { getGhostSeries, getSolution, parFor } from "../data/solutions";
import { ReplayStage } from "../render/ReplayStage";
import { TelemetryChart } from "../render/TelemetryChart";
import { backTarget, type BackTarget } from "../ui/navigation";
import { BAD, clock, DIM, FAINT, FONT, GOOD, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

export interface DebriefData {
  /** The run to examine. Comes from the result screen or the flight log. */
  readonly record: FlightRecord;
  /** Where ESC should go back to. */
  readonly returnTo: "Result" | "Log" | "Contingency";
  /**
   * The screen the whole chain started from. See ../ui/navigation.
   *
   * Only the result screen needs it — it is the one back target that has to be
   * rebuilt with a payload, and it carries its own way out. It is also what
   * "fly it again" hands the new flight, so the second run remembers the
   * entrance the first one came through.
   */
  readonly resumeTo?: string;
}

/** Ticks the scrubber moves per keypress, and per second when playing. */
const STEP_TICKS = TICK_HZ / 2;

export class DebriefScene extends Phaser.Scene {
  private record!: FlightRecord;
  private returnTo!: DebriefData["returnTo"];
  private resumeTo: BackTarget = "Menu";
  private mission!: Mission;

  private run!: TelemetrySeries;
  private ghost: TelemetrySeries | null = null;
  private rating!: RunRating;
  private verified = false;
  private verifyReason = "";

  private stage!: ReplayStage;
  private chart!: TelemetryChart;

  private playhead = 0;
  private playing = true;
  private channelIndex = 0;
  private showGhost = true;

  private eventText!: Phaser.GameObjects.Text;
  private readonly owned: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super({ key: "Debrief" });
  }

  init(data: DebriefData): void {
    this.record = data.record;
    this.returnTo = data.returnTo;
    this.resumeTo = backTarget(data.resumeTo);
    this.mission = getMission(data.record.missionId);
    this.playhead = 0;
    this.playing = true;
    this.channelIndex = 0;
    this.showGhost = true;
  }

  create(): void {
    // Phaser never calls `shutdown` by itself — see ./lifecycle. The stage and
    // the chart hold their own Graphics objects, so this is what stops a second
    // visit drawing over the first one's.
    this.owned.length = 0;
    teardownOnShutdown(this, () => this.shutdown());

    const config = flightConfigFor(this.mission, this.record.seed);

    // Re-flying the record is also how it is verified: if the journal does not
    // reproduce the recorded hash — or if the stored result is not the one the
    // journal produces — the numbers on this screen are not the numbers that
    // were flown, and the screen says so rather than pretending. Par goes in
    // so the score is checked against the replay too.
    const verification = verifyRecord(
      config,
      this.record,
      parFor(this.mission).propellantRemaining_kg
    );
    this.verified = verification.ok;
    this.verifyReason = verification.reason;

    // Sampled only as far as the record goes. A contingency that ended in an
    // abort was still airborne at its last command, and without the cap the
    // sampler would coast the vehicle on past the flight and chart a crash
    // that is not in the record.
    this.run = sampleTelemetry(config, decodeJournal(this.record.journal), {
      maxTicks: this.record.ticks,
    });

    const solution = getSolution(this.mission);
    this.ghost = solution.feasible ? getGhostSeries(this.mission) : null;

    this.rating = rateRun(
      parFor(this.mission),
      {
        grade: this.record.outcome.grade,
        propellantRemaining_kg: this.record.outcome.propellantRemaining_kg,
        time_s: this.record.outcome.time_s,
        missDistance_m: this.record.outcome.missDistance_m,
        verticalSpeed_ms: this.record.outcome.verticalSpeed_ms,
      },
      this.mission.vehicle.gear
    );

    this.stage = new ReplayStage(
      this,
      this.mission.terrain,
      this.mission.body,
      this.mission.vehicle
    );
    this.chart = new TelemetryChart(this);

    this.header();
    this.ledger();

    this.eventText = this.text(48, this.scale.height - 78, "", 12, WARN);

    this.text(
      48,
      this.scale.height - 46,
      "← →  scrub    SPACE  play/pause    TAB  channel    G  ghost on/off    R  fly again    ESC  back",
      12,
      DIM
    );

    this.bindKeys();
  }

  private bindKeys(): void {
    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-LEFT", () => this.scrub(-STEP_TICKS));
    keyboard.on("keydown-RIGHT", () => this.scrub(STEP_TICKS));
    keyboard.on("keydown-SPACE", () => {
      // Restarting from the top when paused at the end is what everyone
      // reaches for; making them scrub back first is pure friction.
      if (!this.playing && this.playhead >= this.run.ticks) this.playhead = 0;
      this.playing = !this.playing;
    });
    keyboard.on("keydown-TAB", () => {
      this.channelIndex = (this.channelIndex + 1) % CHANNEL_ORDER.length;
    });
    keyboard.on("keydown-G", () => {
      this.showGhost = !this.showGhost;
    });
    keyboard.on("keydown-R", () =>
      this.scene.start("Flight", { missionId: this.mission.id, returnTo: this.resumeTo })
    );
    keyboard.on("keydown-ESC", () => this.back());
  }

  private back(): void {
    if (this.returnTo === "Log") {
      this.scene.start("Log");
      return;
    }
    if (this.returnTo === "Contingency") {
      this.scene.start("Contingency");
      return;
    }
    // Back to the result screen the review was opened from, rebuilt from the
    // same record it is showing — not to the menu, which is where reviewing a
    // run used to strand the player.
    this.scene.start("Result", {
      missionId: this.mission.id,
      record: this.record,
      returnTo: this.resumeTo,
    });
  }

  private scrub(delta: number): void {
    this.playing = false;
    this.playhead = Phaser.Math.Clamp(this.playhead + delta, 0, this.run.ticks);
  }

  private header(): void {
    const outcome = this.record.outcome;
    const crashed = outcome.grade === "crash" || outcome.grade === "none";
    const color = crashed ? BAD : outcome.grade === "hard" ? WARN : GOOD;

    this.text(48, 30, "FLIGHT RECORDER", 24, INK).setLetterSpacing(4);
    this.text(
      48,
      62,
      `${this.mission.name.toUpperCase()}  ·  ${this.mission.body.name.toUpperCase()}  ·  ${this.mission.site.toUpperCase()}`,
      12,
      DIM
    );

    this.text(48, 84, `${starGlyphs(this.rating.stars)}  ${this.rating.label.toUpperCase()}`, 16, color);

    // The verification badge. It is the same check a leaderboard server would
    // run, so saying "verified" here means something precise: this journal
    // re-simulates, tick for tick, to the hash stored with it.
    this.text(
      Math.min(560, this.scale.width * 0.45),
      86,
      this.verified ? `VERIFIED  ${this.record.finalHash}` : `UNVERIFIED  ${this.verifyReason}`,
      11,
      this.verified ? GOOD : WARN
    );
  }

  /** Your run against par, line by line. */
  private ledger(): void {
    const solution = getSolution(this.mission);
    const outcome = this.record.outcome;
    const gear = this.mission.vehicle.gear;

    const x = 48;
    let y = 130;

    this.text(x, y - 20, "RUN", 11, FAINT);
    this.text(x + 200, y - 20, "PAR", 11, FAINT);

    const row = (label: string, mine: string, par: string, color = INK): void => {
      this.text(x, y + 3, label, 11, FAINT);
      this.text(x + 200, y, mine, 14, color);
      this.text(x + 330, y + 2, par, 12, DIM);
      y += 26;
    };

    row(
      "PROPELLANT LEFT",
      `${outcome.propellantRemaining_kg.toFixed(0)} kg`,
      `${solution.parPropellantRemaining_kg.toFixed(0)} kg`,
      this.rating.fuelRatio >= 0.8 ? GOOD : this.rating.fuelRatio >= 0.5 ? WARN : BAD
    );
    row(
      "DESCENT TIME",
      clock(outcome.time_s),
      clock(solution.parTime_s),
      INK
    );
    row(
      "TOUCHDOWN RATE",
      `${outcome.verticalSpeed_ms.toFixed(2)} m/s`,
      `limit ${gear.maxVerticalSpeed_ms}`,
      outcome.verticalSpeed_ms > gear.maxVerticalSpeed_ms ? BAD : GOOD
    );
    row(
      "LATERAL AT CONTACT",
      `${outcome.horizontalSpeed_ms.toFixed(2)} m/s`,
      `limit ${gear.maxHorizontalSpeed_ms}`,
      outcome.horizontalSpeed_ms > gear.maxHorizontalSpeed_ms ? BAD : GOOD
    );
    row(
      "TILT vs SLOPE",
      `${((outcome.tiltError_rad * 180) / Math.PI).toFixed(1)}°`,
      `limit ${((gear.maxTilt_rad * 180) / Math.PI).toFixed(0)}°`,
      outcome.tiltError_rad > gear.maxTilt_rad ? BAD : GOOD
    );
    row(
      "RANGE FROM PAD",
      `${outcome.missDistance_m.toFixed(1)} m`,
      `${solution.missDistance_m.toFixed(1)} m`,
      outcome.missDistance_m <= gear.span_m * 1.5 ? GOOD : INK
    );
    row(
      "PEAK DESCENT",
      `${this.run.maxDescentRate_ms.toFixed(1)} m/s`,
      this.ghost ? `${this.ghost.maxDescentRate_ms.toFixed(1)} m/s` : "—",
      INK
    );
    row(
      "TOTAL IMPULSE",
      `${(this.run.totalImpulse_Ns / 1000).toFixed(1)} kN·s`,
      this.ghost ? `${(this.ghost.totalImpulse_Ns / 1000).toFixed(1)} kN·s` : "—",
      INK
    );
    row("SCORE", `${outcome.score}`, `${solution.parScore}`, GOOD);

    y += 8;
    for (const note of this.rating.notes) {
      this.text(x, y, note, 11, DIM, {
        wordWrap: { width: 430 },
        lineSpacing: 3,
      });
      y += note.length > 78 ? 32 : 18;
    }
  }

  update(_time: number, deltaMs: number): void {
    if (this.playing) {
      this.playhead += (deltaMs / 1000) * TICK_HZ;
      if (this.playhead >= this.run.ticks) {
        this.playhead = this.run.ticks;
        this.playing = false;
      }
    }

    const width = this.scale.width;
    const height = this.scale.height;

    const stageX = Math.min(520, width * 0.42);
    const stageRect = {
      x: stageX,
      y: 120,
      width: width - stageX - 40,
      height: Math.max(180, height * 0.42),
    };
    const chartRect = {
      x: stageX,
      y: stageRect.y + stageRect.height + 16,
      width: stageRect.width,
      height: Math.max(120, height * 0.26),
    };

    const tick = Math.round(this.playhead);
    const sample = sampleAtTick(this.run, tick);
    if (sample) {
      this.stage.draw(stageRect, this.run, this.visibleGhost(), sample, this.mission.targetX_m);
    }

    this.chart.draw(
      chartRect,
      CHANNEL_ORDER[this.channelIndex] as TelemetryChannel,
      this.run,
      this.visibleGhost(),
      tick
    );

    this.eventText.setY(height - 78).setText(this.nearestEvent(tick));
  }

  private visibleGhost(): TelemetrySeries | null {
    return this.showGhost ? this.ghost : null;
  }

  /** The timeline entry closest to the playhead, or the empty string. */
  private nearestEvent(tick: number): string {
    let closest: { tick: number; detail: string } | null = null;
    for (const event of this.run.events) {
      const distance = Math.abs(event.tick - tick);
      if (distance > TICK_HZ * 2) continue;
      if (closest === null || distance < Math.abs(closest.tick - tick)) {
        closest = { tick: event.tick, detail: event.detail };
      }
    }
    return closest ? `T+${(closest.tick / TICK_HZ).toFixed(1)}  ${closest.detail}` : "";
  }

  private text(
    x: number,
    y: number,
    value: string,
    size: number,
    color: string,
    extra: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {}
  ): Phaser.GameObjects.Text {
    const t = this.add
      .text(x, y, value, { fontFamily: FONT, fontSize: `${size}px`, color, ...extra })
      .setScrollFactor(0)
      .setDepth(60);
    this.owned.push(t);
    return t;
  }

  shutdown(): void {
    const keyboard = this.input.keyboard;
    for (const key of ["LEFT", "RIGHT", "SPACE", "TAB", "G", "R", "ESC"]) {
      keyboard?.off(`keydown-${key}`);
    }
    this.stage?.destroy();
    this.chart?.destroy();
    for (const object of this.owned) object.destroy();
    this.owned.length = 0;
  }
}
