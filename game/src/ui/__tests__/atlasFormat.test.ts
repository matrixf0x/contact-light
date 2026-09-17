/**
 * Atlas formatting.
 *
 * These are the strings a player reads instead of the numbers, so a rounding
 * bug here is a lie about a real world. The countdown case is the one that
 * bites: a width that changes with the value makes the whole row jitter every
 * time it ticks.
 */
import { getBody } from "@engine/bodies/catalog";
import { assessSuitability } from "@engine/expedition";
import { getVehicle } from "@engine/sim/vehicles";
import {
  airLine,
  challengeBar,
  countdown,
  deltaVLine,
  escapeLine,
  gravityLine,
  hoverLine,
  metres,
  percent,
  rosterColor,
  rosterLine,
  speed,
  temperatureLine,
  verdictColor,
  verdictLabel,
} from "../atlasFormat";
import { BAD, GOOD, WARN } from "../theme";

describe("verdicts", () => {
  it("names all three states", () => {
    expect(verdictLabel("viable")).toBe("VIABLE");
    expect(verdictLabel("hazardous")).toBe("HAZARDOUS");
    expect(verdictLabel("impossible")).toBe("NOT FLYABLE");
  });

  it("colours them green, amber, red", () => {
    expect(verdictColor("viable")).toBe(GOOD);
    expect(verdictColor("hazardous")).toBe(WARN);
    expect(verdictColor("impossible")).toBe(BAD);
  });
});

describe("challengeBar", () => {
  it("is always ten cells wide", () => {
    for (const challenge of [0, 0.01, 0.43, 0.5, 0.99, 1]) {
      expect(challengeBar(challenge)).toHaveLength(10);
    }
  });

  it("fills in proportion", () => {
    expect(challengeBar(0)).toBe("□□□□□□□□□□");
    expect(challengeBar(0.5)).toBe("■■■■■□□□□□");
    expect(challengeBar(1)).toBe("■■■■■■■■■■");
  });

  it("clamps a value outside the range instead of overflowing the row", () => {
    expect(challengeBar(-1)).toHaveLength(10);
    expect(challengeBar(4)).toBe("■■■■■■■■■■");
  });

  it("uses no emoji", () => {
    // Standing fleet rule: emoji as UI glyphs render differently on every
    // platform and read as slop. Geometric shapes are in the font.
    expect(challengeBar(0.6)).toMatch(/^[■□]+$/u);
  });
});

describe("metres", () => {
  it("stays in metres below a kilometre", () => {
    expect(metres(340)).toBe("340 m");
    expect(metres(12.34)).toBe("12.3 m");
  });

  it("switches to kilometres above one", () => {
    expect(metres(3014)).toBe("3.01 km");
  });

  it("does not print an infinite altitude", () => {
    expect(metres(Infinity)).toBe("—");
  });
});

describe("speed", () => {
  it("keeps two decimals under a metre per second", () => {
    // On Bennu escape velocity is 0.17 m/s; one decimal would print "0.2".
    expect(speed(0.17)).toBe("0.17 m/s");
  });

  it("keeps one above it", () => {
    expect(speed(33.4)).toBe("33.4 m/s");
  });
});

describe("deltaVLine", () => {
  it("shows the requirement against the tank", () => {
    expect(deltaVLine(204, 365)).toBe("204 of 365 m/s");
  });

  it("shows a dash for an impossible requirement, keeping the budget", () => {
    expect(deltaVLine(Infinity, 2389)).toBe("— of 2389 m/s");
  });
});

describe("body lines", () => {
  it("gives a micro-gravity body enough digits to be a number at all", () => {
    expect(gravityLine(getBody("bennu"))).toBe("0.00006 m/s²");
    expect(gravityLine(getBody("luna"))).toBe("1.62 m/s²");
    expect(gravityLine(getBody("enceladus"))).toBe("0.113 m/s²");
  });

  it("says plainly when there is no air", () => {
    expect(airLine(getBody("luna"))).toBe("no atmosphere");
    expect(airLine(getBody("titan"))).toMatch(/kg\/m³ N2/);
  });

  it("gives escape velocity in the unit that makes it readable", () => {
    expect(escapeLine(getBody("bennu"))).toMatch(/m\/s$/);
    expect(escapeLine(getBody("luna"))).toMatch(/km\/s$/);
  });

  it("converts temperature to something a player can feel", () => {
    expect(temperatureLine(getBody("venus"))).toBe("737 K (464 °C)");
  });
});

describe("rosterLine", () => {
  const suitability = (bodyId: string): ReturnType<typeof assessSuitability>[] =>
    ["surveyor", "apollo-lm", "phoenix", "vikram", "falcon9-booster"].map((id) =>
      assessSuitability(getBody(bodyId), getVehicle(id))
    );

  it("says nothing can land on a body nothing can land on", () => {
    const earth = suitability("earth");
    expect(rosterLine(earth)).toBe("no vehicle can land here");
    expect(rosterColor(earth)).toBe(BAD);
  });

  it("distinguishes 'can land' from 'can land comfortably'", () => {
    const enceladus = suitability("enceladus");
    // Nothing can hover on Enceladus, so every pairing is hazardous at best.
    expect(rosterLine(enceladus)).toMatch(/none comfortably/);
    expect(rosterColor(enceladus)).toBe(WARN);
  });

  it("counts the comfortable pairings where there are some", () => {
    expect(rosterLine(suitability("luna"))).toMatch(/\d of 5 can land, \d comfortably/);
  });
});

describe("hoverLine", () => {
  const assess = (bodyId: string, vehicleId: string) =>
    assessSuitability(getBody(bodyId), getVehicle(vehicleId));

  it("compares the hover against the floor when the floor is what binds", () => {
    // A Falcon 9 stage needs 6% throttle to hover on Luna and its Merlin stops
    // at 40%.
    expect(hoverLine(assess("luna", "falcon9-booster"))).toMatch(/under 40% floor$/);
  });

  it("names the locked band when that is what binds", () => {
    // An Apollo LM needs 60% on Io, which is above the 10% floor and inside
    // the restriction band — so "of 10% floor" would read as comfortable.
    expect(hoverLine(assess("io", "apollo-lm"))).toBe("hover 60% inside a locked band");
  });

  it("states the margin over the floor when the vehicle can hold station", () => {
    expect(hoverLine(assess("luna", "apollo-lm"))).toMatch(/^hover \d+% of 10% floor$/);
  });
});

describe("countdown", () => {
  it("is zero-padded so the row does not jitter", () => {
    expect(countdown(3_600_000)).toBe("01:00:00");
    expect(countdown(61_000)).toBe("00:01:01");
    expect(countdown(0)).toBe("00:00:00");
  });

  it("keeps a full day readable", () => {
    expect(countdown(86_399_000)).toBe("23:59:59");
  });

  it("never goes negative", () => {
    expect(countdown(-5000)).toBe("00:00:00");
  });
});

describe("percent", () => {
  it("adds decimals where a throttle figure would otherwise read as zero", () => {
    // A Falcon 9 stage needs 0.45% throttle to hover on Enceladus. "0%" would
    // hide the entire point.
    expect(percent(0.0045)).toBe("0.45%");
    expect(percent(0.4)).toBe("40%");
  });
});
