/**
 * The missions you can fly.
 *
 * Each one pairs a real body with a real vehicle and a real place name. The
 * terrain is generated for now and says so; the DEM import replaces the
 * elevation arrays without touching anything else.
 */
import { getBody } from "@engine/bodies/catalog";
import type { CelestialBody } from "@engine/bodies/types";
import { getVehicle, type Vehicle } from "@engine/sim/vehicles";
import {
  elevationAt,
  findFlattestPad,
  generateProfile,
  type TerrainProfile,
} from "@engine/terrain/profile";
// Runtime dependency in one direction only: expeditions and contingencies
// import the `Mission` type from here, which erases, so there is no import
// cycle at load time.
import { expeditionMission, isKnownExpeditionId } from "./expeditions";
import { contingencyMission, isKnownContingencyId } from "./contingencies";

/** One stop on a multi-hop survey, in flight order. */
export interface SurveyWaypoint {
  readonly name: string;
  readonly targetX_m: number;
}

export interface Mission {
  readonly id: string;
  readonly name: string;
  readonly site: string;
  readonly body: CelestialBody;
  readonly vehicle: Vehicle;
  readonly terrain: TerrainProfile;
  readonly startAltitude_m: number;
  readonly startVelocityX_ms: number;
  readonly startVelocityY_ms: number;
  readonly startDownrange_m: number;
  readonly targetX_m: number;
  readonly brief: string;
  /**
   * Non-propellant payload riding down, kg. Undefined for every authored
   * mission and every expedition nobody loaded cargo onto — `vehicle` already
   * carries the mass (`withCargo`), this is only here so a screen can say so
   * explicitly instead of it hiding inside "all-up mass".
   */
  readonly cargoMass_kg?: number;
  /**
   * The full route of a multi-hop survey, `targetX_m` included as element 0 —
   * so every existing reader of `targetX_m` (the briefing map, the replay
   * stage, the debrief) keeps drawing the first pad without having to know
   * survey missions exist at all. Undefined for a plain `land` mission.
   * `FlightScene`/`flightConfigFor` pass elements 1.. on to the sim as
   * `FlightConfig.surveyWaypoints_m`.
   */
  readonly surveyWaypoints?: readonly SurveyWaypoint[];
}

interface MissionSpec {
  readonly id: string;
  readonly name: string;
  readonly site: string;
  readonly bodyId: string;
  readonly vehicleId: string;
  readonly relief_m: number;
  readonly roughness: number;
  readonly startAltitude_m: number;
  readonly startVelocityX_ms: number;
  readonly startVelocityY_ms: number;
  readonly brief: string;
  /**
   * Extra pads for a multi-hop survey, named and positioned as a fraction of
   * the generated terrain's width (0-1), searched independently of the main
   * pad so the two can never land on the same stretch of ground. Omitted for
   * every ordinary mission.
   */
  readonly surveyHops?: readonly { readonly name: string; readonly windowFraction: number }[];
  /** Name of the first station, when `surveyHops` turns this into a survey. */
  readonly firstHopName?: string;
  /**
   * Where along the generated terrain to search for the main pad, as
   * [from, to] fractions of total width. Defaults to the middle third, which
   * is right for every single-pad mission; a survey moves its first pad
   * earlier so there is room downrange for the rest of the hops.
   */
  readonly padWindowFraction?: readonly [number, number];
}

