/**
 * Choosing a spacecraft for a world.
 *
 * Every vehicle in the roster is listed against the selected body, including —
 * especially — the ones that cannot fly it. An Apollo LM weighs 56 kN on Mars
 * and its descent engine makes 45, so it is not a hard landing, it is not a
 * landing. Telling a player that, with the two numbers beside it, is the
 * closest this game comes to teaching rocketry, and it costs nothing because
 * the arithmetic was already being done to rank the atlas.
 *
 * The site is re-rollable. Terrain is derived from the expedition's seed, so a
 * new seed is a new stretch of ground on the same world with the same
 * spacecraft — and the profile preview is there so that means something.
 */
import Phaser from "phaser";

import { getBody } from "@engine/bodies/catalog";
import {
  assessSuitability,
  CARGO_PAYLOADS,
  certifyExpedition,
  isCertificationCached,
  surveyBody,
  type CargoPayload,
  type ExpeditionRef,
  type VehicleSuitability,
} from "@engine/expedition";
import { getVehicle, withCargo } from "@engine/sim/vehicles";
import { expeditionIdFor, planFor } from "../data/expeditions";
import { bestRunFor } from "../store/flightLog";
import { SiteProfile } from "../render/SiteProfile";
import {
  challengeBar,
  deltaVLine,
  hoverLine,
  metres,
  speed,
  verdictColor,
  verdictLabel,
} from "../ui/atlasFormat";
import { bestPairingIndex, unrefusedPairingIndex } from "../ui/roster";
import { BAD, clock, DIM, FAINT, FONT, GOOD, INK, WARN } from "../ui/theme";
import { teardownOnShutdown } from "./lifecycle";

const ROW_TOP = 208;
const ROW_HEIGHT = 46;

/** Where the cargo line sits, above the roster header. */
const CARGO_LINE_Y = 160;

/** Distance from the bottom of the viewport to the status line. */
const STATUS_OFFSET = 76;

export class OutfitScene extends Phaser.Scene {
  private bodyId = "luna";
  private seed = mix(hashString("luna"));
  private suitability: readonly VehicleSuitability[] = [];
  private selected = 0;
  /**
   * Index into `CARGO_PAYLOADS`. Resets to "no cargo" on every world — a
   * payload chosen for one pairing is not implicitly carried to the next, the
   * same way the vehicle selection does not survive a body change either.
   */
  private cargoIndex = 0;

  private readonly owned: Phaser.GameObjects.GameObject[] = [];
  private rows: Phaser.GameObjects.Text[] = [];
  private markers: Phaser.GameObjects.Text[] = [];

  private assessment!: Phaser.GameObjects.Text;
  private assessmentHead!: Phaser.GameObjects.Text;
  private planText!: Phaser.GameObjects.Text;
  private status!: Phaser.GameObjects.Text;
  private siteLabel!: Phaser.GameObjects.Text;
  private cargoLabel!: Phaser.GameObjects.Text;
  private site: SiteProfile | null = null;

  constructor() {
    super({ key: "Outfit" });
  }

  /**
   * `bodyId` is optional because of the way back from the briefing.
   *
   * `BriefScene` returns with `scene.start("Outfit")` and no payload, and
   * Phaser reuses this instance, so keeping the field is what makes the return
   * land on the world the player was looking at instead of throwing on
   * `getBody(undefined)`. Keeping the seed as well means a site they re-rolled
   * is still there when they come back.
   */
  init(data: { bodyId?: string }): void {
    if (data.bodyId && data.bodyId !== this.bodyId) {
      this.bodyId = data.bodyId;
      // The opening site is a function of the body, so arriving at a world for
      // the first time shows the same ground for every player.
      this.seed = mix(hashString(data.bodyId));
      this.cargoIndex = 0;
    }
  }

