/**
 * Recording a flight, and proving a recording is real.
 *
 * `recordRun` turns a finished descent into a `FlightRecord`: the journal, the
 * outcome, and the final tick hash. `verifyRecord` re-flies that journal from
 * the same configuration and checks it lands on the same hash.
 *
 * That second function is the whole point. A score submitted from a client is
 * a claim; a journal that re-simulates to the claimed hash is evidence. The
 * same call runs in the browser (to badge a saved run as verified) and, when
 * the leaderboard Worker lands, on the server against the same engine build.
 */
import { scoreLanding, type LandingGrade } from "../mission/landing";
import { Flight, TICK_HZ, IDLE_INPUT, type FlightConfig, type FlightInput } from "../sim/flight";
import { decodeJournal, encodeJournal } from "./journal";
import { formatHash, hashFlightState, hashString, HASH_SEED } from "./hash";
import type { FlightRecord, RecordVerification, RunOutcome } from "./types";

/**
 * Record format version.
 *
 * Bump this whenever a change to the flight model would make an old journal
 * replay differently. Stored runs at an older version are shown but not
 * verified, which is honest; silently replaying them would produce a landing
 * the pilot never flew.
 */
export const RECORD_VERSION = 1;

/** Longest flight the recorder will run. 180 s is well past any real descent. */
export const MAX_FLIGHT_TICKS = 180 * TICK_HZ;

/** A flight replayed to the end, with everything a record needs. */
export interface ReplayedFlight {
  readonly flight: Flight;
  /** Kept alongside the flight so a summary can reach the gear limits. */
  readonly config: FlightConfig;
  readonly ticks: number;
  readonly hash: number;
  readonly missDistance_m: number;
  readonly propellantUsed_kg: number;
}

/**
 * Fly a fixed input sequence, folding every tick into the hash chain.
 *
 * The chain starts from the mission identity rather than a bare constant, so a
 * journal replayed against the wrong body or vehicle cannot accidentally
 * produce a matching hash.
 */
export function replayFlight(
  config: FlightConfig,
  inputs: readonly FlightInput[],
  maxTicks = MAX_FLIGHT_TICKS
): ReplayedFlight {
  const flight = new Flight(config);

  let hash = hashString(HASH_SEED, `${config.body.id}/${config.vehicle.id}/${config.seed}`);
  let ticks = 0;

  for (let i = 0; i < maxTicks; i++) {
    if (flight.getState().status !== "flying") break;
    flight.step(inputs[i] ?? IDLE_INPUT);
    ticks += 1;
    hash = hashFlightState(hash, flight.getState());
  }

  return {
    flight,
    config,
    ticks,
    hash,
    missDistance_m: flight.distanceFromTarget_m(),
    propellantUsed_kg: flight.propellantUsed_kg(),
  };
}

/**
 * Summarise a replayed flight.
 *
 * `parPropellantRemaining_kg` comes from the autopilot solver, so the score's
 * fuel term measures the pilot against the optimal burn on this exact mission
 * rather than against a constant that happens to suit Luna.
 */
export function summarise(
  replay: ReplayedFlight,
  parPropellantRemaining_kg: number
): RunOutcome {
  const state = replay.flight.getState();
  const touchdown = state.touchdown;
  const landing = state.landing;

  const grade: LandingGrade | "none" = landing ? landing.grade : "none";
  const tiltError_rad = touchdown
    ? Math.abs(touchdown.tilt_rad - touchdown.slope_rad)
    : 0;

  const score =
    touchdown && landing
      ? scoreLanding(
          landing,
          touchdown,
          replay.config.vehicle.gear,
          state.propellant_kg,
          parPropellantRemaining_kg,
          replay.missDistance_m
        )
      : 0;

  return {
    status: state.status,
    grade,
    time_s: state.time_s,
    propellantUsed_kg: replay.propellantUsed_kg,
    propellantRemaining_kg: state.propellant_kg,
    missDistance_m: replay.missDistance_m,
    verticalSpeed_ms: touchdown ? touchdown.verticalSpeed_ms : 0,
    horizontalSpeed_ms: touchdown ? touchdown.horizontalSpeed_ms : 0,
    tiltError_rad,
    score,
  };
}

/** Identity fields a record carries that the sim itself has no opinion about. */
export interface RecordIdentity {
  readonly missionId: string;
  /** Wall-clock milliseconds. Passed in rather than read, so tests are stable. */
  readonly recordedAt_ms: number;
}

