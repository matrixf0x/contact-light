/**
 * Mission select.
 *
 * Every entry shows the body's real numbers, because those numbers are the
 * difficulty. Knowing Titan is 1.35 m/s² with 5.4 kg/m³ of air tells an
 * informed player more than any star rating would.
 */
import Phaser from "phaser";

import { escapeVelocity } from "@engine/bodies/environment";
import { CASES } from "@engine/contingency";
import { surveyCatalogue } from "@engine/expedition";
import { starGlyphs, rateRun } from "@engine/mission/rating";
import { audio } from "../audio/AudioEngine";
import { MISSIONS, type Mission } from "../data/missions";
import { isSolved, parFor } from "../data/solutions";
import { recomputeUnlocked, achievementCatalogue } from "../store/achievements";
import { bestRunFor, listRuns } from "../store/flightLog";
import { metCount, savedCount } from "../store/contingencyLog";
import { boardLine } from "../ui/contingencyFormat";
import { DIM, FONT, GOOD as ACCENT, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

export class MenuScene extends Phaser.Scene {
  private rows: Phaser.GameObjects.Container[] = [];
  private selected = 0;
  private briefText!: Phaser.GameObjects.Text;
  private muteBadge!: Phaser.GameObjects.Text;

  constructor() {
    super({ key: "Menu" });
  }

  create(): void {
    const width = this.scale.width;
    const height = this.scale.height;

    // Phaser reuses this instance on every `scene.start("Menu")`, so the rows
    // built on the last visit are still listed here — and were destroyed with
    // the display list when the scene shut down. Selecting one of those reads
    // `getAt(0)` off an emptied container and throws, which killed the menu the
    // first time a player came back to it from a flight, a debrief or the log.
    this.rows = [];
    this.selected = 0;
    teardownOnShutdown(this, () => this.shutdown());

    this.add
      .text(48, 48, "CONTACT LIGHT", {
        fontFamily: FONT,
        fontSize: "38px",
        color: INK,
      })
      .setLetterSpacing(6);

    this.add.text(48, 96, "A landing simulator for the real solar system", {
      fontFamily: FONT,
      fontSize: "14px",
      color: DIM,
    });

    // Pinned to the header, not stacked under the mission list with the
    // atlas/contingency links below — this list already runs long enough on
    // a short window that a fifth stacked block would land off-screen (the
    // whole reason the atlas/contingency pair's own text occasionally
    // crowds the footer on a 7-mission roster). A one-line badge next to the
    // title stays reachable regardless of mission count or window height.
    const trophyBadge = this.add.text(width - 48, 56, this.achievementsLine(), {
      fontFamily: FONT,
      fontSize: "13px",
      color: ACCENT,
    });
    trophyBadge.setOrigin(1, 0);
    trophyBadge.setInteractive({ useHandCursor: true });
    trophyBadge.on("pointerdown", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Achievements");
    });

    // The mute toggle, stacked under the achievements badge rather than
    // competing with the mission list for space — a first-time visitor on
    // the public web demo needs to be able to silence the game the instant
    // they land, before they have found or flown a single mission.
    this.muteBadge = this.add.text(width - 48, 80, "", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });
    this.muteBadge.setOrigin(1, 0);
    this.muteBadge.setInteractive({ useHandCursor: true });
    this.muteBadge.on("pointerdown", () => this.toggleMute());
    this.updateMuteBadge();

    const startY = 160;
    const rowHeight = 64;

    MISSIONS.forEach((mission, index) => {
      const container = this.add.container(48, startY + index * rowHeight);

      const marker = this.add.text(0, 6, "", {
        fontFamily: FONT,
        fontSize: "16px",
        color: ACCENT,
      });

      const title = this.add.text(28, 0, mission.name.toUpperCase(), {
        fontFamily: FONT,
        fontSize: "18px",
        color: INK,
      });

      const site = this.add.text(28, 24, `${mission.body.name}  ·  ${mission.site}`, {
        fontFamily: FONT,
        fontSize: "12px",
        color: DIM,
      });

      const stats = this.add.text(28, 42, this.statLine(mission), {
        fontFamily: FONT,
        fontSize: "11px",
        color: DIM,
      });

      // Your standing on this mission, from the flight log. Drawn from the
      // stored record rather than a separate progress blob, so it can never
      // disagree with the run it came from.
      const best = this.add.text(560, 8, this.bestLine(mission), {
        fontFamily: FONT,
        fontSize: "13px",
        color: DIM,
      });

      container.add([marker, title, site, stats, best]);
      container.setSize(640, rowHeight);
      container.setInteractive(
        new Phaser.Geom.Rectangle(0, 0, 640, rowHeight),
        Phaser.Geom.Rectangle.Contains
      );
      container.on("pointerover", () => this.select(index));
      container.on("pointerdown", () => {
        audio.unlock();
        this.launch();
      });

      this.rows.push(container);
    });

    // The way out of the six authored missions and into the rest of the
    // catalogue. Placed under the list rather than in it, because an
    // expedition is not a mission with a next one after it.
    const atlasY = startY + MISSIONS.length * rowHeight + 14;
    const atlasTitle = this.add.text(48, atlasY, "THE ATLAS", {
      fontFamily: FONT,
      fontSize: "18px",
      color: ACCENT,
    });
    atlasTitle.setInteractive({ useHandCursor: true });
    atlasTitle.on("pointerdown", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Atlas");
    });

    this.add.text(48, atlasY + 24, this.atlasLine(), {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: Math.min(760, width - 96) },
      lineSpacing: 4,
    });

    // The third entrance: the same pipeline with something broken on the
    // vehicle. Separate from both lists because a contingency is not a place
    // you fly to, it is a thing that happens to you on the way down.
    const boardY = atlasY + 60;
    const boardTitle = this.add.text(48, boardY, "CONTINGENCIES", {
      fontFamily: FONT,
      fontSize: "18px",
      color: WARN,
    });
    boardTitle.setInteractive({ useHandCursor: true });
    boardTitle.on("pointerdown", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Contingency");
    });

    this.add.text(48, boardY + 24, this.contingencyLine(), {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: Math.min(760, width - 96) },
      lineSpacing: 4,
    });

    this.briefText = this.add.text(48, height - 140, "", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
      wordWrap: { width: Math.min(760, width - 96) },
      lineSpacing: 5,
    });

    this.add.text(
      48,
      height - 48,
      `TAP a mission, or ARROWS + ENTER.  A atlas   C contingencies   L flight log (${listRuns().length})   T achievements   M mute   ·   in flight: left thumb throttle, right thumb rotate`,
      { fontFamily: FONT, fontSize: "12px", color: DIM }
    );

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => {
      audio.unlock();
      this.select(this.selected + 1);
    });
    keyboard.on("keydown-UP", () => {
      audio.unlock();
      this.select(this.selected - 1);
    });
    keyboard.on("keydown-ENTER", () => {
      audio.unlock();
      this.launch();
    });
    keyboard.on("keydown-SPACE", () => {
      audio.unlock();
      this.launch();
    });
    keyboard.on("keydown-A", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Atlas");
    });
    keyboard.on("keydown-C", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Contingency");
    });
    keyboard.on("keydown-L", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Log");
    });
    keyboard.on("keydown-T", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Achievements");
    });
    keyboard.on("keydown-M", () => this.toggleMute());

    this.select(0);
  }

  /** Flip the mute flag and redraw the badge. Muting plays no confirmation
   * tone (there would be nothing to hear); unmuting does. */
  private toggleMute(): void {
    audio.unlock();
    const muted = audio.toggleMuted();
    if (!muted) audio.playClick();
    this.updateMuteBadge();
  }

  private updateMuteBadge(): void {
    const muted = audio.isMuted();
    this.muteBadge.setText(muted ? "M  SOUND: OFF" : "M  SOUND: ON");
    this.muteBadge.setColor(muted ? WARN : DIM);
  }

  /**
   * What the atlas is offering, counted from the catalogue rather than typed.
   *
   * The whole point of the screen is that the number is large and real; a
   * hard-coded "21 more worlds" would drift the moment a body is added.
   */
  private atlasLine(): string {
    const surveys = surveyCatalogue();
    const reachable = surveys.filter((survey) => !survey.unreachable).length;
    return `Every world in the catalogue: ${reachable} of ${surveys.length} are flyable with the real spacecraft on the roster, and the rest say why not.   A`;
  }

  /**
   * What the casebook is offering, counted from the casebook.
   *
   * Same rule as the atlas line above it: the number comes from the content,
   * so adding a ninth case does not leave the menu claiming eight.
   */
  private contingencyLine(): string {
    return `Real spaceflight anomalies, flown as they happened: ${boardLine(
      metCount(),
      savedCount(),
      CASES.length
    )}.   C`;
  }

  /**
   * What the trophy board is offering, counted from the real catalogue —
   * same rule as the atlas and contingency lines: the number comes from the
   * achievements module's own catalogue plus the real unlocked set, so it
   * can never drift from what the board itself shows.
   */
  private achievementsLine(): string {
    const total = achievementCatalogue().length;
    const unlocked = recomputeUnlocked().size;
    return `T  ACHIEVEMENTS  ${unlocked}/${total}`;
  }

  private statLine(mission: Mission): string {
    const body = mission.body;
    const air = body.atmosphere
      ? `${body.atmosphere.surfaceDensity_kgm3} kg/m³ ${body.atmosphere.composition.split(",")[0]}`
      : "no atmosphere";
    return [
      `g ${body.surfaceGravity_ms2} m/s²`,
      air,
      `escape ${(escapeVelocity(body) / 1000).toFixed(2)} km/s`,
      `gear limit ${mission.vehicle.gear.maxVerticalSpeed_ms} m/s`,
    ].join("   ·   ");
  }

  private select(index: number): void {
    this.selected = Phaser.Math.Wrap(index, 0, MISSIONS.length);
    this.rows.forEach((row, i) => {
      const marker = row.getAt(0) as Phaser.GameObjects.Text;
      const title = row.getAt(1) as Phaser.GameObjects.Text;
      const active = i === this.selected;
      marker.setText(active ? "▸" : "");
      title.setColor(active ? ACCENT : INK);
    });
    this.briefText.setText(MISSIONS[this.selected]!.brief);
  }

  /**
   * Your best result on a mission, as stars plus the score.
   *
   * Stars need par, and par needs the solver — which costs a full simulated
   * descent. The menu will not pay that for six missions before it can draw,
   * so a mission that has not been solved yet shows the score alone and the
   * stars appear once the briefing has been opened.
   */
  private bestLine(mission: Mission): string {
    const best = bestRunFor(mission.id);
    if (!best) return "not flown";
    if (!isSolved(mission)) return `best ${best.outcome.score}`;

    const stars = rateRun(
      parFor(mission),
      {
        grade: best.outcome.grade,
        propellantRemaining_kg: best.outcome.propellantRemaining_kg,
        time_s: best.outcome.time_s,
        missDistance_m: best.outcome.missDistance_m,
        verticalSpeed_ms: best.outcome.verticalSpeed_ms,
      },
      mission.vehicle.gear
    ).stars;
    return `${starGlyphs(stars)}  best ${best.outcome.score}`;
  }

  private launch(): void {
    audio.playClick();
    this.scene.start("Brief", { missionId: MISSIONS[this.selected]!.id });
  }

  private shutdown(): void {
    // The containers themselves belong to the display list, which destroys
    // them. Dropping the references is what stops the next `create` seeing them.
    this.rows = [];
  }
}
