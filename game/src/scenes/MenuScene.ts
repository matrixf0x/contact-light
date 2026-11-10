/**
 * Mission select.
 *
 * Every entry shows the body's real numbers, because those numbers are the
 * difficulty. Knowing Titan is 1.35 m/s² with 5.4 kg/m³ of air tells an
 * informed player more than any star rating would.
 */
import Phaser from "phaser";

import { getBody } from "@engine/bodies/catalog";
import { escapeVelocity } from "@engine/bodies/environment";
import { CASES } from "@engine/contingency";
import {
  dailyExpeditionAt,
  millisUntilNextDaily,
  surveyCatalogue,
  type ExpeditionRef,
} from "@engine/expedition";
import { getVehicle } from "@engine/sim/vehicles";
import { starGlyphs, rateRun } from "@engine/mission/rating";
import { audio } from "../audio/AudioEngine";
import { expeditionIdFor } from "../data/expeditions";
import { MISSIONS, type Mission } from "../data/missions";
import { isSolved, parFor } from "../data/solutions";
import { recomputeUnlocked, achievementCatalogue } from "../store/achievements";
import { dailyStreakAt } from "../store/dailyStreak";
import { bestRunFor, listRuns } from "../store/flightLog";
import { metCount, savedCount } from "../store/contingencyLog";
import { countdown } from "../ui/atlasFormat";
import { boardLine } from "../ui/contingencyFormat";
import { fitAbove, rowsThatFit } from "../ui/layout";
import { BAD, DIM, FONT, GOOD as ACCENT, GOOD, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const LIST_TOP_DEFAULT = 160;
const ROW_HEIGHT_DEFAULT = 64;
const MARGIN = 48;

/**
 * Below this real content width (window width minus both margins), neither
 * a mission row's side-by-side "best run" column nor the header's top-right
 * achievements/mute badges have room to sit beside the text they'd share a
 * line with — `marker + title/site/stats` plus an 80-100px "best" column
 * needs roughly 640px of row width, and the header title at a readable size
 * needs the same width back from the badges. Below it, both switch to a
 * stacked layout instead of a side-by-side one.
 */
const NARROW_WIDTH = 560;

export class MenuScene extends Phaser.Scene {
  private rows: Phaser.GameObjects.Container[] = [];
  private selected = 0;
  private scrollTop = 0;
  private briefText!: Phaser.GameObjects.Text;
  private muteBadge!: Phaser.GameObjects.Text;
  private listTop = LIST_TOP_DEFAULT;
  private rowHeight = ROW_HEIGHT_DEFAULT;
  private narrowRow = false;
  private rowContentWidth = 640;
  private trailerGuard = 300;

  /** Today's certified daily, resolved once per visit in `buildDailyCard`. */
  private daily: ExpeditionRef | null = null;
  private dailyTitle!: Phaser.GameObjects.Text;
  private dailyLine!: Phaser.GameObjects.Text;
  private dailyNote!: Phaser.GameObjects.Text;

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
    this.scrollTop = 0;
    this.daily = null;
    teardownOnShutdown(this, () => this.shutdown());

    // Every text block on this screen is sized against the *real* window
    // width, read fresh on every `create` rather than assumed to be the
    // desktop width this layout was first built at. `Scale.RESIZE` (see
    // `main.ts`) hands this scene whatever the viewport actually is —
    // narrow portrait phones included — and a fixed-width draw call that
    // ignores that is what used to run mission stats, the atlas/contingency
    // copy and the keyboard legend straight off the right edge of a 390px
    // canvas: confirmed live, in a 390x844 (iPhone-class) viewport, where
    // every one of those ran past the edge or, once wrapped, piled up on
    // top of the brief text and footer legend because the fixed vertical
    // budget below the list (the old constant `TRAILER_GUARD`) was tuned
    // for the two-line wraps desktop width produces, not the four-and-five
    // line wraps a 390px width produces from the same sentences.
    const contentWidth = Math.max(220, width - MARGIN * 2);
    const textWrapWidth = Math.min(760, contentWidth);
    const narrow = contentWidth < NARROW_WIDTH;

    // The title used a fixed 38px + 6px letter-spacing on every width. On a
    // narrow phone that alone already ran "CONTACT LIGHT" past the right
    // edge, before the top-right badges are even in the picture. Shrunk to
    // fit — in whole monospace steps, scaling the letter-spacing down with
    // it so a tight size doesn't leave disproportionate gaps — rather than
    // wrapped, because a two-line wordmark reads worse than a smaller
    // single line one does.
    const title = this.add.text(MARGIN, 48, "CONTACT LIGHT", {
      fontFamily: FONT,
      fontSize: "38px",
      color: INK,
    });
    title.setLetterSpacing(6);
    if (narrow) this.shrinkTitleToFit(title, contentWidth, 18, 6, 38);

    const subtitle = this.add.text(MARGIN, title.y + title.height + 8, "A landing simulator for the real solar system", {
      fontFamily: FONT,
      fontSize: "14px",
      color: DIM,
      wordWrap: { width: contentWidth },
      lineSpacing: 4,
    });

    // On a wide window the achievements/mute badges sit top-right, beside
    // the title, exactly as before. On a narrow one there is no room beside
    // a readable-sized title for them, so they move below the header block
    // instead — stacked, left-aligned, still above the mission list — never
    // overlapping it the way a fixed top-right position did once the title
    // beside it needed real width back.
    const trophyBadge = this.add.text(0, 0, this.achievementsLine(), {
      fontFamily: FONT,
      fontSize: "13px",
      color: ACCENT,
    });
    trophyBadge.setInteractive({ useHandCursor: true });
    trophyBadge.on("pointerdown", () => {
      audio.unlock();
      audio.playClick();
      this.scene.start("Achievements");
    });

    this.muteBadge = this.add.text(0, 0, "", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
    });
    this.muteBadge.setInteractive({ useHandCursor: true });
    this.muteBadge.on("pointerdown", () => this.toggleMute());
    this.updateMuteBadge();

    let headerBottom: number;
    if (narrow) {
      trophyBadge.setPosition(MARGIN, subtitle.y + subtitle.height + 12);
      this.muteBadge.setPosition(MARGIN, trophyBadge.y + trophyBadge.height + 6);
      headerBottom = this.muteBadge.y + this.muteBadge.height;
    } else {
      trophyBadge.setPosition(width - MARGIN, 56).setOrigin(1, 0);
      this.muteBadge.setPosition(width - MARGIN, 80).setOrigin(1, 0);
      headerBottom = subtitle.y + subtitle.height;
    }

    // The daily descent, as a persistent card between the header and the
    // mission list rather than a line buried inside the atlas. The research
    // that picked this over the other candidates was specific: Lunar Lander
    // Beyond's own reviewers sit at ~42-45% positive naming the exact gap —
    // "no endless mode... nothing beyond the campaign" — and this game has
    // had the endless half of that (every certified pairing the catalogue
    // can fly, one per UTC day, already built in `engine/expedition/`) since
    // the atlas shipped. What it never had was a reason to open the atlas at
    // all on an ordinary visit: the only way to find the daily was to go
    // looking for it. A card on the first screen a player sees every single
    // session is the whole fix, and it costs nothing new to build it out of.
    const dailyCardTop = headerBottom + 20;
    const dailyCardHeight = this.buildDailyCard(dailyCardTop, textWrapWidth);

    // Real content height from here down, not the old fixed `LIST_TOP = 160`
    // — a wrapped two-line subtitle, the relocated badges, or the daily
    // card's own now-resolved text, on a narrow phone need more room above
    // the mission list than a single-line desktop header does.
    this.listTop = Math.max(
      LIST_TOP_DEFAULT,
      dailyCardTop + dailyCardHeight + 24
    );

    // Below `NARROW_WIDTH` there is no room for the desktop row's side
    // "best run" column (`x = 560` inside a row assumed to be 640px wide,
    // i.e. an absolute x of ~608 — comfortably past the right edge of any
    // phone-width canvas). Stacked rows wrap the site/stats text and move
    // the best-run line underneath instead, and need more per-row height to
    // do it — measured once against the longest real mission text at this
    // width, not guessed, so no mission's row can overflow into the next.
    this.rowContentWidth = contentWidth;
    this.narrowRow = narrow;
    this.rowHeight = this.narrowRow
      ? this.measureNarrowRowHeight(contentWidth)
      : ROW_HEIGHT_DEFAULT;

    // The way out of the authored missions and into the rest of the
    // catalogue, plus the contingency board. Both used to be placed a fixed
    // distance below the mission list (`atlasY + 24` / `atlasY + 60`), which
    // looked fine at six rows and one short sentence apiece and silently
    // broke the moment either grew: confirmed live, on a plain 1280x800
    // window with no resizing, the atlas description's own second wrapped
    // line ran straight through the selected mission's brief text, and on
    // an 8-mission roster the contingency block in turn ran into the
    // footer's keyboard legend. Built and measured off-screen first (Phaser
    // only knows a wrapped text's real height once it exists), then
    // anchored from the *bottom* of the window via `fitAbove` instead of
    // grown down from the list — so neither the brief text nor the footer
    // legend ever moves again, regardless of how many missions are on the
    // menu or how long either sentence is.
    const atlasTitle = this.add.text(48, 0, "THE ATLAS", {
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

    const atlasLineText = this.add.text(48, 0, this.atlasLine(), {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: textWrapWidth },
      lineSpacing: 4,
    });

    // The third entrance: the same pipeline with something broken on the
    // vehicle. Separate from both lists because a contingency is not a place
    // you fly to, it is a thing that happens to you on the way down.
    const boardTitle = this.add.text(48, 0, "CONTINGENCIES", {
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

    const contingencyLineText = this.add.text(48, 0, this.contingencyLine(), {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: textWrapWidth },
      lineSpacing: 4,
    });

    const atlasBlockHeight = 24 + atlasLineText.height;
    const contingencyBlockHeight = 24 + contingencyLineText.height;
    const combinedHeight = atlasBlockHeight + 20 + contingencyBlockHeight;

    // The footer legend used to be one line at any width, so a fixed
    // `height - 48` always cleared it. At a narrow width it wraps to several
    // lines instead (see `wordWrap` below), so its real reserved height is
    // measured — off-screen first, at y=0 — rather than assumed to still be
    // one line tall.
    const footerLegendText = `TAP a mission, or ARROWS + ENTER.  D daily descent   A atlas   C contingencies   L flight log (${listRuns().length})   T achievements   M mute   ·   in flight: left thumb throttle, right thumb rotate`;
    const footerLegend = this.add.text(48, 0, footerLegendText, {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: contentWidth },
      lineSpacing: 4,
    });
    // The 24px floor margin was tuned against the single-line "more free
    // games" corner link (see `index.html`). The Steam call-to-action added
    // later (`storeLink.ts`/`mountStoreLink()`) sits in the opposite corner,
    // also outside the canvas, pinned `bottom: 8px` — but its sentence is
    // long enough to wrap onto two lines at common desktop widths, which
    // pushes its real top edge above where this fixed margin assumed it
    // would stay. Confirmed live at 1280x720: the footer legend's own last
    // line ("right thumb rotate") was overlapping the wrapped Steam prompt
    // text underneath it. `mountStoreLink()` has already run by the time
    // this scene exists (called once in `main.ts` before the game starts),
    // so the real mounted element's height is measured here instead of
    // assumed single-line — same "real height, not a guess" principle as
    // every other block in this layout.
    const steamLinkEl = document.getElementById("steam-link");
    const steamLinkHeight =
      steamLinkEl && steamLinkEl.style.display !== "none"
        ? steamLinkEl.getBoundingClientRect().height
        : 0;
    const footerBottomMargin = Math.max(24, steamLinkHeight + 16);
    const footerHintY = height - footerBottomMargin - footerLegend.height;
    footerLegend.setY(footerHintY);

    // The brief text's own box similarly used a fixed 92px budget, tuned
    // for the one-to-two lines a mission brief wraps to at desktop width.
    // At a narrow width the same sentence can wrap to twice that many
    // lines, so the budget is measured against the longest real brief at
    // this width instead of assumed.
    const briefReservedHeight = Math.max(92, this.measureMaxBriefHeight(textWrapWidth) + 16);
    const footerZoneTop = footerHintY - briefReservedHeight - 20;

    // The real room available below the mission list for the atlas link,
    // the contingency link, the brief text and the footer legend — replacing
    // the old fixed `TRAILER_GUARD` constant that assumed every one of those
    // blocks stayed within the two-line wraps a desktop width produces. Each
    // of those blocks is now measured at the *real* width above, so this
    // guard is exact rather than guessed, and `visibleRows`/`buildRows`
    // shrink the mission list itself — rather than let it collide with any
    // of them — on any width this narrow enough to need more room.
    // `height - footerZoneTop` alone only covers the brief text and footer
    // legend below `footerZoneTop` — it leaves out the atlas+contingency
    // block itself, which sits *above* `footerZoneTop` in the same reserved
    // region (`atlasPreferredTop = listBottom + 14`, see below). Omitting it
    // was exactly the bug that showed up live at a narrow width: the mission
    // list claimed rows right up to (near) the brief text's own floor, with
    // nowhere left for the now-taller (more line-wrapped) atlas+contingency
    // block in between, so `fitAbove` had no choice but to overlap it with
    // the list and the brief text underneath it.
    // The extra +20 beyond `combinedHeight + 14` covers `fitAbove`'s own
    // `minTop` floor (`listBottom + 4`, 10px looser than the `+14` used for
    // `atlasPreferredTop` above) plus a little real rounding slack from
    // wrapped-text height measurements — without it, a block landing
    // exactly at that `minTop` clamp could still touch or shade into the
    // brief text 1-2px below it instead of clearing it outright.
    this.trailerGuard = height - footerZoneTop + combinedHeight + 14 + 20;

    // Capped, not `MISSIONS.length * this.rowHeight` — the list itself now
    // stops drawing rows once it runs out of the room `this.trailerGuard`
    // reserves (see `visibleRows`/`buildRows`), so this always lines up with
    // the bottom of whatever actually got drawn, on any roster size.
    const listBottom = this.listTop + this.visibleRows() * this.rowHeight;
    const atlasPreferredTop = listBottom + 14;
    const atlasTop = fitAbove(atlasPreferredTop, combinedHeight, footerZoneTop, listBottom + 4);

    atlasTitle.setY(atlasTop);
    atlasLineText.setY(atlasTop + 24);

    const boardY = atlasTop + atlasBlockHeight + 20;
    boardTitle.setY(boardY);
    contingencyLineText.setY(boardY + 24);

    this.briefText = this.add.text(48, footerZoneTop + 20, "", {
      fontFamily: FONT,
      fontSize: "13px",
      color: DIM,
      wordWrap: { width: textWrapWidth },
      lineSpacing: 5,
    });

    this.buildRows();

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
    keyboard.on("keydown-D", () => this.launchDaily());

    this.select(0);
  }

  /**
   * The daily descent card.
   *
   * Certifying it is closed-form arithmetic over the catalogue (see
   * `engine/expedition/daily.ts`), not a simulated flight, so unlike a mission
   * list row it costs nothing to resolve synchronously on every visit to this
   * screen rather than deferred a tick the way the atlas's own copy of this
   * same card does — deferring it here would mean the layout below it (the
   * mission list's own top) is computed against a guess at this block's
   * height instead of its real one, which is exactly the class of bug this
   * scene's own width-handling comments already warn about repeatedly.
   *
   * Returns the real height of the block, so the caller can place the
   * mission list below it without guessing.
   */
  private buildDailyCard(top: number, wrapWidth: number): number {
    this.dailyTitle = this.add.text(MARGIN, top, "DESCENT OF THE DAY", {
      fontFamily: FONT,
      fontSize: "18px",
      color: ACCENT,
    });
    this.dailyTitle.setInteractive({ useHandCursor: true });
    this.dailyTitle.on("pointerdown", () => this.launchDaily());

    this.dailyLine = this.add.text(MARGIN, top + 24, "", {
      fontFamily: FONT,
      fontSize: "14px",
      color: DIM,
    });
    this.dailyNote = this.add.text(MARGIN, top + 46, "", {
      fontFamily: FONT,
      fontSize: "12px",
      color: DIM,
      wordWrap: { width: wrapWidth },
      lineSpacing: 4,
    });

    const now = Date.now();
    this.daily = dailyExpeditionAt(now);

    if (!this.daily) {
      // Only reachable if nothing in the catalogue certifies — the roster or
      // the certifier would have to be broken. Say so rather than pointing
      // "D" at a mission that does not exist.
      this.dailyLine.setText("NO CERTIFIED DESCENT TODAY").setColor(BAD);
      this.dailyNote.setText("Nothing in the catalogue certified today.");
    } else {
      const body = getBody(this.daily.bodyId);
      const vehicle = getVehicle(this.daily.vehicleId);
      this.dailyLine
        .setText(`${body.name.toUpperCase()}  ·  ${vehicle.name.toUpperCase()}`)
        .setColor(GOOD);
      this.dailyNote.setText(this.dailyNoteLine(this.daily, now));
    }

    const blockBottom = Math.max(
      this.dailyLine.y + this.dailyLine.height,
      this.dailyNote.y + this.dailyNote.height
    );
    return blockBottom - top;
  }

  /**
   * The daily's status line: your standing on it, your streak, and the
   * countdown to tomorrow's — the same three facts the atlas's own daily
   * row already shows, plus the streak the atlas row does not carry.
   */
  private dailyNoteLine(ref: ExpeditionRef, now: number): string {
    const best = bestRunFor(expeditionIdFor(ref));
    const standing = best ? `your best ${best.outcome.score}` : "not yet flown";
    return `${standing}   ·   ${this.streakLine(now)}   ·   new descent in ${countdown(
      millisUntilNextDaily(now)
    )}   ·   press D`;
  }

  /**
   * The streak as one short phrase.
   *
   * Derived entirely from the flight log (see `store/dailyStreak.ts`) — there
   * is nothing to go stale, because there is nothing stored beyond the runs
   * already shown on the mission rows below. A streak still alive but not
   * yet extended today reads as "today not flown yet" without saying so
   * twice: the line right next to this one already says "not yet flown" when
   * that is true.
   */
  private streakLine(now: number): string {
    const streak = dailyStreakAt(now);
    if (streak.current === 0 && streak.longest === 0) return "no streak yet";
    if (streak.current === 0) return `streak broken · best ${streak.longest}d`;
    const best = streak.longest > streak.current ? ` (best ${streak.longest}d)` : "";
    return `streak ${streak.current}d${best}`;
  }

  /** Jump straight into the daily, bypassing the atlas entirely — the whole
   * point of putting this card on the first screen rather than the second. */
  private launchDaily(): void {
    if (!this.daily) return;
    audio.unlock();
    audio.playClick();
    this.scene.start("Brief", { missionId: expeditionIdFor(this.daily), returnTo: "Menu" });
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

  /** Rows the current window has room for. Read fresh: a reload can land on
   * a different window size than the last visit did. */
  private visibleRows(): number {
    return rowsThatFit(
      this.scale.height,
      this.listTop,
      this.rowHeight,
      this.trailerGuard,
      MISSIONS.length
    );
  }

  /**
   * How tall a stacked (narrow-width) mission row needs to be so none of its
   * wrapped site/stats text — or the best-run line stacked beneath it — can
   * ever run into the next row.
   *
   * Measured once, off-screen, against every real mission's site and stats
   * text at the given wrap width rather than guessed: missions differ in how
   * many words their site name or stat line carries, so the tallest one sets
   * the uniform row height every row uses, with a little slack left over for
   * the shorter ones rather than a tight fit that a future mission could
   * still overrun.
   */
  private measureNarrowRowHeight(contentWidth: number): number {
    const wrapWidth = Math.max(120, contentWidth - 28);
    const probe = this.add.text(0, 0, "", {
      fontFamily: FONT,
      fontSize: "12px",
      wordWrap: { width: wrapWidth },
      lineSpacing: 3,
    });

    let maxSiteHeight = 0;
    for (const mission of MISSIONS) {
      probe.setText(`${mission.body.name}  ·  ${mission.site}`);
      maxSiteHeight = Math.max(maxSiteHeight, probe.height);
    }

    probe.setFontSize(11);
    let maxStatsHeight = 0;
    for (const mission of MISSIONS) {
      probe.setText(this.statLine(mission));
      maxStatsHeight = Math.max(maxStatsHeight, probe.height);
    }

    probe.destroy();

    const titleHeight = 22;
    const siteGap = 4;
    const statsGap = 4;
    const bestHeight = 18;
    const bottomPadding = 16;
    return (
      titleHeight + siteGap + maxSiteHeight + statsGap + maxStatsHeight + statsGap + bestHeight + bottomPadding
    );
  }

  /**
   * How tall the brief-text box needs to be at the real wrap width, measured
   * against the longest authored mission brief rather than the fixed 92px
   * budget tuned for the one-to-two lines a desktop width wraps those
   * sentences to.
   */
  private measureMaxBriefHeight(wrapWidth: number): number {
    const probe = this.add.text(0, 0, "", {
      fontFamily: FONT,
      fontSize: "13px",
      wordWrap: { width: wrapWidth },
      lineSpacing: 5,
    });

    let maxHeight = 0;
    for (const mission of MISSIONS) {
      probe.setText(mission.brief);
      maxHeight = Math.max(maxHeight, probe.height);
    }

    probe.destroy();
    return maxHeight;
  }

  /**
   * Shrinks a letter-spaced title's font size (in whole steps) until it fits
   * inside `maxWidth`, down to `minSize`, scaling the letter spacing down
   * with it on every step.
   *
   * Scaling only the font size and fixing letter spacing at its original
   * value would undercount: a 6px gap between 12 character pairs is 72px on
   * its own, so measuring against the shrunk font size alone while that gap
   * stayed fixed never converged on a small enough width to actually fit a
   * narrow phone.
   */
  private shrinkTitleToFit(
    text: Phaser.GameObjects.Text,
    maxWidth: number,
    minSize: number,
    baseLetterSpacing: number,
    baseSize: number
  ): void {
    let size = baseSize;
    while (text.width > maxWidth && size > minSize) {
      size -= 1;
      text.setFontSize(size);
      text.setLetterSpacing(Math.max(1, Math.round((baseLetterSpacing * size) / baseSize)));
    }
  }

  /**
   * (Re)draw the mission rows for the current scroll position.
   *
   * Only the rows that fit above `this.trailerGuard` are built — on an
   * 8-mission roster and a short window that can be fewer than all of them,
   * same as the atlas's own list. The keyboard and pointer selection below
   * keeps whichever one is selected inside this window, scrolling it back
   * into view rather than ever truncating it silently.
   *
   * Below `NARROW_WIDTH` (`this.narrowRow`), the site/stats text wraps
   * instead of running fixed-width past the right edge, and the best-run
   * line moves underneath them instead of sitting in a side column at a
   * fixed `x = 560` that a narrow canvas does not have.
   */
  private buildRows(): void {
    for (const row of this.rows) row.destroy();
    this.rows = [];

    const visible = Math.min(this.visibleRows(), MISSIONS.length - this.scrollTop);
    const wrapWidth = Math.max(120, this.rowContentWidth - 28);
    for (let i = 0; i < visible; i++) {
      const index = this.scrollTop + i;
      const mission = MISSIONS[index]!;
      const container = this.add.container(48, this.listTop + i * this.rowHeight);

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
        ...(this.narrowRow ? { wordWrap: { width: wrapWidth }, lineSpacing: 3 } : {}),
      });

      const statsY = this.narrowRow ? 24 + site.height + 4 : 42;
      const stats = this.add.text(28, statsY, this.statLine(mission), {
        fontFamily: FONT,
        fontSize: "11px",
        color: DIM,
        ...(this.narrowRow ? { wordWrap: { width: wrapWidth }, lineSpacing: 3 } : {}),
      });

      // Your standing on this mission, from the flight log. Drawn from the
      // stored record rather than a separate progress blob, so it can never
      // disagree with the run it came from. Beside the stats on a wide
      // window (the room the original side column needs); stacked below
      // them on a narrow one, where that column would run off the canvas.
      const best = this.narrowRow
        ? this.add.text(28, statsY + stats.height + 4, this.bestLine(mission), {
            fontFamily: FONT,
            fontSize: "13px",
            color: DIM,
          })
        : this.add.text(560, 8, this.bestLine(mission), {
            fontFamily: FONT,
            fontSize: "13px",
            color: DIM,
          });

      container.add([marker, title, site, stats, best]);
      const hitWidth = this.narrowRow ? this.rowContentWidth : 640;
      container.setSize(hitWidth, this.rowHeight);
      container.setInteractive(
        new Phaser.Geom.Rectangle(0, 0, hitWidth, this.rowHeight),
        Phaser.Geom.Rectangle.Contains
      );
      container.on("pointerover", () => this.select(index));
      container.on("pointerdown", () => {
        audio.unlock();
        this.launch();
      });

      this.rows.push(container);
    }
  }

  private select(index: number): void {
    this.selected = Phaser.Math.Wrap(index, 0, MISSIONS.length);

    // Keep the cursor inside the window, scrolling by one so a held key
    // reads as a scroll rather than a page jump — same rule the atlas list
    // already uses for the same reason.
    const visible = this.visibleRows();
    if (this.selected < this.scrollTop) {
      this.scrollTop = this.selected;
      this.buildRows();
    } else if (this.selected >= this.scrollTop + visible) {
      this.scrollTop = this.selected - visible + 1;
      this.buildRows();
    }

    this.rows.forEach((row, i) => {
      const missionIndex = this.scrollTop + i;
      const marker = row.getAt(0) as Phaser.GameObjects.Text;
      const title = row.getAt(1) as Phaser.GameObjects.Text;
      const active = missionIndex === this.selected;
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