/**
 * Turn a flown input sequence into a storable, verifiable record.
 *
 * `maxTicks` defaults to the recorder's own limit, which is right for a flight
 * that ended by reaching the ground: the replay stops when the simulation does
 * and the journal is the whole descent. It has to be passed explicitly for a
 * flight that ended while the vehicle was still airborne — a contingency abort
 * stops the moment the vehicle is safe — because without it the recorder would
 * fly the journal, run out of inputs, coast the vehicle back down and store a
 * crash the pilot never flew.
 *
 * It only ever *narrows* the budget. A shell that hands over its own journal
 * length does not know how long that journal is: a pilot who nurses the
 * throttle never reaches the ground, and the flight would keep going — and the
 * stored journal keep growing — for as long as the tank lasted. The 180 s
 * ceiling stays the recorder's, exactly as it was before a caller could ask
 * for fewer ticks.
 */
export function recordRun(
  identity: RecordIdentity,
  config: FlightConfig,
  inputs: readonly FlightInput[],
  parPropellantRemaining_kg: number,
  maxTicks = MAX_FLIGHT_TICKS
): FlightRecord {
  const replay = replayFlight(config, inputs, Math.min(maxTicks, MAX_FLIGHT_TICKS));

  // Only the ticks that were actually simulated go in the journal. Inputs past
  // touchdown are noise the shell kept feeding while the scene wound down, and
  // storing them would make the verifier's tick count disagree.
  const flown = inputs.slice(0, replay.ticks);

  return {
    version: RECORD_VERSION,
    missionId: identity.missionId,
    bodyId: config.body.id,
    vehicleId: config.vehicle.id,
    seed: config.seed,
    recordedAt_ms: identity.recordedAt_ms,
    ticks: replay.ticks,
    journal: encodeJournal(flown),
    finalHash: formatHash(replay.hash),
    outcome: summarise(replay, parPropellantRemaining_kg),
  };
}

/**
 * Re-fly a record and check it reproduces.
 *
 * Failure modes are reported separately because they mean different things: a
 * version mismatch is the engine's fault and the run is merely unverifiable, a
 * hash mismatch on a current-version record means the journal or the config
 * has been tampered with.
 */
export function verifyRecord(
  config: FlightConfig,
  record: FlightRecord
): RecordVerification {
  if (record.version !== RECORD_VERSION) {
    return {
      ok: false,
      reason: `recorded on engine v${record.version}, this build is v${RECORD_VERSION}`,
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  if (config.body.id !== record.bodyId || config.vehicle.id !== record.vehicleId) {
    return {
      ok: false,
      reason: `record is ${record.vehicleId} at ${record.bodyId}, config is ${config.vehicle.id} at ${config.body.id}`,
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  let inputs: FlightInput[];
  try {
    inputs = decodeJournal(record.journal);
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "journal did not decode",
      expectedHash: record.finalHash,
      actualHash: "",
    };
  }

  // Replay exactly the journal and not one tick more. A record whose flight
  // was still airborne at the end — an abort — would otherwise be coasted on
  // past its last command, and the extra ticks would fail the count check
  // below on a journal that is perfectly good. A journal shorter than the
  // claimed tick count still fails it, which is the case that matters.
  //
  // Still bounded by the recorder's budget: `record` came out of storage, and
  // a journal longer than any flight the recorder would write is not evidence
  // to re-simulate, it is a way to make the log screen sit on a replay loop.
  // Replaying the budget and failing the count check below is the right answer
  // to one, because `recordRun` cannot have produced it.
  const replay = replayFlight(
    { ...config, seed: record.seed },
    inputs,
    Math.min(inputs.length, MAX_FLIGHT_TICKS)
  );
  const actualHash = formatHash(replay.hash);

  if (replay.ticks !== record.ticks) {
    return {
      ok: false,
      reason: `replayed ${replay.ticks} ticks, record claims ${record.ticks}`,
      expectedHash: record.finalHash,
      actualHash,
    };
  }

  if (actualHash !== record.finalHash) {
    return {
      ok: false,
      reason: "tick hashes diverged — journal does not produce this flight",
      expectedHash: record.finalHash,
      actualHash,
    };
  }

  return { ok: true, reason: "", expectedHash: record.finalHash, actualHash };
}
