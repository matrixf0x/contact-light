/**
 * The mission briefing.
 *
 * Everything on this screen comes from somewhere real. The body's numbers are
 * measured; the vehicle's are published; and par, ignition altitude and the
 * difficulty grade come from the closed-form descent in `engine/expedition/`
 * (§3.4 of PLAN.md). Nothing here is a designer's estimate.
 *
 * It exists because a landing is a problem with a known answer, and being told
 * the answer's *shape* — burn at this altitude, expect to spend this much,
 * there is this much room for error — is the difference between a game that
 * teaches and one that just kills you repeatedly.
 */
import Phaser from "phaser";

import { escapeVelocity, terminalVelocity } from "@engine/bodies/environment";
import { deltaV, wetMass } from "@engine/sim/vehicles";
import { starGlyphs } from "@engine/mission/rating";
import type { MissionCertificate } from "@engine/expedition";
import { getSolution, isSolved } from "../data/solutions";
import { getMission, type Mission } from "../data/missions";
import { bestRunFor } from "../store/flightLog";
import { backLabel, backTarget, type BackTarget } from "../ui/navigation";
import { briefTouchActions } from "../ui/touchActions";
import { clock, DIM, FAINT, FONT, GOOD, INK, WARN, BAD } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const DIFFICULTY_COLOR: Readonly<Record<string, string>> = {
  routine: GOOD,
  demanding: GOOD,
  marginal: WARN,
  "knife-edge": BAD,
};

export class BriefScene extends Phaser.Scene {
  private mission!: Mission;
  /**
   * Where ESC goes back to.
   *
   * Mission select is the default, and it was the only caller until the atlas
   * arrived. An expedition briefing reached from the outfit screen has to
   * return there instead, or backing out of a derived descent drops the player
   * onto a list of six authored ones with no way back to the world they were
   * looking at.
   */
  private returnTo: BackTarget = "Menu";
  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  /** Real bottom edge of the wrapped brief paragraph, set by `header()` and
   * read by `body()` — see the comment on `body()`'s `y` for why. */
  private briefBottom = 0;

  constructor() {
    super({ key: "Brief" });
  }

  init(data: { missionId: string; returnTo?: string }): void {
    this.mission = getMission(data.missionId);
    this.returnTo = backTarget(data.returnTo);
  }

  create(): void {
    const m = this.mission;

    // Phaser never calls `shutdown` by itself — see ./lifecycle.
    this.owned.length = 0;
    teardownOnShutdown(this, () => this.shutdown());

    this.header();

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-ENTER", () => this.fly());
    keyboard.on("keydown-SPACE", () => this.fly());
    keyboard.on("keydown-ESC", () => this.scene.start(this.returnTo));

    if (isSolved(m)) {
      this.body(getSolution(m));
      return;
    }

    // Certifying is a closed-form calculation now — effectively free — but the
    // deferral stays: it reads as the screen saying what it is doing rather
    // than as hidden latency, and a next-tick call still beats running it
    // before the first paint.
    const waiting = this.text(48, 210, "COMPUTING OPTIMAL DESCENT…", 14, DIM);
    this.time.delayedCall(16, () => {
      const solution = getSolution(m);
      waiting.destroy();
      this.body(solution);
    });
  }

  private header(): void {
    const m = this.mission;

    this.text(48, 44, m.name.toUpperCase(), 32, INK).setLetterSpacing(5);
    this.text(48, 88, `${m.body.name.toUpperCase()}  ·  ${m.site.toUpperCase()}`, 13, DIM);
    this.text(48, 110, `${m.vehicle.name}  ·  ${m.vehicle.operator} ${m.vehicle.year}`, 13, DIM);

    const briefText = this.text(48, 148, m.brief, 13, DIM, {
      wordWrap: { width: Math.min(820, this.scale.width - 96) },
      lineSpacing: 5,
    });
    this.briefBottom = briefText.y + briefText.height;
  }