const SPECS: readonly MissionSpec[] = [
  {
    id: "luna-tranquillitatis",
    name: "Contact Light",
    site: "Mare Tranquillitatis",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    relief_m: 40,
    roughness: 0.42,
    startAltitude_m: 320,
    startVelocityX_ms: -6,
    startVelocityY_ms: -12,
    brief:
      "No air, so nothing slows you but the engine. The descent stage throttles between 10 and 60 percent, or runs flat out — there is nothing in between.",
  },
  {
    id: "luna-shackleton",
    name: "Long Shadows",
    site: "Shackleton crater rim",
    bodyId: "luna",
    vehicleId: "vikram",
    relief_m: 150,
    roughness: 0.58,
    startAltitude_m: 340,
    startVelocityX_ms: 6,
    startVelocityY_ms: -7,
    brief:
      "The lunar south pole. Vikram weighs 2.8 kN here and pushes 3.2 — barely more than its own weight, so it brakes at a fifth of a metre per second squared. Arrive slowly or do not arrive.",
  },
  {
    id: "mars-jezero",
    name: "Thin Comfort",
    site: "Jezero delta",
    bodyId: "mars",
    vehicleId: "phoenix",
    relief_m: 180,
    roughness: 0.5,
    startAltitude_m: 420,
    startVelocityX_ms: -11,
    startVelocityY_ms: -20,
    brief:
      "Six millibars of carbon dioxide: enough atmosphere to shove you around, nowhere near enough to slow you down. Phoenix flies this because nothing bigger can — an Apollo LM's engine cannot lift an Apollo LM at 3.72 m/s².",
  },
  {
    id: "titan-shore",
    name: "Thick Air",
    site: "Ligeia Mare shoreline",
    bodyId: "titan",
    vehicleId: "vikram",
    relief_m: 90,
    roughness: 0.35,
    startAltitude_m: 400,
    startVelocityX_ms: 5,
    startVelocityY_ms: -9,
    brief:
      "Four times Earth's air density at a seventh of the gravity. Drag does most of the braking for you — and then fights every correction you make.",
  },
  {
    id: "europa-fractures",
    name: "Clock Running",
    site: "Conamara Chaos",
    bodyId: "europa",
    vehicleId: "vikram",
    relief_m: 120,
    roughness: 0.62,
    startAltitude_m: 300,
    startVelocityX_ms: -7,
    startVelocityY_ms: -11,
    brief:
      "Bright, fractured water ice under Jupiter's radiation belts. The surface is smooth; the dose is not. Get down and get down quickly.",
  },
  {
    id: "enceladus-tiger",
    name: "Barely Holding",
    site: "South polar terrain",
    bodyId: "enceladus",
    vehicleId: "vikram",
    relief_m: 70,
    roughness: 0.55,
    startAltitude_m: 260,
    startVelocityX_ms: 3,
    startVelocityY_ms: -6,
    brief:
      "Gravity of 0.113 m/s². Your engine cannot throttle low enough to hover here — minimum thrust already lifts you. Tap it, do not hold it.",
  },
  {
    id: "luna-survey-highlands",
    name: "Three Stops",
    site: "Fra Mauro traverse",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    relief_m: 35,
    roughness: 0.38,
    startAltitude_m: 260,
    startVelocityX_ms: -5,
    startVelocityY_ms: -10,
    padWindowFraction: [0.1, 0.2],
    firstHopName: "Station 1",
    surveyHops: [
      { name: "Station 2", windowFraction: 0.48 },
      { name: "Station 3", windowFraction: 0.86 },
    ],
    brief:
      "Survey run, one tank for all three stops. Land clean at each station and lift off on whatever is left in the descent stage — there is no refuelling between them, so a heavy burn at Station 1 is paid for at Station 3.",
  },
  {
    id: "luna-procellarum",
    name: "Proving Ground",
    site: "Oceanus Procellarum",
    bodyId: "luna",
    vehicleId: "surveyor",
    relief_m: 45,
    roughness: 0.4,
    startAltitude_m: 280,
    startVelocityX_ms: 4,
    startVelocityY_ms: -9,
    brief:
      "The first American machine to land intact on another world, six years before Apollo. Seventy kilograms of propellant is the entire margin — there is no reserve tank and nothing held back for a second attempt.",
  },
  {
    id: "ceres-occator",
    name: "Bright Floor",
    site: "Occator Crater",
    bodyId: "ceres",
    vehicleId: "surveyor",
    relief_m: 55,
    roughness: 0.38,
    startAltitude_m: 280,
    startVelocityX_ms: 6,
    startVelocityY_ms: -7,
    brief:
      "The same seventy kilograms of propellant that left no reserve on the Moon, now at a sixth of the Moon's gravity — 0.27 against 1.62 metres per second squared. Surveyor was built with nothing held back for a second attempt; here, for once, there is room to spare.",
  },
  {
    id: "mercury-caloris",
    name: "Same Number",
    site: "Caloris Basin",
    bodyId: "mercury",
    vehicleId: "phoenix",
    relief_m: 110,
    roughness: 0.48,
    startAltitude_m: 380,
    startVelocityX_ms: -7,
    startVelocityY_ms: -11,
    brief:
      "Phoenix was sized to just barely hold itself up against Mars's 3.72 metres per second squared. Mercury's is 3.7 — almost the same number. What's different is that nothing here has ever had an atmosphere to fight you down, and the ground reads 440 kelvin.",
  },
  {
    id: "pluto-sputnik",
    name: "Blind Flat",
    site: "Sputnik Planitia",
    bodyId: "pluto",
    vehicleId: "vikram",
    relief_m: 18,
    roughness: 0.2,
    startAltitude_m: 240,
    startVelocityX_ms: 4,
    startVelocityY_ms: -5,
    brief:
      "Nitrogen ice, flat enough that New Horizons found no craters on it at all. Vikram's gear is the least forgiving in the roster — 2 metres a second, 12 degrees of tilt — and for once the ground gives you no landmark to help find the one patch that qualifies.",
  },
];

