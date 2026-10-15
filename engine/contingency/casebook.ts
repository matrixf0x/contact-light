/**
 * The casebook — eight descents drawn from real anomalies.
 *
 * Every case here happened. The fault channel, the altitude it came in at and
 * the vehicle are chosen to reproduce the *flying problem* the crew or the
 * flight software actually faced, not to reproduce the accident: the point is
 * that the pilot gets the decision the real one got, with the same physics and
 * the same propellant.
 *
 * Where the roster has no equivalent of the real spacecraft the closest one is
 * flown instead and the precedent says so. Inventing a vehicle to match a
 * mission would break the standing rule that every ship in this game flew.
 *
 * Nothing in here is a difficulty knob. The tank fraction, the trigger
 * altitude and the duration are all statements about the incident, and the
 * board shows the fault-free par beside each one so a case that turns out to
 * be unlandable is visible as such rather than mysterious.
 */
import { getVehicle, type Vehicle } from "../sim/vehicles";
import { isCommandFault } from "./faults";
import type { ContingencyCase } from "./types";

export const CASES: readonly ContingencyCase[] = [
  {
    id: "tranquillity-1202",
    name: "Twelve Oh Two",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    seed: 0x11071969,
    site: "Mare Tranquillitatis",
    relief_m: 45,
    roughness: 0.44,
    startAltitude_m: 320,
    startVelocityX_ms: -6,
    startVelocityY_ms: -12,
    propellantFraction: 1,
    faults: [
      {
        id: "alarm-1202",
        kind: "program-alarm",
        label: "PROG 1202",
        detail:
          "Guidance computer executive overflow. The computer is restarting tasks and keeping the descent — nothing is actually failing.",
        severity: "caution",
        trigger: { kind: "altitude", below_m: 260 },
        clearsAfter_s: 9,
      },
      {
        id: "radar-dropout",
        kind: "altimeter-stale",
        label: "RADAR DATA",
        detail:
          "Landing radar has stopped updating. The altimeter is repeating its last good reading; the ground is not.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 185 },
        clearsAfter_s: 13,
      },
    ],
    abort: {
      safeAltitude_m: 520,
      note: "Abort stage and climb back above 520 m. The ascent stage flies home; the descent stage does not.",
    },
    objective: "clean",
    brief:
      "The alarms mean the computer is shedding work, not that it has failed. The radar dropout is the one that can kill you: for thirteen seconds the altimeter is fiction and your eyes are the instrument.",
    precedent:
      "Apollo 11, 20 July 1969. Five 1201/1202 executive overflow alarms during powered descent, caused by the rendezvous radar left in a position that stole computer cycles. Steve Bales called go on every one. Armstrong took manual control past West crater and landed with the propellant budget reading about forty-five seconds.",
    source: "NASA Apollo 11 Mission Report, MSC-00171; Apollo 11 Flight Journal",
  },
  {
    id: "tranquillity-lowlevel",
    name: "Forty-Five Seconds",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    seed: 0x45534543,
    site: "West crater ejecta field",
    relief_m: 70,
    roughness: 0.52,
    startAltitude_m: 230,
    startVelocityX_ms: -4,
    startVelocityY_ms: -9,
    // Four per cent of the descent tank — par leaves about fifty kilogrammes,
    // which at this vehicle's hover flow rate is in the fifteen-second range,
    // the order of margin Apollo 11 touched down with. Two per cent is not a
    // harder version of this case, it is one that does not certify fault-free
    // at all, and a case that is not landable is not a contingency.
    propellantFraction: 0.04,
    faults: [
      {
        id: "prop-low",
        kind: "program-alarm",
        label: "PROP LOW",
        detail:
          "Low-level sensor is already lit. There is no reserve behind the figure on the gauge.",
        severity: "advisory",
        trigger: { kind: "start" },
      },
      {
        id: "qty-light",
        kind: "program-alarm",
        label: "QUANTITY",
        detail:
          "Quantity warning. At this flow rate the tank is measured in seconds, not kilograms.",
        severity: "caution",
        trigger: { kind: "altitude", below_m: 70 },
      },
    ],
    abort: {
      safeAltitude_m: 420,
      note: "An abort from here is a real option for the first few seconds only. Watch the gate close.",
    },
    objective: "clean",
    brief:
      "Nothing is broken. You simply do not have the propellant to think about it. Every second of hover is a second off the bottom of the descent, and the abort gate shuts while you are deciding.",
    precedent:
      "Apollo 11's low-level light came on at about 100 feet, and the crew touched down with roughly 45 seconds of hover propellant remaining against a 120-second mission rule. Later missions flew the same descent with a redesigned profile to buy margin back.",
    source: "NASA Apollo 11 Mission Report, MSC-00171, §5 Descent Propulsion",
  },
  {
    id: "shackleton-stale",
    name: "Stale Altitude",
    bodyId: "luna",
    vehicleId: "vikram",
    seed: 0x48414b55,
    site: "Atlas crater rim",
    relief_m: 160,
    roughness: 0.6,
    startAltitude_m: 260,
    startVelocityX_ms: 5,
    startVelocityY_ms: -6,
    propellantFraction: 0.62,
    faults: [
      {
        id: "alt-stale",
        kind: "altimeter-stale",
        label: "ALT INVALID",
        detail:
          "The altimeter has latched. It will keep reporting the same height all the way to the ground, and it will never recover.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 175 },
      },
    ],
    abort: {
      safeAltitude_m: 460,
      note: "This vehicle has very little thrust margin here. Abort early or not at all.",
    },
    objective: "hard",
    brief:
      "A crater rim under the flight path makes the altimeter jump, the filter rejects the jump, and from then on the instrument is a memory. Fly the terrain and the rate tape; ignore the number.",
    precedent:
      "ispace HAKUTO-R Mission 1, 25 April 2023. The lander crossed the rim of a crater roughly three kilometres high; the radar altitude changed faster than the software believed possible, the estimate was rejected as invalid, and the vehicle flew a stale altitude until it ran the tank dry above the surface and fell.",
    source: "ispace HAKUTO-R Mission 1 landing anomaly statement, 26 May 2023",
  },
  {
    id: "reset-cascade",
    name: "Hard Reset",
    bodyId: "luna",
    vehicleId: "vikram",
    seed: 0x42455245,
    site: "Mare Serenitatis north",
    relief_m: 90,
    roughness: 0.42,
    startAltitude_m: 310,
    startVelocityX_ms: -5,
    startVelocityY_ms: -10,
    propellantFraction: 0.72,
    faults: [
      {
        id: "imu-reset",
        kind: "rate-blackout",
        label: "IMU RESET",
        detail:
          "Inertial unit is restarting. No vertical speed, no lateral drift — you have altitude and your own eyes.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 205 },
        clearsAfter_s: 7,
      },
      {
        id: "engine-off",
        kind: "engine-dropout",
        label: "MAIN ENG",
        detail:
          "Main engine commanded off by the reset. The lever does nothing until the sequencer lets go.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 195 },
        clearsAfter_s: 5,
      },
    ],
    abort: {
      safeAltitude_m: 500,
      note: "Five seconds without an engine is a long fall. Decide before the reset, not during it.",
    },
    objective: "hard",
    brief:
      "The rate data goes first, then the engine. You get both channels back — if you are still high enough to use them. Arriving at the trigger altitude slow is the entire flight.",
    precedent:
      "SpaceIL Beresheet, 11 April 2019. A manual command to a failed inertial measurement unit triggered a chain of resets in the main computer; the main engine shut down at about 150 m altitude and could not be restarted in time.",
    source: "SpaceIL/IAI Beresheet preliminary findings, April 2019",
  },
  {
    id: "one-nozzle",
    name: "One Nozzle",
    bodyId: "luna",
    vehicleId: "vikram",
    seed: 0x534c494d,
    site: "Shioli crater slope",
    relief_m: 120,
    roughness: 0.55,
    startAltitude_m: 240,
    startVelocityX_ms: 4,
    startVelocityY_ms: -6,
    propellantFraction: 0.58,
    faults: [
      {
        id: "nozzle-loss",
        kind: "thrust-offset",
        label: "THRUST OFFSET",
        detail:
          "Thrust no longer passes through the centre of mass. The vehicle rolls whenever the engine is firing, and only while it is firing.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 85 },
        bias: 1,
      },
    ],
    abort: {
      safeAltitude_m: 400,
      note: "Climbing out means burning, and burning means rolling. An abort here costs attitude as well as propellant.",
    },
    objective: "hard",
    brief:
      "Half the engine is gone and what is left pushes off-axis. Cut the engine and you can level the vehicle; light it and you start rolling again. The landing is a sequence of short burns, not one long one.",
    precedent:
      "JAXA SLIM, 19 January 2024. One of the two main engine nozzles detached at roughly 50 m altitude; the remaining thrust was off-axis, and the lander touched down inside its 100 m accuracy goal but came to rest nose-down on its attitude-control thrusters.",
    source: "JAXA SLIM landing result briefing, 25 January 2024",
  },
  {
    id: "touchdown-sensor",
    name: "Touchdown Sensor",
    bodyId: "mars",
    vehicleId: "phoenix",
    seed: 0x4d504c31,
    site: "Vastitas Borealis",
    relief_m: 140,
    roughness: 0.46,
    startAltitude_m: 400,
    startVelocityX_ms: -10,
    startVelocityY_ms: -19,
    propellantFraction: 1,
    faults: [
      {
        id: "spurious-touchdown",
        kind: "engine-dropout",
        label: "TD SENSE",
        detail:
          "A touchdown signal the software believes. The thrusters cut out for a second and a half, low down, with no say from you.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 60 },
        clearsAfter_s: 1.5,
      },
      {
        id: "leg-deploy",
        kind: "program-alarm",
        label: "LEG DEPLOY",
        detail:
          "Leg deployment transient. This is the signal that will be mistaken for contact.",
        severity: "advisory",
        trigger: { kind: "altitude", below_m: 180 },
        clearsAfter_s: 4,
      },
    ],
    abort: {
      safeAltitude_m: 600,
      note: "On Mars an abort is expensive: 3.71 m/s² and six millibars of air to help you.",
    },
    objective: "hard",
    brief:
      "The vehicle will shut its own engine off at sixty metres and give it back a second and a half later. Whether that is survivable is decided long before it happens, by how slowly you arrive.",
    precedent:
      "Mars Polar Lander, 3 December 1999. The most probable cause was a spurious touchdown indication generated when the legs deployed; the software was expected to latch it, and the descent engines shut down at about 40 m altitude.",
    source: "NASA JPL Report on the Loss of the Mars Polar Lander, March 2000",
  },
  {
    id: "hard-over",
    name: "Hard Over",
    bodyId: "luna",
    vehicleId: "apollo-lm",
    seed: 0x43483253,
    site: "Manzinus highlands",
    relief_m: 110,
    // Smoother than the neighbouring cases on purpose: this was originally
    // tuned against a simulated guidance law's lateral-translation limit (the
    // solver that lived at `engine/autopilot/`, removed 2026-10-15) so the
    // fault-free descent had somewhere to put down. Certification is terrain-
    // independent now (see `engine/expedition/par.ts`), so the value is kept
    // for the terrain it was already generating rather than for feasibility.
    roughness: 0.42,
    startAltitude_m: 300,
    startVelocityX_ms: -5,
    startVelocityY_ms: -9,
    propellantFraction: 0.6,
    faults: [
      {
        id: "jet-stuck",
        kind: "attitude-jet-stuck",
        label: "RCS HARD OVER",
        detail:
          "An attitude jet is stuck open. The vehicle is being rotated one way and your commands are ignored until the valve closes.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 215 },
        clearsAfter_s: 3,
        bias: -1,
      },
    ],
    abort: {
      safeAltitude_m: 520,
      note: "Thrust follows the nose. Do not commit to an abort until the attitude is back under control.",
    },
    objective: "hard",
    brief:
      "Three seconds of uncommanded rotation, then the channel comes back with a rate you have to null. The engine pushes wherever the vehicle is pointing while you do it.",
    precedent:
      "Chandrayaan-2's Vikram, 6 September 2019. The five main engines developed more thrust than expected, the vehicle accumulated attitude errors its control loop could not remove inside the remaining altitude, and it struck the surface about 500 m from the target.",
    source: "ISRO Chandrayaan-2 Vikram descent failure analysis summary, 2019",
  },
  {
    id: "cold-gas",
    name: "Cold Gas",
    bodyId: "luna",
    vehicleId: "surveyor",
    seed: 0x53555232,
    site: "Sinus Medii",
    relief_m: 55,
    roughness: 0.38,
    startAltitude_m: 200,
    startVelocityX_ms: 3,
    startVelocityY_ms: -5,
    propellantFraction: 0.85,
    faults: [
      {
        id: "attitude-dead",
        kind: "attitude-loss",
        label: "ATT CONTROL",
        detail:
          "Attitude control is gone for good. Whatever rate and tilt you are carrying at this point is what you land with.",
        severity: "warning",
        trigger: { kind: "altitude", below_m: 115 },
      },
    ],
    abort: {
      safeAltitude_m: 360,
      note: "An abort without attitude control only works if the vehicle is already pointing where you need it.",
    },
    objective: "hard",
    brief:
      "Below a hundred and fifteen metres you have a throttle and nothing else. There is no air on Luna to damp a rate, so square the vehicle up and kill the drift before you get there — afterwards the thrust only goes one way.",
    precedent:
      "Surveyor 2, 22 September 1966. One of the three vernier engines failed to ignite during a midcourse correction; the resulting torque started a tumble the attitude system could not stop, and the spacecraft was lost.",
    source: "NASA NSSDCA Surveyor 2 mission summary, 1966-045A",
  },
];