  create(): void {
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
    this.selected = 0;
    this.site = null;
    teardownOnShutdown(this, () => this.shutdown());

    const body = getBody(this.bodyId);
    this.suitability = surveyBody(body).suitability;

    this.text(48, 44, body.name.toUpperCase(), 30, INK).setLetterSpacing(5);
    this.text(
      48,
      86,
      `${body.system} SYSTEM  ·  g ${body.surfaceGravity_ms2} m/s²  ·  ${
        body.atmosphere ? `${body.atmosphere.surfaceDensity_kgm3} kg/m³` : "no atmosphere"
      }  ·  ${body.surfaceTemperature_K} K`,
      12,
      DIM
    );
    this.text(48, 108, body.flightNote, 12, DIM, {
      wordWrap: { width: Math.min(880, this.scale.width - 96) },
      lineSpacing: 4,
    });

    this.cargoLabel = this.text(48, CARGO_LINE_Y, "", 12, INK);

    this.text(48, ROW_TOP - 26, "THE ROSTER", 11, DIM);
    this.assessmentHead = this.text(this.panelX(), ROW_TOP - 26, "", 11, DIM);
    this.assessment = this.text(this.panelX(), ROW_TOP, "", 12, DIM, {
      wordWrap: { width: Math.max(240, this.scale.width - this.panelX() - 48) },
      lineSpacing: 5,
    });
    this.planText = this.text(this.panelX(), ROW_TOP + 200, "", 11, DIM, {
      wordWrap: { width: Math.max(240, this.scale.width - this.panelX() - 48) },
      lineSpacing: 4,
    });

    this.siteLabel = this.text(48, this.siteRect().y - 22, "", 11, DIM);
    this.site = new SiteProfile(this);

    this.status = this.text(48, this.scale.height - STATUS_OFFSET, "", 12, WARN, {
      wordWrap: { width: Math.min(900, this.scale.width - 96) },
    });
    this.text(
      48,
      this.scale.height - 46,
      "↑ ↓  spacecraft    ← →  cargo    ENTER  certify and brief    R  re-roll the site    ESC  atlas",
      12,
      DIM
    );

    this.buildRows();

    const keyboard = this.input.keyboard!;
    keyboard.on("keydown-DOWN", () => this.select(this.selected + 1));
    keyboard.on("keydown-UP", () => this.select(this.selected - 1));
    keyboard.on("keydown-LEFT", () => this.cycleCargo(-1));
    keyboard.on("keydown-RIGHT", () => this.cycleCargo(1));
    keyboard.on("keydown-ENTER", () => this.certifyAndFly());
    keyboard.on("keydown-SPACE", () => this.certifyAndFly());
    keyboard.on("keydown-R", () => this.reroll());
    keyboard.on("keydown-ESC", () => this.scene.start("Atlas"));

    // Start on the pairing the atlas recommended, not on roster order — the
    // first row is Surveyor, which cannot lift on half the catalogue.
    this.select(this.bestIndex());
  }

  /**
   * The pairing to open on. See ../ui/roster for the rule.
   *
   * The lowest analytic challenge, except that a pairing this site has already
   * refused is not recommended a second time.
   */
  private bestIndex(): number {
    return bestPairingIndex(this.suitability, (vehicleId) => this.isRefused(vehicleId));
  }

  /**
   * True when certification has already been asked about this pairing and
   * said no.
   *
   * Read from the engine's certificate cache and never computed here, so a
   * refused pairing reads as one lookup rather than thirteen of them.
   */
  private isRefused(vehicleId: string): boolean {
    const ref: ExpeditionRef = { bodyId: this.bodyId, vehicleId, seed: this.seed };
    return isCertificationCached(ref) && !certifyExpedition(ref).feasible;
  }

  private panelX(): number {
    return Math.min(640, Math.max(500, this.scale.width * 0.52));
  }

  /**
   * The profile preview sits under the roster, however long the roster is.
   *
   * Its height is what gives, not its position: the status line and the key
   * legend are pinned to the bottom of the viewport, and a fixed 150 px box
   * drawn under a five-row roster crosses both of them on anything shorter
   * than about 640 px. Shrinking the preview keeps the text readable, and the
   * profile still reads at 80 px because the shape is what it is for.
   */
  private siteRect(): { x: number; y: number; width: number; height: number } {
    const width = Math.min(520, Math.max(320, this.scale.width * 0.4));
    const top = ROW_TOP + this.suitability.length * ROW_HEIGHT + 34;
    const available = this.scale.height - STATUS_OFFSET - 12 - top;
    return { x: 48, y: top, width, height: Math.max(80, Math.min(150, available)) };
  }

  private buildRows(): void {
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.rows = [];
    this.markers = [];

    for (let i = 0; i < this.suitability.length; i++) {
      const entry = this.suitability[i] as VehicleSuitability;
      // By id, not by index: the survey happens to be built in roster order,
      // but a row that named the wrong spacecraft beside the right verdict
      // would be the most convincing kind of wrong.
      const vehicle = getVehicle(entry.vehicleId);
      const y = ROW_TOP + i * ROW_HEIGHT;

      const marker = this.add.text(48, y + 2, "", {
        fontFamily: FONT,
        fontSize: "14px",
        color: GOOD,
      });
      const title = this.add.text(
        72,
        y,
        `${vehicle.name.toUpperCase().padEnd(28)}${verdictLabel(entry.verdict)}`,
        { fontFamily: FONT, fontSize: "13px", color: INK }
      );
      const numbers = this.add.text(72, y + 18, this.rowNumbers(entry), {
        fontFamily: FONT,
        fontSize: "10px",
        color: verdictColor(entry.verdict),
      });

      title.setInteractive({ useHandCursor: true });
      title.on("pointerover", () => this.select(i));
      title.on("pointerdown", () => this.certifyAndFly());

      this.markers.push(marker);
      this.rows.push(title, numbers);
    }
  }