const SAMPLE_COUNT = 900;
const SAMPLE_SPACING_M = 6;

function build(spec: MissionSpec): Mission {
  const terrain = generateProfile({
    id: `${spec.id}-terrain`,
    name: spec.site,
    bodyId: spec.bodyId,
    seed: hashString(spec.id),
    sampleCount: SAMPLE_COUNT,
    sampleSpacing_m: SAMPLE_SPACING_M,
    relief_m: spec.relief_m,
    roughness: spec.roughness,
  });

  const vehicle = getVehicle(spec.vehicleId);
  const width_m = SAMPLE_COUNT * SAMPLE_SPACING_M;
  const [windowFrom, windowTo] = spec.padWindowFraction ?? [0.35, 0.65];
  // Put the pad on the flattest ground in its search window, and start the
  // lander off to one side so there is always a translation to fly.
  const pad = findFlattestPad(
    terrain,
    vehicle.gear.span_m * 3,
    width_m * windowFrom,
    width_m * windowTo
  );

  // Each extra hop of a survey gets the same flattest-ground treatment, in
  // its own search window downrange of the pads before it — so three hops
  // can never collide on the same stretch of terrain.
  const surveyWaypoints: SurveyWaypoint[] | undefined = spec.surveyHops?.map((hop) => ({
    name: hop.name,
    targetX_m: findFlattestPad(
      terrain,
      vehicle.gear.span_m * 3,
      width_m * (hop.windowFraction - 0.08),
      width_m * (hop.windowFraction + 0.08)
    ).centerX_m,
  }));

  const startX = pad.centerX_m - 160;
  // `startAltitude_m` in a spec means "above the landing site", which is the
  // only reading a pilot cares about. The simulation measures clearance above
  // whatever ground is directly beneath, so when the start point sits in a
  // valley below the pad the difference has to be added back — otherwise the
  // lander is handed a descent that ends below the target and flies into the
  // rising slope. The solver caught exactly that on the Shackleton rim.
  const startClearance_m = Math.max(
    60,
    spec.startAltitude_m + elevationAt(terrain, pad.centerX_m) - elevationAt(terrain, startX)
  );

  return {
    id: spec.id,
    name: spec.name,
    site: spec.site,
    body: getBody(spec.bodyId),
    vehicle,
    terrain,
    startAltitude_m: startClearance_m,
    startVelocityX_ms: spec.startVelocityX_ms,
    startVelocityY_ms: spec.startVelocityY_ms,
    startDownrange_m: startX,
    targetX_m: pad.centerX_m,
    brief: spec.brief,
    ...(surveyWaypoints
      ? {
          surveyWaypoints: [
            { name: spec.firstHopName ?? "Station 1", targetX_m: pad.centerX_m },
            ...surveyWaypoints,
          ],
        }
      : {}),
  };
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const MISSIONS: readonly Mission[] = SPECS.map(build);

/**
 * A mission by id — authored, derived, or a contingency.
 *
 * The six above are authored. An expedition (`xp:…`) is a descent derived from
 * the body catalogue and identified entirely by its id, so it resolves without
 * anything having been stored. A contingency (`cg:…`) is an authored anomaly
 * case from `engine/contingency/`, planned the same way. All three are
 * `Mission`, which is why the briefing, the flight, the result and the debrief
 * needed no changes to fly any of them.
 */
export function getMission(id: string): Mission {
  const mission =
    MISSIONS.find((m) => m.id === id) ?? expeditionMission(id) ?? contingencyMission(id);
  if (!mission) throw new Error(`Unknown mission "${id}"`);
  return mission;
}

/**
 * Whether this build still has a mission.
 *
 * `getMission` throws, which is right for a scene that was handed an id by
 * another scene: that is a programming error. It is not right for a stored
 * flight record, whose id was written by whatever build the player had last
 * week. The flight log asks this before it trusts one.
 */
export function hasMission(id: string): boolean {
  return (
    MISSIONS.some((m) => m.id === id) ||
    isKnownExpeditionId(id) ||
    isKnownContingencyId(id)
  );
}