const BY_ID: ReadonlyMap<string, ContingencyCase> = new Map(
  CASES.map((entry) => [entry.id, entry])
);

export function getCase(id: string): ContingencyCase {
  const entry = BY_ID.get(id);
  if (!entry) {
    throw new Error(
      `Unknown contingency case "${id}". Known ids: ${CASES.map((c) => c.id).join(", ")}`
    );
  }
  return entry;
}

/**
 * True when the casebook has this case.
 *
 * `getCase` throws, which is right for a scene handed an id by another scene.
 * It is wrong for an id parsed out of `localStorage`, which an older build
 * could have written, so the flight log and the identity decoder ask this
 * first — the same split as `hasVehicle` and `hasBody`.
 */
export function hasCase(id: string): boolean {
  return BY_ID.has(id);
}

/**
 * The vehicle as loaded for this case.
 *
 * Some contingencies are not a broken part, they are a tank that was never
 * filled. The clone keeps the real vehicle's id so a record written for it
 * still verifies against the roster — the propellant load is part of the
 * mission, not part of the spacecraft's identity — and it is derived from the
 * case rather than stored, so the same case always loads the same mass.
 */
export function caseVehicle(entry: ContingencyCase): Vehicle {
  const vehicle = getVehicle(entry.vehicleId);
  if (entry.propellantFraction >= 1) return vehicle;
  return {
    ...vehicle,
    propellantMass_kg: vehicle.propellantMass_kg * entry.propellantFraction,
  };
}

/** Faults that change what the vehicle does, for the board's summary line. */
export function commandFaultCount(entry: ContingencyCase): number {
  return entry.faults.filter((fault) => isCommandFault(fault.kind)).length;
}
