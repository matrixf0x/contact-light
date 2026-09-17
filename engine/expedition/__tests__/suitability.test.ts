/**
 * Suitability verdicts.
 *
 * Several of these assertions are statements about real hardware that happen
 * to be checkable: an Apollo LM cannot hold itself up on Mars, a Falcon 9
 * first stage cannot hover on Earth, and Titan's air alone would land a
 * Surveyor. If any of them stops being true, either the catalogue data changed
 * or the arithmetic did, and both are worth a failing test.
 */
import { BODIES } from "../../bodies/catalog";
import { getBody } from "../../bodies/catalog";
import { VEHICLES, getVehicle, resolveThrottle } from "../../sim/vehicles";
import {
  assessSuitability,
  canHoldThrottle,
  hoverThrottle,
  minimumThrottle,
  throttleLockout,
} from "../suitability";

const apollo = getVehicle("apollo-lm");
const surveyor = getVehicle("surveyor");
const vikram = getVehicle("vikram");
const phoenix = getVehicle("phoenix");
const falcon = getVehicle("falcon9-booster");

describe("minimumThrottle", () => {
  it("takes the lowest band, not the first", () => {
    // The LM descent engine has two bands, 10-60% and 92.5-100%.
    expect(minimumThrottle(apollo)).toBeCloseTo(0.1, 9);
    expect(minimumThrottle(falcon)).toBeCloseTo(0.4, 9);
  });
});

describe("canHoldThrottle", () => {
  it("refuses a setting inside the LM's restriction band", () => {
    // 10-60 % and 92.5-100 %. Seventy per cent is above every floor in the
    // roster and is still not a setting this engine will hold.
    expect(canHoldThrottle(apollo, 0.55)).toBe(true);
    expect(canHoldThrottle(apollo, 0.7)).toBe(false);
    expect(canHoldThrottle(apollo, 0.95)).toBe(true);
    expect(canHoldThrottle(apollo, 0.05)).toBe(false);
  });

  it("agrees with what the simulation would actually deliver", () => {
    for (const vehicle of VEHICLES) {
      for (const request of [0.05, 0.12, 0.3, 0.45, 0.6, 0.61, 0.75, 0.93, 1]) {
        expect(canHoldThrottle(vehicle, request)).toBe(
          resolveThrottle(vehicle, request) === request
        );
      }
    }
  });
});

describe("throttleLockout", () => {
  it("names both edges of the forbidden region", () => {
    expect(throttleLockout(apollo, 0.7)).toEqual({ below: 0.6, above: 0.925 });
  });

  it("is null for a holdable setting and for one merely under the floor", () => {
    expect(throttleLockout(apollo, 0.5)).toBeNull();
    // Under every band: that is a floor, not a lockout, and the note for it
    // has to say "will not go below" rather than "is locked out between".
    expect(throttleLockout(falcon, 0.2)).toBeNull();
  });
});

describe("hoverThrottle", () => {
  it("falls as the tank empties", () => {
    const luna = getBody("luna");
    const wet = hoverThrottle(luna, apollo, apollo.dryMass_kg + apollo.propellantMass_kg);
    const dry = hoverThrottle(luna, apollo, apollo.dryMass_kg);
    expect(dry).toBeLessThan(wet);
  });
});

describe("the disqualifiers", () => {
  it("refuses an Apollo LM on Mars: it cannot hold itself up", () => {
    const verdict = assessSuitability(getBody("mars"), apollo);
    expect(verdict.verdict).toBe("impossible");
    expect(verdict.headline).toMatch(/cannot hold itself up/);
    expect(verdict.challenge).toBe(1);
  });

  it("refuses Earth for the whole roster: entry is out of scope", () => {
    const earth = getBody("earth");
    for (const vehicle of [apollo, surveyor, vikram, phoenix, falcon]) {
      expect(assessSuitability(earth, vehicle).verdict).toBe("impossible");
    }
    // The Falcon is the only one with the thrust, so its rejection has to be
    // the regime one rather than the thrust one.
    expect(assessSuitability(earth, falcon).headline).toMatch(/entry, not a landing/);
  });

  it("refuses Phobos for everything: escape velocity is 11 m/s", () => {
    const survey = assessSuitability(getBody("phobos"), vikram);
    expect(survey.verdict).toBe("impossible");
    expect(survey.headline).toMatch(/anchoring problem/);
  });

  it("names the missing propellant rather than only the verdict", () => {
    // Somewhere in the catalogue a pairing brakes but cannot afford to. Find
    // one and check the reason is quantified, since the atlas prints it.
    const bodies = ["venus", "mercury", "mars", "io", "luna"].map(getBody);
    const rejected = bodies
      .flatMap((body) => [apollo, surveyor, vikram, phoenix, falcon].map((v) => assessSuitability(body, v)))
      .filter((s) => s.verdict === "impossible" && /delta-v/.test(s.headline));
    for (const entry of rejected) {
      expect(entry.headline).toMatch(/\d+ m\/s of delta-v and carries \d+/);
    }
  });
});