  /** The part that needs the certificate. */
  private body(solution: MissionCertificate): void {
    const m = this.mission;
    const width = this.scale.width;
    const leftX = 48;
    const rightX = Math.min(660, width * 0.52);

    // `y` used to start at a fixed 214, which assumed the brief paragraph
    // above it never ran past two short wrapped lines. It does, on several
    // real missions — confirmed live, on Mars/Phoenix's own "Thin Comfort"
    // briefing, where the third wrapped line of the brief paragraph ran
    // straight through "THE WORLD" and the gravity row underneath it.
    // Starting from the paragraph's real measured bottom (never less than
    // the original 214, so a short brief keeps its original spacing)
    // fixes this for every mission, not just the long ones already caught.
    let y = Math.max(214, this.briefBottom + 28);
    const row = (label: string, value: string, color = INK, note = ""): void => {
      this.text(leftX, y + 3, label, 11, FAINT);
      const valueText = this.text(leftX + 210, y, value, 15, color);
      // The note used to sit at a fixed `leftX + 400` regardless of how wide
      // the value next to it actually rendered — fine for a short value like
      // "364 kg", but GEAR LIMITS's own value ("4.3 m/s down · 1.5 m/s
      // across") is wide enough to run past that fixed column and straight
      // through the note sitting there, on every mission's briefing,
      // confirmed live on both Mars/Phoenix and this session's new Surveyor
      // mission. Clearing the value's real measured width instead of a
      // guessed offset fixes every row, not just the one caught by eye.
      if (note) {
        const noteX = Math.max(leftX + 400, valueText.x + valueText.width + 16);
        this.text(noteX, y + 3, note, 11, DIM);
      }
      y += 28;
    };

    this.text(leftX, y - 26, "THE WORLD", 11, DIM);
    const air = m.body.atmosphere;
    row("SURFACE GRAVITY", `${m.body.surfaceGravity_ms2.toFixed(3)} m/s²`);
    row(
      "ATMOSPHERE",
      air ? `${air.surfaceDensity_kgm3} kg/m³` : "none",
      air ? INK : DIM,
      air ? air.composition : "drag does nothing for you here"
    );
    row("ESCAPE VELOCITY", `${(escapeVelocity(m.body) / 1000).toFixed(3)} km/s`);
    const terminal = terminalVelocity(
      m.body,
      0,
      wetMass(m.vehicle),
      m.vehicle.dragCoefficient,
      m.vehicle.referenceArea_m2
    );
    row(
      "TERMINAL VELOCITY",
      terminal === null ? "—" : `${terminal.toFixed(1)} m/s`,
      terminal === null ? DIM : terminal < m.vehicle.gear.maxVerticalSpeed_ms ? GOOD : INK,
      terminal === null
        ? "no air to fall through"
        : terminal < m.vehicle.gear.maxVerticalSpeed_ms
          ? "the air alone would land you"
          : "far above what the gear takes"
    );
    row("DATA QUALITY", m.body.quality, m.body.quality === "measured" ? GOOD : WARN, m.body.source);

    y += 18;
    this.text(leftX, y - 20, "THE VEHICLE", 11, DIM);
    const wet = wetMass(m.vehicle);
    const twr = m.vehicle.maxThrust_N / (wet * m.body.surfaceGravity_ms2);
    row("ALL-UP MASS", `${wet.toFixed(0)} kg`, INK, `${m.vehicle.propellantMass_kg} kg of it propellant`);
    if (m.cargoMass_kg) {
      row(
        "CARGO",
        `${m.cargoMass_kg} kg`,
        WARN,
        "non-propellant, folded into the mass above — it rides down but never burns"
      );
    }
    if (m.surveyWaypoints) {
      row(
        "ROUTE",
        m.surveyWaypoints.map((w) => w.name).join("  →  "),
        WARN,
        "one tank for the whole route — no refuelling between stops"
      );
    }
    row(
      "THRUST / WEIGHT",
      twr.toFixed(2),
      twr < 1 ? BAD : twr < 1.4 ? WARN : GOOD,
      twr < 1 ? "cannot hold itself up here" : twr < 1.4 ? "very little braking margin" : ""
    );
    row(
      "THROTTLE BANDS",
      m.vehicle.throttleBands
        .map((band) => `${(band.min * 100).toFixed(0)}–${(band.max * 100).toFixed(0)}%`)
        .join("  /  "),
      m.vehicle.throttleBands.length > 1 ? WARN : INK,
      m.vehicle.throttleBands.length > 1 ? "the gap between is forbidden" : ""
    );
    row("DELTA-V BUDGET", `${deltaV(m.vehicle, m.vehicle.propellantMass_kg).toFixed(0)} m/s`);
    row(
      "GEAR LIMITS",
      `${m.vehicle.gear.maxVerticalSpeed_ms} m/s down · ${m.vehicle.gear.maxHorizontalSpeed_ms} m/s across`,
      INK,
      `${((m.vehicle.gear.maxTilt_rad * 180) / Math.PI).toFixed(0)}° of tilt`
    );

    this.solutionPanel(solution, rightX);
    this.footer(solution);
  }

