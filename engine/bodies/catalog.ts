/**
 * The real solar system.
 *
 * Source: NASA planetary fact sheets (NSSDCA) and the NASA/JPL mission pages
 * for the small bodies. These are public-domain measured values, not tuned
 * game numbers — see REALISM.md. Where a value is modelled rather than
 * measured (thin atmospheres derived from surface pressure and temperature via
 * the ideal gas law) it is marked `modeled` and the UI says so.
 *
 * Atmospheric density for the tenuous cases is computed as ρ = P·M/(R·T), and
 * scale height as H = R_specific·T/g. Those are the standard relations; the
 * inputs are the published pressures and temperatures.
 */
import type { CelestialBody } from "./types";

const NASA = "NASA/NSSDCA planetary fact sheet";
const JPL = "NASA/JPL mission data";

export const BODIES: readonly CelestialBody[] = [
  // ---------------------------------------------------------------- Earth
  {
    id: "luna",
    name: "Luna",
    system: "Earth",
    meanRadius_m: 1_737_400,
    surfaceGravity_ms2: 1.62,
    atmosphere: null,
    surfaceTemperature_K: 250,
    albedo: 0.136,
    rotationPeriod_s: 2_360_592,
    quality: "measured",
    source: NASA,
    flightNote:
      "The reference landing. No air, so nothing slows you but the engine — fuel is the whole game.",
  },
  {
    id: "earth",
    name: "Earth",
    system: "Earth",
    meanRadius_m: 6_371_000,
    surfaceGravity_ms2: 9.807,
    atmosphere: {
      surfaceDensity_kgm3: 1.217,
      scaleHeight_m: 8_500,
      surfacePressure_Pa: 101_325,
      composition: "N2 78%, O2 21%",
      quality: "measured",
    },
    surfaceTemperature_K: 288,
    albedo: 0.434,
    rotationPeriod_s: 86_164,
    quality: "measured",
    source: NASA,
    flightNote: "Hard mode by accident: the highest gravity you will ever land on with air to fight.",
  },

  // -------------------------------------------------------------- Inner
  {
    id: "mercury",
    name: "Mercury",
    system: "Sol",
    meanRadius_m: 2_439_700,
    surfaceGravity_ms2: 3.7,
    atmosphere: null,
    surfaceTemperature_K: 440,
    albedo: 0.142,
    rotationPeriod_s: 5_067_032,
    quality: "measured",
    source: NASA,
    flightNote: "Lunar flying at more than twice the gravity, with no air and a brutal thermal load.",
  },
  {
    id: "venus",
    name: "Venus",
    system: "Sol",
    meanRadius_m: 6_051_800,
    surfaceGravity_ms2: 8.87,
    atmosphere: {
      surfaceDensity_kgm3: 65,
      scaleHeight_m: 15_900,
      surfacePressure_Pa: 9_200_000,
      composition: "CO2 96.5%, N2 3.5%",
      quality: "measured",
    },
    surfaceTemperature_K: 737,
    albedo: 0.689,
    rotationPeriod_s: -20_996_798,
    quality: "measured",
    source: NASA,
    flightNote:
      "You do not fall so much as sink. 65 kg/m3 of hot CO2 — and the heat clock runs from entry.",
  },
  {
    id: "mars",
    name: "Mars",
    system: "Mars",
    meanRadius_m: 3_389_500,
    surfaceGravity_ms2: 3.71,
    atmosphere: {
      surfaceDensity_kgm3: 0.02,
      scaleHeight_m: 11_100,
      surfacePressure_Pa: 610,
      composition: "CO2 95%, N2 2.6%, Ar 1.9%",
      quality: "measured",
    },
    surfaceTemperature_K: 210,
    albedo: 0.17,
    rotationPeriod_s: 88_642,
    quality: "measured",
    source: NASA,
    flightNote:
      "The cruel middle: enough atmosphere to heat you and push you around, not enough to slow you down.",
  },
  {
    id: "phobos",
    name: "Phobos",
    system: "Mars",
    meanRadius_m: 11_267,
    surfaceGravity_ms2: 0.0057,
    atmosphere: null,
    surfaceTemperature_K: 233,
    albedo: 0.071,
    rotationPeriod_s: 27_554,
    quality: "measured",
    source: NASA,
    flightNote: "You do not land, you anchor. Touch too fast and you bounce back off into space.",
  },
  {
    id: "deimos",
    name: "Deimos",
    system: "Mars",
    meanRadius_m: 6_200,
    surfaceGravity_ms2: 0.003,
    atmosphere: null,
    surfaceTemperature_K: 233,
    albedo: 0.068,
    rotationPeriod_s: 109_075,
    quality: "measured",
    source: NASA,
    flightNote: "Even weaker than Phobos. A firm push would put you in orbit around it.",
  },

  // ------------------------------------------------------------- Belt
  {
    id: "ceres",
    name: "Ceres",
    system: "Belt",
    meanRadius_m: 469_700,
    surfaceGravity_ms2: 0.27,
    atmosphere: null,
    surfaceTemperature_K: 168,
    albedo: 0.09,
    rotationPeriod_s: 32_667,
    quality: "measured",
    source: JPL,
    flightNote: "Gentle enough to be forgiving, big enough that gravity still matters.",
  },
  {
    id: "vesta",
    name: "Vesta",
    system: "Belt",
    meanRadius_m: 262_700,
    surfaceGravity_ms2: 0.25,
    atmosphere: null,
    surfaceTemperature_K: 170,
    albedo: 0.42,
    rotationPeriod_s: 19_231,
    quality: "measured",
    source: JPL,
    flightNote: "Bright, battered, and steep — the Rheasilvia scarp is taller than anything on Earth.",
  },

  // ---------------------------------------------------------- Jupiter
  {
    id: "io",
    name: "Io",
    system: "Jupiter",
    meanRadius_m: 1_821_600,
    surfaceGravity_ms2: 1.796,
    atmosphere: null,
    surfaceTemperature_K: 110,
    albedo: 0.63,
    rotationPeriod_s: 152_854,
    quality: "measured",
    source: NASA,
    flightNote: "Lunar gravity plus active volcanism. The plumes move, and they will move you.",
  },
  {
    id: "europa",
    name: "Europa",
    system: "Jupiter",
    meanRadius_m: 1_560_800,
    surfaceGravity_ms2: 1.315,
    atmosphere: null,
    surfaceTemperature_K: 102,
    albedo: 0.67,
    rotationPeriod_s: 306_822,
    quality: "measured",
    source: NASA,
    flightNote: "Smooth, bright, fractured ice — and a radiation dose that runs a clock on the mission.",
  },
  {
    id: "ganymede",
    name: "Ganymede",
    system: "Jupiter",
    meanRadius_m: 2_634_100,
    surfaceGravity_ms2: 1.428,
    atmosphere: null,
    surfaceTemperature_K: 110,
    albedo: 0.43,
    rotationPeriod_s: 618_153,
    quality: "measured",
    source: NASA,
    flightNote: "The largest moon in the solar system, and the only one with its own magnetic field.",
  },
  {
    id: "callisto",
    name: "Callisto",
    system: "Jupiter",
    meanRadius_m: 2_410_300,
    surfaceGravity_ms2: 1.235,
    atmosphere: null,
    surfaceTemperature_K: 134,
    albedo: 0.17,
    rotationPeriod_s: 1_441_931,
    quality: "measured",
    source: NASA,
    flightNote: "The most cratered surface known. Outside the worst of the radiation belts.",
  },

  // ----------------------------------------------------------- Saturn
  {
    id: "mimas",
    name: "Mimas",
    system: "Saturn",
    meanRadius_m: 198_200,
    surfaceGravity_ms2: 0.064,
    atmosphere: null,
    surfaceTemperature_K: 64,
    albedo: 0.96,
    rotationPeriod_s: 81_389,
    quality: "measured",
    source: NASA,
    flightNote: "Herschel crater is a third of the moon's width. Land inside it.",
  },
  {
    id: "enceladus",
    name: "Enceladus",
    system: "Saturn",
    meanRadius_m: 252_100,
    surfaceGravity_ms2: 0.113,
    atmosphere: null,
    surfaceTemperature_K: 75,
    albedo: 1.375,
    rotationPeriod_s: 118_387,
    quality: "measured",
    source: NASA,
    flightNote:
      "Brighter than fresh snow and barely holding on to you. The south-polar geysers push back.",
  },
  {
    id: "titan",
    name: "Titan",
    system: "Saturn",
    meanRadius_m: 2_574_700,
    surfaceGravity_ms2: 1.352,
    atmosphere: {
      surfaceDensity_kgm3: 5.4,
      scaleHeight_m: 21_000,
      surfacePressure_Pa: 146_700,
      composition: "N2 95%, CH4 5%",
      quality: "measured",
    },
    surfaceTemperature_K: 94,
    albedo: 0.22,
    rotationPeriod_s: 1_377_684,
    quality: "measured",
    source: NASA,
    flightNote:
      "Four times Earth's air density at a seventh of the gravity. You can almost glide — and drag becomes the enemy.",
  },
  {
    id: "rhea",
    name: "Rhea",
    system: "Saturn",
    meanRadius_m: 763_800,
    surfaceGravity_ms2: 0.264,
    atmosphere: null,
    surfaceTemperature_K: 76,
    albedo: 0.949,
    rotationPeriod_s: 390_374,
    quality: "measured",
    source: NASA,
    flightNote: "Clean ice, low gravity, wide open plains. A good place to practise precision.",
  },
  {
    id: "iapetus",
    name: "Iapetus",
    system: "Saturn",
    meanRadius_m: 734_500,
    surfaceGravity_ms2: 0.223,
    atmosphere: null,
    surfaceTemperature_K: 110,
    albedo: 0.25,
    rotationPeriod_s: 6_853_378,
    quality: "measured",
    source: NASA,
    flightNote: "One hemisphere black, one white, and a 13 km equatorial ridge to thread.",
  },

  // ----------------------------------------------------------- Uranus
  {
    id: "miranda",
    name: "Miranda",
    system: "Uranus",
    meanRadius_m: 235_800,
    surfaceGravity_ms2: 0.079,
    atmosphere: null,
    surfaceTemperature_K: 60,
    albedo: 0.32,
    rotationPeriod_s: 122_126,
    quality: "measured",
    source: NASA,
    flightNote: "Verona Rupes: a cliff up to 20 km high. The longest fall in the solar system.",
  },
  {
    id: "titania",
    name: "Titania",
    system: "Uranus",
    meanRadius_m: 788_400,
    surfaceGravity_ms2: 0.379,
    atmosphere: null,
    surfaceTemperature_K: 70,
    albedo: 0.35,
    rotationPeriod_s: 752_218,
    quality: "measured",
    source: NASA,
    flightNote: "Largest Uranian moon, scarred by rift canyons. Only ever seen by one flyby.",
  },

  // ---------------------------------------------------------- Outer
  {
    id: "triton",
    name: "Triton",
    system: "Neptune",
    meanRadius_m: 1_353_400,
    surfaceGravity_ms2: 0.779,
    atmosphere: {
      // ρ = P·M/(R·T) with P = 1.4 Pa, N2, T = 38 K; H = R_specific·T/g.
      surfaceDensity_kgm3: 1.24e-4,
      scaleHeight_m: 14_500,
      surfacePressure_Pa: 1.4,
      composition: "N2, trace CH4",
      quality: "modeled",
    },
    surfaceTemperature_K: 38,
    albedo: 0.76,
    rotationPeriod_s: -507_773,
    quality: "measured",
    source: NASA,
    flightNote:
      "The coldest surface measured in the solar system, with nitrogen geysers and a whisper of air.",
  },
  {
    id: "pluto",
    name: "Pluto",
    system: "Kuiper",
    meanRadius_m: 1_188_300,
    surfaceGravity_ms2: 0.62,
    atmosphere: {
      surfaceDensity_kgm3: 7.65e-5,
      scaleHeight_m: 21_000,
      surfacePressure_Pa: 1.0,
      composition: "N2, CH4, CO",
      quality: "modeled",
    },
    surfaceTemperature_K: 44,
    albedo: 0.52,
    rotationPeriod_s: -551_856,
    quality: "measured",
    source: JPL,
    flightNote: "Nitrogen ice plains flat enough to land blind — Sputnik Planitia has no craters at all.",
  },
  {
    id: "charon",
    name: "Charon",
    system: "Kuiper",
    meanRadius_m: 606_000,
    surfaceGravity_ms2: 0.288,
    atmosphere: null,
    surfaceTemperature_K: 53,
    albedo: 0.38,
    rotationPeriod_s: 551_856,
    quality: "measured",
    source: JPL,
    flightNote: "Tidally locked to Pluto, which hangs motionless overhead the whole descent.",
  },
  {
    id: "eris",
    name: "Eris",
    system: "Kuiper",
    meanRadius_m: 1_163_000,
    surfaceGravity_ms2: 0.82,
    atmosphere: null,
    surfaceTemperature_K: 30,
    albedo: 0.96,
    rotationPeriod_s: 93_240,
    quality: "derived",
    source: JPL,
    flightNote: "The object that cost Pluto its planethood. Brighter and colder, and never visited.",
  },

  // ----------------------------------------------------- Small bodies
  {
    id: "eros",
    name: "433 Eros",
    system: "NEO",
    meanRadius_m: 8_420,
    surfaceGravity_ms2: 0.0059,
    atmosphere: null,
    surfaceTemperature_K: 250,
    albedo: 0.25,
    rotationPeriod_s: 18_996,
    quality: "measured",
    source: JPL,
    flightNote: "NEAR Shoemaker landed here without landing gear. So can you.",
  },
  {
    id: "bennu",
    name: "101955 Bennu",
    system: "NEO",
    meanRadius_m: 245,
    surfaceGravity_ms2: 6e-5,
    atmosphere: null,
    surfaceTemperature_K: 260,
    albedo: 0.044,
    rotationPeriod_s: 15_469,
    quality: "measured",
    source: JPL,
    flightNote: "A loose rubble pile so weak that OSIRIS-REx sank into it. Touch, do not land.",
  },
  {
    id: "churyumov",
    name: "67P/Churyumov-Gerasimenko",
    system: "Comet",
    meanRadius_m: 1_650,
    surfaceGravity_ms2: 1e-4,
    atmosphere: null,
    surfaceTemperature_K: 180,
    albedo: 0.06,
    rotationPeriod_s: 44_600,
    quality: "measured",
    source: JPL,
    flightNote:
      "Darker than charcoal, shaped like a duck, and Philae bounced twice before it stopped. Harpoons only.",
  },
] as const;

/** Index for O(1) lookup by the stable id used in saves and replays. */
const BY_ID: ReadonlyMap<string, CelestialBody> = new Map(
  BODIES.map((b) => [b.id, b])
);

export function getBody(id: string): CelestialBody {
  const body = BY_ID.get(id);
  if (!body) {
    throw new Error(
      `Unknown body "${id}". Known ids: ${BODIES.map((b) => b.id).join(", ")}`
    );
  }
  return body;
}

export function hasBody(id: string): boolean {
  return BY_ID.has(id);
}

/** Bodies grouped by parent system, for campaign chapter construction. */
export function bodiesInSystem(system: string): readonly CelestialBody[] {
  return BODIES.filter((b) => b.system === system);
}