describe("the hazards", () => {
  it("flags a vehicle whose idle thrust already lifts it", () => {
    // A Falcon 9 stage on Earth needs 39% throttle to hover and its single
    // Merlin will not go below 40%. That is the hoverslam, and it is real.
    const verdict = assessSuitability(getBody("earth"), falcon);
    expect(verdict.canHover).toBe(false);
    expect(verdict.hoverThrottle).toBeLessThan(verdict.minThrottle);
  });

  it("calls a non-hovering pairing hazardous and says to tap the throttle", () => {
    const verdict = assessSuitability(getBody("enceladus"), vikram);
    expect(verdict.canHover).toBe(false);
    expect(verdict.verdict).toBe("hazardous");
    expect(verdict.notes.join(" ")).toMatch(/tap the throttle/);
  });

  it("refuses the hover an Apollo LM cannot hold on Io", () => {
    // Io is 1.796 m/s², so holding station at ignition mass takes 60.2 % — two
    // tenths of a per cent above the top of the LM's lower band, and therefore
    // not a setting the engine will hold at all. Comparing against the 10 %
    // floor alone called this pairing comfortable.
    const verdict = assessSuitability(getBody("io"), apollo);
    expect(verdict.hoverThrottle).toBeGreaterThan(minimumThrottle(apollo));
    expect(verdict.canHover).toBe(false);
    expect(verdict.verdict).toBe("hazardous");
    expect(verdict.notes.join(" ")).toMatch(/locked out between 60% and 93%/);
  });

  it("never claims a hover the simulation would snap away from", () => {
    // The atlas's hover claim and the engine's own band snapping have to be
    // the same statement: `resolveThrottle` is what the flight actually does.
    for (const body of BODIES) {
      for (const vehicle of VEHICLES) {
        const verdict = assessSuitability(body, vehicle);
        const delivered = resolveThrottle(vehicle, verdict.hoverThrottle);
        expect(verdict.canHover).toBe(delivered === verdict.hoverThrottle);
      }
    }
  });

  it("warns when a vehicle can hover full but not empty", () => {
    // Surveyor needs 26% throttle to hover full on Europa and 21% empty,
    // against a 30% floor — so the last seconds of the descent push it back
    // up. This is the nastiest of the throttle surprises because nothing is
    // wrong until the tank is nearly gone.
    const verdict = assessSuitability(getBody("europa"), surveyor);
    expect(verdict.canHover).toBe(true);
    expect(verdict.notes.join(" ")).toMatch(/hover full and not empty/);
    expect(verdict.hoverThrottle).toBeGreaterThanOrEqual(verdict.minThrottle);
  });

  it("says when the air has nearly done the braking for you", () => {
    // A Surveyor falls at 6.1 m/s through Titan's cold nitrogen, against gear
    // rated for 4.3. Almost all of the braking is free.
    const verdict = assessSuitability(getBody("titan"), surveyor);
    const terminal = verdict.terminalVelocity_ms;
    expect(verdict.verdict).not.toBe("impossible");
    expect(terminal).not.toBeNull();
    expect(terminal as number).toBeLessThan(surveyor.gear.maxVerticalSpeed_ms * 3);
    expect(verdict.notes.join(" ")).toMatch(/air gets you most of the way/);
  });

  it("says when there is air but not enough of it to help", () => {
    // Six millibars on Mars: enough to shove a lander around, nowhere near
    // enough to slow it down. Terminal velocity is still well over 100 m/s.
    const verdict = assessSuitability(getBody("mars"), phoenix);
    expect(verdict.notes.join(" ")).toMatch(/nowhere near enough to slow you down/);
    expect(verdict.terminalVelocity_ms as number).toBeGreaterThan(
      phoenix.gear.maxVerticalSpeed_ms * 10
    );
  });

  it("says when thick air will fight every correction", () => {
    const verdict = assessSuitability(getBody("titan"), vikram);
    expect(verdict.notes.join(" ")).toMatch(/fights every correction/);
  });

  it("reports no terminal velocity at all on an airless body", () => {
    expect(assessSuitability(getBody("luna"), surveyor).terminalVelocity_ms).toBeNull();
  });

  it("says there is no thermal model on a 737 K surface", () => {
    const verdict = assessSuitability(getBody("venus"), falcon);
    expect(verdict.notes.join(" ")).toMatch(/no thermal model/);
  });

  it("admits when the body's own numbers are derived rather than measured", () => {
    // Eris has never been visited: its gravity comes from an occultation
    // radius and a mass from Dysnomia's orbit, and the atlas must say so.
    const eris = getBody("eris");
    expect(eris.quality).toBe("derived");
    const verdict = assessSuitability(eris, apollo);
    expect(verdict.verdict).not.toBe("impossible");
    expect(verdict.notes.join(" ")).toMatch(/carry real uncertainty/);
  });
});

describe("the challenge index", () => {
  it("stays inside 0 and 1 for every pairing in the catalogue", () => {
    for (const bodyId of ["luna", "mars", "venus", "titan", "enceladus", "pluto", "bennu"]) {
      for (const vehicle of [apollo, surveyor, vikram, phoenix, falcon]) {
        const challenge = assessSuitability(getBody(bodyId), vehicle).challenge;
        expect(challenge).toBeGreaterThanOrEqual(0);
        expect(challenge).toBeLessThanOrEqual(1);
      }
    }
  });

  it("ranks a tight-margin descent above a comfortable one", () => {
    const comfortable = assessSuitability(getBody("callisto"), surveyor);
    const tight = assessSuitability(getBody("venus"), falcon);
    expect(tight.challenge).toBeGreaterThan(comfortable.challenge);
  });

  it("is deterministic", () => {
    const first = assessSuitability(getBody("io"), surveyor);
    const second = assessSuitability(getBody("io"), surveyor);
    expect(second).toEqual(first);
  });
});
