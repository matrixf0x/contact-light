/**
 * These tests do double duty: they check the environment model, and they check
 * the catalogue against *independently published* values.
 *
 * Escape velocity is not stored in the catalogue — it is derived from the
 * stored radius and surface gravity. So comparing it to NASA's published
 * escape velocities is a genuine cross-check that the data was entered
 * correctly. A typo in a radius shows up here immediately.
 */
import { BODIES, getBody, bodiesInSystem, hasBody } from "../catalog";
import {
  gravityAt,
  densityAt,
  dragForceAt,
  escapeVelocity,
  surfaceOrbitalVelocity,
  terminalVelocity,
} from "../environment";

describe("catalogue integrity", () => {
  it("has unique ids and plausible values for every body", () => {
    const ids = new Set<string>();
    for (const b of BODIES) {
      expect(ids.has(b.id)).toBe(false);
      ids.add(b.id);
      expect(b.meanRadius_m).toBeGreaterThan(0);
      expect(b.surfaceGravity_ms2).toBeGreaterThan(0);
      expect(b.surfaceTemperature_K).toBeGreaterThan(0);
      expect(b.albedo).toBeGreaterThan(0);
      expect(b.name.length).toBeGreaterThan(0);
      expect(b.source.length).toBeGreaterThan(0);
      expect(b.flightNote.length).toBeGreaterThan(0);
      if (b.atmosphere) {
        expect(b.atmosphere.surfaceDensity_kgm3).toBeGreaterThan(0);
        expect(b.atmosphere.scaleHeight_m).toBeGreaterThan(0);
        expect(b.atmosphere.surfacePressure_Pa).toBeGreaterThan(0);
      }
    }
    expect(BODIES.length).toBeGreaterThanOrEqual(25);
  });

  it("looks bodies up and rejects unknown ids", () => {
    expect(getBody("luna").name).toBe("Luna");
    expect(hasBody("titan")).toBe(true);
    expect(hasBody("tatooine")).toBe(false);
    expect(() => getBody("tatooine")).toThrow(/Unknown body/);
  });

  it("groups bodies by system for campaign chapters", () => {
    const jovian = bodiesInSystem("Jupiter").map((b) => b.id);
    expect(jovian).toEqual(["io", "europa", "ganymede", "callisto"]);
  });
});

describe("escape velocity matches NASA's published figures", () => {
  // Published escape velocities, km/s, from the NASA fact sheets. Derived
  // here from radius and surface gravity — so agreement validates the data.
  const PUBLISHED: ReadonlyArray<readonly [string, number]> = [
    ["luna", 2.38],
    ["earth", 11.19],
    ["mercury", 4.25],
    ["venus", 10.36],
    ["mars", 5.03],
    ["europa", 2.02],
    ["titan", 2.64],
    ["ganymede", 2.74],
    ["callisto", 2.44],
    ["io", 2.56],
    ["ceres", 0.51],
    ["pluto", 1.21],
    ["triton", 1.45],
  ];

  it.each(PUBLISHED)("%s escapes at ~%s km/s", (id, publishedKms) => {
    const derived = escapeVelocity(getBody(id)) / 1000;
    // 2% covers rounding in the published one- and two-decimal figures.
    expect(Math.abs(derived - publishedKms) / publishedKms).toBeLessThan(0.02);
  });

  it("is absurdly low on the small bodies — which is the whole mechanic", () => {
    // Phobos: about 11 m/s. Slower than a thrown baseball. You cannot land
    // hard there, you would simply leave.
    expect(escapeVelocity(getBody("phobos"))).toBeLessThan(12);
    expect(escapeVelocity(getBody("bennu"))).toBeLessThan(0.3);
    expect(escapeVelocity(getBody("churyumov"))).toBeLessThan(1);
  });
});