  /** The certified answer, which is what makes this screen worth opening. */
  private solutionPanel(solution: MissionCertificate, x: number): void {
    // Same starting point as the left column (`body()`'s own `y`) rather
    // than a second, independent fixed 214 — otherwise a long brief would
    // push "THE WORLD" down on the left while "COMPUTED SOLUTION" stayed
    // put on the right, leaving the two columns' headers at different
    // heights instead of lined up the way every short-brief mission already
    // shows them.
    let y = Math.max(214, this.briefBottom + 28);
    this.text(x, y - 26, "COMPUTED SOLUTION", 11, DIM);

    const row = (label: string, value: string, color = INK): void => {
      this.text(x, y + 3, label, 11, FAINT);
      this.text(x + 190, y, value, 15, color);
      y += 28;
    };

    if (!solution.feasible) {
      this.text(x, y, "NO SOLUTION", 20, BAD);
      this.text(x, y + 30, solution.failure, 12, DIM, {
        wordWrap: { width: Math.min(420, this.scale.width - x - 48) },
        lineSpacing: 4,
      });
      this.text(
        x,
        y + 92,
        "The numbers do not close for this pairing. You are welcome to try, but the mission is not shippable in this state.",
        11,
        WARN,
        { wordWrap: { width: Math.min(420, this.scale.width - x - 48) }, lineSpacing: 4 }
      );
      return;
    }

    row(
      "DIFFICULTY",
      solution.difficulty.toUpperCase(),
      DIFFICULTY_COLOR[solution.difficulty] ?? INK
    );
    row("PAR PROPELLANT LEFT", `${solution.parPropellantRemaining_kg.toFixed(0)} kg`);
    row("PAR DESCENT TIME", clock(solution.parTime_s));
    row(
      "IGNITION ALTITUDE",
      isFinite(solution.ignitionAltitude_m)
        ? `${solution.ignitionAltitude_m.toFixed(0)} m`
        : "immediately"
    );
    row("DELTA-V REQUIRED", `${solution.deltaVUsed_ms.toFixed(0)} m/s`);
    row("MARGIN ON THE TANK", `${(solution.margin * 100).toFixed(0)}%`);
    row("BEST POSSIBLE SCORE", `${solution.parScore}`, GOOD);

    y += 10;
    this.text(x, y, whyItIsHard(solution), 11, DIM, {
      wordWrap: { width: Math.min(420, this.scale.width - x - 48) },
      lineSpacing: 4,
    });

    y += 54;
    const best = bestRunFor(this.mission.id);
    this.text(x, y, "YOUR BEST", 11, DIM);
    if (best) {
      this.text(
        x,
        y + 18,
        `${best.outcome.score}  ·  ${best.outcome.grade}  ·  ${best.outcome.propellantRemaining_kg.toFixed(
          0
        )} kg left  ·  ${best.outcome.missDistance_m.toFixed(0)} m out`,
        13,
        INK
      );
    } else {
      this.text(x, y + 18, "not yet flown", 13, FAINT);
    }
  }

  private footer(solution: MissionCertificate): void {
    const height = this.scale.height;
    this.text(
      48,
      height - 74,
      `${starGlyphs(3)}  three stars: land clean, on the pad, with at least ${(
        solution.parPropellantRemaining_kg * 0.8
      ).toFixed(0)} kg still in the tank.`,
      12,
      DIM
    );
    // Enter and Esc still fly and leave. The buttons are the same two actions
    // for a finger: the mission list is tappable, and without these the
    // briefing was a dead end on a phone.
    this.touchActions(briefTouchActions(backLabel(this.returnTo)), height - 46, (id) => {
      if (id === "fly") this.fly();
      else this.scene.start(this.returnTo);
    });
  }

  /** Lay a row of hit targets out from the left edge. */
  private touchActions(
    actions: readonly { id: string; label: string }[],
    y: number,
    onPress: (id: string) => void
  ): void {
    let x = 48;
    for (const action of actions) {
      const button = this.text(x, y, action.label, 14, action.id === "fly" ? GOOD : INK);
      button.setPadding(10, 8);
      button.setInteractive({ useHandCursor: true });
      button.on("pointerdown", () => onPress(action.id));
      x += button.width + 18;
    }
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

  private fly(): void {
    // The entrance travels with the mission: the result screen and the flight
    // itself both back out to wherever this briefing was opened from.
    this.scene.start("Flight", { missionId: this.mission.id, returnTo: this.returnTo });
  }

  shutdown(): void {
    const keyboard = this.input.keyboard;
    keyboard?.off("keydown-ENTER");
    keyboard?.off("keydown-SPACE");
    keyboard?.off("keydown-ESC");
    for (const object of this.owned) object.destroy();
    this.owned.length = 0;
  }
}

/**
 * One sentence naming the thing that will actually kill you here.
 *
 * Derived from the solution rather than written per mission, so it stays true
 * when a vehicle or a start state changes.
 */
function whyItIsHard(solution: MissionCertificate): string {
  if (solution.margin < 0.08) {
    return "There is almost no propellant margin. Every second of hovering is a second you will not have at the bottom.";
  }
  if (solution.missDistance_m > 20) {
    return "Even the optimal descent struggles to reach the pad. Start the translation early.";
  }
  if (solution.parTime_s > 90) {
    return "This is a long, slow descent. The danger is drift, not speed — watch the lateral rate, not the altimeter.";
  }
  return "Propellant is the scarce thing. Ignite at the computed altitude and do not hover.";
}
