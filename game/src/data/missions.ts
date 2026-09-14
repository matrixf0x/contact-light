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
import { generateProfile, findFlattestPad, type TerrainProfile } from "@engine/terrain/profile";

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
    relief_m: 260,
    roughness: 0.58,
    startAltitude_m: 380,
    startVelocityX_ms: 9,
    startVelocityY_ms: -14,
    brief:
      "The lunar south pole. The sun sits on the horizon and the crater rim throws shadows for kilometres. Vikram's gear will not forgive more than 2 m/s.",
  },
  {
    id: "mars-jezero",
    name: "Thin Comfort",
    site: "Jezero delta",
    bodyId: "mars",
    vehicleId: "apollo-lm",
    relief_m: 180,
    roughness: 0.5,
    startAltitude_m: 420,
    startVelocityX_ms: -11,
    startVelocityY_ms: -20,
    brief:
      "Six millibars of carbon dioxide: enough atmosphere to shove you around, nowhere near enough to slow you down. Twice Luna's gravity.",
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
  // Put the pad on the flattest ground in the middle of the map, and start the
  // lander off to one side so there is always a translation to fly.
  const pad = findFlattestPad(
    terrain,
    vehicle.gear.span_m * 3,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.35,
    SAMPLE_COUNT * SAMPLE_SPACING_M * 0.65
  );

  return {
    id: spec.id,
    name: spec.name,
    site: spec.site,
    body: getBody(spec.bodyId),
    vehicle,
    terrain,
    startAltitude_m: spec.startAltitude_m,
    startVelocityX_ms: spec.startVelocityX_ms,
    startVelocityY_ms: spec.startVelocityY_ms,
    startDownrange_m: pad.centerX_m - 160,
    targetX_m: pad.centerX_m,
    brief: spec.brief,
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

export function getMission(id: string): Mission {
  const mission = MISSIONS.find((m) => m.id === id);
  if (!mission) throw new Error(`Unknown mission "${id}"`);
  return mission;
}