describe("gravity with altitude", () => {
  it("equals surface gravity at the surface", () => {
    for (const b of BODIES) {
      expect(gravityAt(b, 0)).toBeCloseTo(b.surfaceGravity_ms2, 12);
    }
  });

  it("falls as the inverse square of distance from the centre", () => {
    const luna = getBody("luna");
    // One radius up = half the distance-squared denominator => quarter gravity.
    expect(gravityAt(luna, luna.meanRadius_m)).toBeCloseTo(
      luna.surfaceGravity_ms2 / 4,
      10
    );
  });

  it("matters enormously on small bodies and barely at all on large ones", () => {
    // 1 km up: negligible on Luna, a 16% drop on Phobos.
    const lunaDrop = 1 - gravityAt(getBody("luna"), 1000) / getBody("luna").surfaceGravity_ms2;
    const phobosDrop =
      1 - gravityAt(getBody("phobos"), 1000) / getBody("phobos").surfaceGravity_ms2;
    expect(lunaDrop).toBeLessThan(0.002);
    expect(phobosDrop).toBeGreaterThan(0.15);
  });
});

describe("atmosphere", () => {
  it("is exactly zero on airless bodies, so drag vanishes", () => {
    const luna = getBody("luna");
    expect(densityAt(luna, 0)).toBe(0);
    expect(densityAt(luna, 10_000)).toBe(0);
    expect(dragForceAt(luna, 1000, 500, 1.2, 10)).toBe(0);
    expect(terminalVelocity(luna, 1000, 5000, 1.2, 10)).toBeNull();
  });

  it("falls by 1/e over one scale height", () => {
    const earth = getBody("earth");
    const h = earth.atmosphere!.scaleHeight_m;
    const ratio = densityAt(earth, h) / densityAt(earth, 0);
    expect(ratio).toBeCloseTo(1 / Math.E, 10);
  });

  it("Titan's air is denser than Earth's — the central surprise of the game", () => {
    const titan = getBody("titan");
    const earth = getBody("earth");
    expect(densityAt(titan, 0)).toBeGreaterThan(densityAt(earth, 0) * 4);
    // ...at a seventh of the gravity.
    expect(titan.surfaceGravity_ms2).toBeLessThan(earth.surfaceGravity_ms2 / 7);
  });

  it("Venus is dense enough to sink through rather than fall", () => {
    // 65 kg/m3 is ~5% of water. Terminal velocity for a lander is walking pace.
    const venus = getBody("venus");
    const vt = terminalVelocity(venus, 0, 1000, 1.0, 8)!;
    expect(vt).toBeLessThan(25);
  });

  it("Mars has just enough air to hurt and not enough to help", () => {
    // The real reason Mars EDL is hard: terminal velocity is still supersonic-ish
    // for a blunt body, far too fast to land on.
    const mars = getBody("mars");
    const vt = terminalVelocity(mars, 0, 1000, 1.0, 8)!;
    expect(vt).toBeGreaterThan(150);
  });
});

describe("orbital velocity", () => {
  it("is slower than escape velocity by root two", () => {
    for (const b of BODIES) {
      expect(escapeVelocity(b) / surfaceOrbitalVelocity(b)).toBeCloseTo(
        Math.SQRT2,
        10
      );
    }
  });

  it("warns how easily a horizontal burn orbits a small body", () => {
    // On Enceladus you reach orbital speed at 170 m/s; on Earth, 7.9 km/s.
    expect(surfaceOrbitalVelocity(getBody("enceladus"))).toBeLessThan(200);
    expect(surfaceOrbitalVelocity(getBody("earth"))).toBeGreaterThan(7500);
  });
});

describe("determinism", () => {
  it("environment queries are pure functions", () => {
    const mars = getBody("mars");
    const once = [gravityAt(mars, 5000), densityAt(mars, 5000)];
    for (let i = 0; i < 5; i++) {
      expect([gravityAt(mars, 5000), densityAt(mars, 5000)]).toEqual(once);
    }
  });
});