  private rowNumbers(entry: VehicleSuitability): string {
    const descent = entry.descent;
    if (entry.verdict === "impossible") {
      return `${challengeBar(1)}   T/W ${descent.thrustToWeight.toFixed(2)}   ${entry.headline}`;
    }
    return [
      challengeBar(entry.challenge),
      `T/W ${descent.thrustToWeight.toFixed(2)}`,
      `Δv ${deltaVLine(descent.deltaVRequired_ms, descent.deltaVBudget_ms)}`,
      hoverLine(entry),
    ].join("   ");
  }

  private select(index: number): void {
    if (this.suitability.length === 0) return;
    this.selected = Phaser.Math.Wrap(index, 0, this.suitability.length);

    for (let i = 0; i < this.markers.length; i++) {
      const active = i === this.selected;
      (this.markers[i] as Phaser.GameObjects.Text).setText(active ? "▸" : "");
      const title = this.rows[i * 2] as Phaser.GameObjects.Text | undefined;
      title?.setColor(active ? GOOD : INK);
    }

    this.status.setText("");
    this.showCargo();
    this.showAssessment();
    this.drawSite();
  }

  private current(): VehicleSuitability {
    return this.suitability[this.selected] as VehicleSuitability;
  }

  /** The selected cargo payload. Defaults to "none" for an out-of-range index. */
  private cargo(): CargoPayload {
    return CARGO_PAYLOADS[this.cargoIndex] ?? (CARGO_PAYLOADS[0] as CargoPayload);
  }

  private currentRef(): ExpeditionRef {
    const entry = this.current();
    const mass = this.cargo().mass_kg;
    // `exactOptionalPropertyTypes` forbids assigning `undefined` to an
    // optional field — it has to be absent — so the key is spread in only
    // when there is a cargo mass to carry.
    return {
      bodyId: entry.bodyId,
      vehicleId: entry.vehicleId,
      seed: this.seed,
      ...(mass > 0 ? { cargoMass_kg: mass } : {}),
    };
  }

  /**
   * The suitability verdict for the selected pairing *with* the selected
   * cargo, recomputed live rather than read from `this.suitability` — that
   * array is the roster's no-cargo baseline (built once per body by
   * `surveyBody`), so a loaded vehicle's verdict, descent and notes have to
   * be assessed separately. `assessSuitability` is a handful of closed-form
   * calculations, so doing this on every cargo keypress costs nothing.
   */
  private liveAssessment(): VehicleSuitability {
    const entry = this.current();
    const mass = this.cargo().mass_kg;
    if (mass <= 0) return entry;
    const body = getBody(this.bodyId);
    const vehicle = withCargo(getVehicle(entry.vehicleId), mass);
    return assessSuitability(body, vehicle);
  }

  private cycleCargo(delta: number): void {
    this.cargoIndex = Phaser.Math.Wrap(this.cargoIndex + delta, 0, CARGO_PAYLOADS.length);
    this.status.setText("");
    this.showCargo();
    this.showAssessment();
    this.drawSite();
  }

  private showCargo(): void {
    const cargo = this.cargo();
    if (cargo.mass_kg <= 0) {
      this.cargoLabel.setText(`CARGO  ${cargo.name}`).setColor(DIM);
      return;
    }
    this.cargoLabel
      .setText(`CARGO  ${cargo.name}, ${cargo.mass_kg} kg — ${cargo.note}`)
      .setColor(WARN);
  }

  private showAssessment(): void {
    const entry = this.liveAssessment();
    const vehicle = getVehicle(entry.vehicleId);

    this.assessmentHead.setText(verdictLabel(entry.verdict)).setColor(verdictColor(entry.verdict));

    const lines = [entry.headline + ".", "", ...entry.notes.map((note) => `— ${note}`)];
    this.assessment.setText(lines.join("\n"));

    if (entry.verdict === "impossible") {
      this.planText.setText(
        [
          "NO DESCENT TO PLAN",
          `${vehicle.name} carries ${deltaVLine(
            entry.descent.deltaVRequired_ms,
            entry.descent.deltaVBudget_ms
          )} and cannot close the gap.`,
          `Source: ${vehicle.source}`,
        ].join("\n")
      );
      return;
    }

    const descent = entry.descent;
    const best = bestRunFor(expeditionIdFor(this.currentRef()));
    this.planText.setText(
      [
        "THE PLANNED DESCENT",
        `RELEASE AT        ${metres(descent.startAltitude_m)} above the site`,
        `ENTRY SPEED       ${speed(descent.entrySpeed_ms)} down`,
        `IGNITE AT         ${metres(descent.ignitionAltitude_m)}, doing ${speed(descent.ignitionSpeed_ms)}`,
        `BURN              ${clock(descent.burnTime_s)} at full thrust`,
        `DESIGNED TIME     ${clock(descent.descentTime_s)}`,
        `CROSSRANGE        ${metres(descent.crossrange_m)} to the pad`,
        `GEAR              ${vehicle.gear.maxVerticalSpeed_ms} m/s down · ${vehicle.gear.maxHorizontalSpeed_ms} m/s across`,
        "",
        best ? `YOUR BEST HERE    ${best.outcome.score}  ·  ${best.outcome.grade}` : "NOT YET FLOWN",
      ].join("\n")
    );
  }

  private drawSite(): void {
    const entry = this.liveAssessment();
    const plan = planFor(this.currentRef());

    // The plan is drawable either way — `planExpedition` falls back to a
    // hull-scaled release height for a pairing with no descent — so an
    // impossible pairing still shows the ground, and the label carries the
    // fact that nobody will ever fly it.
    this.site?.draw(
      this.siteRect(),
      plan.terrain,
      plan.body,
      plan.startDownrange_m,
      plan.startAltitude_m,
      plan.targetX_m
    );

    if (entry.verdict === "impossible") {
      this.siteLabel
        .setText(`${plan.siteName.toUpperCase()}  ·  no descent planned for this pairing`)
        .setColor(FAINT);
      return;
    }
    this.siteLabel
      .setText(`${plan.siteName.toUpperCase()}  ·  ${expeditionIdFor(plan.ref)}`)
      .setColor(DIM);
  }

  private reroll(): void {
    this.seed = mix(this.seed);
    this.status.setText("");
    this.drawSite();
    // The plan's altitudes do not move with the seed, but "your best here"
    // does: a re-rolled site is a different expedition with its own record.
    this.showAssessment();
  }

  /**
   * Certify, then brief.
   *
   * Certification runs before the briefing opens, and the briefing then reads
   * the same cached certificate rather than certifying a second time.
   */
  private certifyAndFly(): void {
    const entry = this.liveAssessment();
    if (entry.verdict === "impossible") {
      this.status.setText(`${entry.headline}. There is no descent to fly.`).setColor(BAD);
      return;
    }

    const ref = this.currentRef();
    if (isCertificationCached(ref)) {
      this.finishCertification(ref);
      return;
    }

    // Certification is a closed-form calculation now — effectively free —
    // but the deferral stays: say what is happening, then do it on the next
    // tick so the message is actually painted before the result lands.
    this.status.setText("CERTIFYING this site…").setColor(DIM);
    this.time.delayedCall(16, () => this.finishCertification(ref));
  }

  private finishCertification(ref: ExpeditionRef): void {
    const solution = certifyExpedition(ref);
    if (!solution.feasible) {
      // The refusal is now cached, so the recommendation moves off this
      // pairing: name where it went rather than leaving the player to try the
      // roster one row at a time.
      this.status
        .setText(
          `NOT CERTIFIED — the numbers do not close: ${solution.failure}. ${this.alternative()}`
        )
        .setColor(BAD);
      return;
    }
    this.scene.start("Brief", { missionId: expeditionIdFor(ref), returnTo: "Outfit" });
  }

  /** What to try after a refusal, in one clause. */
  private alternative(): string {
    const index = unrefusedPairingIndex(this.suitability, (vehicleId) =>
      this.isRefused(vehicleId)
    );
    const next = index === null ? undefined : (this.suitability[index] as VehicleSuitability);
    if (!next) {
      return "Re-roll the site (R) — every spacecraft this world admits has now been refused on this ground.";
    }
    return `Re-roll the site (R), or try ${getVehicle(next.vehicleId).name}, which this site has not refused.`;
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
    for (const key of ["DOWN", "UP", "LEFT", "RIGHT", "ENTER", "SPACE", "R", "ESC"]) {
      keyboard?.off(`keydown-${key}`);
    }
    for (const object of this.owned) object.destroy();
    for (const row of this.rows) row.destroy();
    for (const marker of this.markers) marker.destroy();
    this.site?.destroy();
    this.owned.length = 0;
    this.rows = [];
    this.markers = [];
    this.site = null;
  }
}

/** FNV-1a, same as the authored mission table uses to seed its terrain. */
function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Advance a seed to an unrelated one, so a re-roll is a new place. */
function mix(seed: number): number {
  let h = (seed + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
